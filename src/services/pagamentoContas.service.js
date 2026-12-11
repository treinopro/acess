/**
 * Pagamento agregado de contas em atraso (uma cobrança OU várias, num único
 * Pix). Compartilhado entre o totem físico (terminal.routes.js, que libera a
 * catraca ao confirmar) e o portal remoto (portal.routes.js, que NUNCA libera
 * a catraca) — a única diferença entre os dois é o valor de `liberarAcesso`
 * passado na criação, guardado junto com o pagamento; o resto do fluxo
 * (consulta, geração do Pix, confirmação, quitação das cobranças) é idêntico.
 */

const { v4: uuid } = require('uuid');
const db = require('./../db/client');
const mercadopago = require('./payment/mercadopago.service');
const acessoTerminal = require('./acessoTerminal.service');
const assinaturas = require('./assinaturas.service');
const { sqlAtualizadoEm } = require('./alunoAtualizadoEm.service');

/** Lista as contas em aberto (pendente/atrasado) de um aluno pelo CPF. */
// `semCobrancaAutomaticaFutura` (portal): a conta que o cartão automático cobrará sozinho numa data futura não é "em
// aberto" para o aluno (não há nada a pagar agora). Ela sai da lista e volta separada em `proxima_cobranca_automatica`.
async function consultarContasAbertas(cpf, { semCobrancaAutomaticaFutura = false } = {}) {
  const aluno = await acessoTerminal.buscarAlunoPorCpf(cpf);
  if (!aluno) return null;

  const result = await db.execute({
    // com_recorrencia: a matrícula da conta tem cartão automático ativo (qualquer que seja o provedor registrado na conta)
    sql: `SELECT id, descricao, valor_centavos, vencimento, status, provedor,
                 CASE WHEN matricula_id IS NOT NULL AND matricula_id IN (SELECT matricula_id FROM assinaturas_mp WHERE status IN ('authorized', 'paused')) THEN 1 ELSE 0 END AS com_recorrencia
          FROM cobrancas
          WHERE aluno_id = ? AND status IN ('pendente', 'atrasado')
          ORDER BY vencimento ASC`,
    args: [aluno.id],
  }).catch(async (err) => {
    // bancos sem a tabela de assinaturas (antes da migração): consulta simples
    if (!/assinaturas_mp/i.test(String(err && err.message))) throw err;
    return db.execute({
      sql: `SELECT id, descricao, valor_centavos, vencimento, status, provedor, 0 AS com_recorrencia FROM cobrancas
            WHERE aluno_id = ? AND status IN ('pendente', 'atrasado') ORDER BY vencimento ASC`,
      args: [aluno.id],
    });
  });
  if (!semCobrancaAutomaticaFutura) return { aluno, contas: result.rows.map(({ provedor, com_recorrencia, ...c }) => c) };

  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const contas = [];
  let proxima = null;
  for (const { provedor, com_recorrencia, ...c } of result.rows) {
    const automatica = provedor === 'assinatura_mp' || (Number(com_recorrencia) === 1 && !/^\s*(Servi[cç]o|Produto)\s*-/i.test(String(c.descricao || '')));
    if (automatica && c.status === 'pendente' && String(c.vencimento || '').slice(0, 10) > hoje) {
      if (!proxima) proxima = { vencimento: c.vencimento, valor_centavos: Number(c.valor_centavos) };
      continue;
    }
    contas.push(c);
  }
  return { aluno, contas, proxima_cobranca_automatica: proxima };
}

/**
 * Gera um pagamento Pix agregado cobrindo as cobrancaIds informadas (todas
 * precisam pertencer ao mesmo aluno e estar em aberto). liberarAcesso decide
 * se, ao confirmar o pagamento, deve tentar abrir a catraca também.
 */
async function criarPagamentoAgregado({ cpf, cobrancaIds, liberarAcesso }) {
  const aluno = await acessoTerminal.buscarAlunoPorCpf(cpf);
  if (!aluno) throw Object.assign(new Error('CPF não encontrado.'), { status: 404 });

  const placeholders = cobrancaIds.map(() => '?').join(', ');
  const contas = await db.execute({
    sql: `SELECT * FROM cobrancas WHERE aluno_id = ? AND id IN (${placeholders}) AND status IN ('pendente', 'atrasado')`,
    args: [aluno.id, ...cobrancaIds],
  });
  if (contas.rows.length === 0) {
    throw Object.assign(new Error('Nenhuma das contas informadas está em aberto para este CPF.'), { status: 404 });
  }
  if (contas.rows.length !== cobrancaIds.length) {
    throw Object.assign(new Error('Uma ou mais contas selecionadas já não estão mais em aberto. Atualize a lista e tente de novo.'), { status: 409 });
  }

  // Escolheu Pix: cancela tentativa de cartão (assinatura pendente) das matrículas dessas contas.
  await assinaturas.cancelarPendentesDasMatriculas(contas.rows.map((c) => c.matricula_id)).catch((err) => console.error('[pagamentoContas] não foi possível cancelar checkout de cartão pendente:', err.message));

  const valorTotalCentavos = contas.rows.reduce((soma, c) => soma + Number(c.valor_centavos), 0);
  const pagamentoId = uuid();
  const descricao = contas.rows.length === 1
    ? contas.rows[0].descricao || 'Conta em atraso'
    : `${contas.rows.length} contas em atraso`;

  const emailTeste = process.env.MERCADOPAGO_TEST_PAYER_EMAIL;
  const emailPagador = emailTeste || aluno.email || `aluno-${String(aluno.cpf).replace(/\D/g, '')}@academia-gestao.com`;
  const firstNamePagador = emailTeste ? 'APRO' : undefined;

  const order = await mercadopago.criarOrderPix({
    descricao,
    valorCentavos: valorTotalCentavos,
    referenciaExterna: pagamentoId,
    email: emailPagador,
    firstName: firstNamePagador,
  });
  const metodoPix = order.transactions?.payments?.[0]?.payment_method || {};

  await db.execute({
    sql: `INSERT INTO pagamentos_totem (id, aluno_id, cobranca_ids, valor_centavos, provedor, provedor_referencia, liberar_acesso)
          VALUES (?, ?, ?, ?, 'mercadopago', ?, ?)`,
    args: [pagamentoId, aluno.id, JSON.stringify(cobrancaIds), valorTotalCentavos, String(order.id), liberarAcesso ? 1 : 0],
  });

  return {
    pagamento_id: pagamentoId,
    qr_code_pix: metodoPix.qr_code || null,
    qr_code_pix_imagem: metodoPix.qr_code_base64 || null,
    valor_centavos: valorTotalCentavos,
    aluno_nome: aluno.nome,
    contas: contas.rows.map((c) => ({ id: c.id, descricao: c.descricao, valor_centavos: c.valor_centavos, vencimento: c.vencimento })),
  };
}

/**
 * Consulta/confirma o status de um pagamento agregado. Quando aprovado, quita
 * (idempotente) todas as cobrancas cobertas — com registro em
 * pagamentos_cobranca, pro histórico/relatórios ficarem consistentes com um
 * pagamento lançado manualmente — e, só se o pagamento foi criado com
 * liberarAcesso=true E permitirLiberarAcesso não foi desligado, tenta abrir a
 * catraca.
 *
 * permitirLiberarAcesso=false (2026-08-20): usado pelo job de reconciliação em
 * segundo plano (src/jobs/reconciliarPagamentosPix.js), que reconsulta
 * pagamentos "esquecidos" minutos/horas depois — nesse momento a pessoa já não
 * está mais na catraca esperando, então o job nunca deve mandar sinal de
 * abertura, só confirmar o lado financeiro (quitar a cobrança). O polling ao
 * vivo do totem/portal (que chama esta função sem o segundo argumento) continua
 * podendo abrir a catraca normalmente.
 */
async function consultarStatusPagamento(pagamentoId, { permitirLiberarAcesso = true } = {}) {
  const result = await db.execute({ sql: 'SELECT * FROM pagamentos_totem WHERE id = ?', args: [pagamentoId] });
  let p = result.rows[0];
  if (!p) throw Object.assign(new Error('Pagamento não encontrado.'), { status: 404 });

  if (p.status !== 'pago') {
    try {
      const order = await mercadopago.consultarOrder(p.provedor_referencia);
      const pagamentoOrder = order.transactions?.payments?.[0] || {};
      const aprovado = order.status === 'processed' || pagamentoOrder.status === 'approved';
      if (aprovado) {
        await db.execute({ sql: `UPDATE pagamentos_totem SET status = 'pago' WHERE id = ?`, args: [p.id] });
        p = { ...p, status: 'pago' };
      }
    } catch (err) {
      // Falha pontual na consulta não interrompe o polling — quem chama tenta de novo.
      // 2026-11: mas deixa rastro no log: se o token do Mercado Pago deste servidor não é o que criou o pedido
      // (HTTP 404/401), o pagamento aprovado nunca seria confirmado e ninguém saberia por quê.
      console.error(`[pagamentoContas] não consegui consultar o pedido Pix ${p.provedor_referencia} (pagamento ${p.id}):`, err.message);
    }
  }

  if (p.status !== 'pago') return { pago: false };

  const cobrancaIds = JSON.parse(p.cobranca_ids);
  const hoje = new Date().toISOString().slice(0, 10);

  const itens = [];
  let quitouAgora = false;
  for (const cobrancaId of cobrancaIds) {
    const cobrancaResult = await db.execute({ sql: 'SELECT * FROM cobrancas WHERE id = ?', args: [cobrancaId] });
    const cobranca = cobrancaResult.rows[0];
    if (!cobranca) continue;
    itens.push({ id: cobranca.id, descricao: cobranca.descricao, valor_centavos: cobranca.valor_centavos });
    if (cobranca.status === 'pago') continue; // já quitada num poll anterior — idempotente

    // 2026-12-09: a tela do aluno consulta este status várias vezes por segundo; o "já está paga?" lido acima não
    // protege contra consultas SIMULTÂNEAS (cada uma lia 'pendente' e lançava o pagamento — 15 lançamentos de R$ 70
    // numa conta só). Quem vence a corrida é quem consegue virar a conta para 'pago' neste UPDATE condicional;
    // as demais veem rowsAffected = 0 e não lançam nada.
    const reivindicou = await db.execute({
      sql: `UPDATE cobrancas SET status = 'pago', metodo_pagamento = 'pix', pago_em = datetime('now') WHERE id = ? AND status <> 'pago'`,
      args: [cobranca.id],
    });
    if (!reivindicou.rowsAffected) continue;
    await db.execute({
      sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
            VALUES (?, ?, ?, ?, 'pix', NULL)`,
      args: [uuid(), cobranca.id, hoje, cobranca.valor_centavos],
    });
    await ativarMatriculaDaCobranca(cobranca);
    quitouAgora = true;
  }

  // Quitou as contas em atraso: se o cadastro estava inativo/inadimplente e não sobrou nada em atraso, volta a ativo.
  if (quitouAgora) await reativarAlunoSeEmDia(p.aluno_id).catch((err) => console.error('[pagamentoContas] não consegui reativar o aluno', p.aluno_id, err.message));

  const alunoResult = await db.execute({ sql: 'SELECT * FROM alunos WHERE id = ?', args: [p.aluno_id] });
  const aluno = alunoResult.rows[0];
  if (!aluno) throw Object.assign(new Error('Aluno não encontrado.'), { status: 404 });

  let autorizado = null;
  let motivo = null;
  if (p.liberar_acesso && permitirLiberarAcesso) {
    const resultadoLiberacao = await acessoTerminal.tentarLiberar({ aluno, metodo: 'pagamento_contas' });
    autorizado = resultadoLiberacao.autorizado;
    motivo = resultadoLiberacao.motivo;
  }

  return {
    pago: true,
    autorizado,
    motivo,
    aluno_nome: aluno.nome,
    valor_centavos: p.valor_centavos,
    itens,
    pago_em: new Date().toISOString(),
  };
}

/**
 * Depois de um pagamento confirmado: se o cadastro está 'inativo' ou 'inadimplente' e não resta nenhuma conta em
 * atraso, volta para 'ativo' (e avisa o agente da catraca). 'trancado' NUNCA é alterado — é decisão da recepção.
 * Só deve ser chamado no momento em que o pagamento quitou algo (não a cada consulta), para não desfazer uma
 * inativação feita de propósito depois.
 */
async function reativarAlunoSeEmDia(alunoId) {
  const r = await db.execute({ sql: 'SELECT status FROM alunos WHERE id = ?', args: [alunoId] });
  const status = r.rows[0] && r.rows[0].status;
  if (status !== 'inativo' && status !== 'inadimplente') return false;
  if (await acessoTerminal.possuiCobrancaEmAtraso(alunoId)) return false;
  const upd = await db.execute({
    sql: `UPDATE alunos SET status = 'ativo'${sqlAtualizadoEm()} WHERE id = ? AND status IN ('inativo', 'inadimplente')`,
    args: [alunoId],
  });
  if (upd.rowsAffected > 0) acessoTerminal.notificarAgenteAtualizacaoAluno(alunoId);
  return upd.rowsAffected > 0;
}

/**
 * Conta de matrícula quitada (por QUALQUER caminho: balcão, Pix de "pagar contas", edição manual...) → a matrícula
 * pendente dela passa a ativa. Antes só o Pix pelo portal/totem fazia isso; quitada de outro jeito, a matrícula
 * ficava "pendente" para sempre e o gerador de mensalidades (que só olha matrículas ativas) nunca mais cobrava.
 * Nunca lança erro. Retorna true se ativou alguma.
 */
async function ativarMatriculaDaCobranca(cobranca) {
  try {
    if (!cobranca || !cobranca.matricula_id) return false;
    const upd = await db.execute({ sql: `UPDATE matriculas SET status = 'ativa' WHERE id = ? AND status = 'pendente'`, args: [cobranca.matricula_id] });
    if (!upd.rowsAffected) return false;
    await reativarAlunoSeEmDia(cobranca.aluno_id).catch(() => {});
    return true;
  } catch (err) {
    console.error('[matricula] não consegui ativar a matrícula da conta', cobranca && cobranca.id, err.message);
    return false;
  }
}

/**
 * Garante que uma cobrança paga por Pix do Mercado Pago (pedido "ORD...") tenha o lançamento em
 * pagamentos_cobranca — é dele que o Financeiro tira "Valor pago" e "Data paga". O fluxo de matrícula/cadastro/
 * upgrade só marcava a cobrança como 'pago' e deixava o pagamento sem lançamento. Idempotente e atômico
 * (INSERT ... WHERE NOT EXISTS): pode ser chamado a cada poll sem duplicar.
 */
async function garantirPagamentoPixLancado(cobranca) {
  if (!cobranca || cobranca.provedor !== 'mercadopago' || !String(cobranca.provedor_referencia || '').startsWith('ORD')) return false;
  const data = String(cobranca.pago_em || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const r = await db.execute({
    sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
          SELECT ?, ?, ?, ?, 'pix', NULL
          WHERE NOT EXISTS (SELECT 1 FROM pagamentos_cobranca WHERE cobranca_id = ?)`,
    args: [uuid(), cobranca.id, data, cobranca.valor_centavos, cobranca.id],
  });
  return r.rowsAffected > 0;
}

module.exports = { consultarContasAbertas, criarPagamentoAgregado, consultarStatusPagamento, garantirPagamentoPixLancado, reativarAlunoSeEmDia, ativarMatriculaDaCobranca };
