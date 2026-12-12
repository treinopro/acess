const express = require('express');
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const { z } = require('zod');
const db = require('../db/client');
const dbOffline = require('../db/clientOffline');
const { autenticar, apenasAdmin } = require('../middleware/auth');
const mercadopago = require('../services/payment/mercadopago.service');
const { gerarCobrancasRecorrentes, ultimoDiaDoMes, resolverMatriculaDaConta, garantirVencidasAtualizadas } = require('../services/cobrancas.service');
const pagamentoContas = require('../services/pagamentoContas.service');
const pixProvedor = require('../services/payment/pixProvedor.service');
const assinaturas = require('../services/assinaturas.service');
const { criarLimitador } = require('../middleware/rateLimit');
const acessoTerminal = require('../services/acessoTerminal.service');
const dbResiliente = require('../services/dbResiliente.service');
const filaCadastroOffline = require('../services/filaCadastroOffline.service');

const router = express.Router();

// Generoso o bastante pra não interferir com notificações legítimas do
// Mercado Pago (que pode reenviar em caso de falha), mas evita que o endpoint
// vire um jeito barato de forçar o servidor a fazer chamadas repetidas pra
// API do Mercado Pago (consultarPagamento) com IDs arbitrários.
const limitadorWebhook = criarLimitador({
  janelaMs: 5 * 60 * 1000,
  maximo: 120,
  mensagem: 'Muitas requisições.',
});

// POST /api/pagamentos/cobrar  { aluno_id, matricula_id, valor_centavos }
// Cria a cobrança no banco e gera o link de pagamento no Mercado Pago (único
// provedor suportado — InfinitePay foi removido).
router.post('/cobrar', autenticar, async (req, res, next) => {
  try {
    const schema = z.object({
      aluno_id: z.string(),
      matricula_id: z.string().optional().nullable(),
      valor_centavos: z.number().int().positive(),
      descricao: z.string().default('Mensalidade'),
      vencimento: z.string().optional().nullable(),
    });
    const dados = schema.parse(req.body);
    const provedor = 'mercadopago';
    const id = uuid();

    const pref = await mercadopago.criarPreferencia({
      titulo: dados.descricao,
      valorCentavos: dados.valor_centavos,
      referenciaExterna: id,
      urlRetorno: process.env.APP_URL || 'http://localhost:3000',
    });
    const linkPagamento = pref.init_point;

    await db.execute({
      sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, provedor, provedor_referencia, descricao, vencimento)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [id, dados.aluno_id, dados.matricula_id || null, dados.valor_centavos, provedor, id,
        dados.descricao, dados.vencimento || null],
    });

    res.status(201).json({ id, link_pagamento: linkPagamento, provedor });
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/cobrancas — conta a receber manual (sem gerar link de gateway;
// útil para pagamento em dinheiro, boleto físico ou valores já recebidos por fora).
router.post('/cobrancas', autenticar, async (req, res, next) => {
  try {
    const schema = z.object({
      aluno_id: z.string(),
      matricula_id: z.string().optional().nullable(),
      plano_id: z.string().optional().nullable(), // plano escolhido no formulário — ver resolverMatriculaDaConta
      valor_centavos: z.number().int().positive(),
      descricao: z.string().default('Mensalidade'),
      vencimento: z.string().optional().nullable(),
      status: z.enum(['pendente', 'pago', 'atrasado', 'cancelado', 'estornado']).default('pendente'),
      metodo_pagamento: z.string().optional().nullable(),
    });
    const dados = schema.parse(req.body);
    const id = uuid();
    const agora = new Date().toISOString();
    const matriculaId = dados.matricula_id || await resolverMatriculaDaConta({
      alunoId: dados.aluno_id, planoId: dados.plano_id, descricao: dados.descricao,
    });

    await db.execute({
      sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, status, provedor, descricao, vencimento, metodo_pagamento, pago_em)
            VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`,
      args: [id, dados.aluno_id, matriculaId, dados.valor_centavos, dados.status,
        dados.descricao, dados.vencimento || null, dados.metodo_pagamento || null,
        dados.status === 'pago' ? agora : null],
    });

    // Se a conta já nasce quitada, registra também um pagamento (mantém o histórico da
    // aba "Pagamentos" consistente com o que seria criado pelo fluxo normal de quitação).
    if (dados.status === 'pago') {
      await db.execute({
        sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [uuid(), id, agora.slice(0, 10), dados.valor_centavos, dados.metodo_pagamento || 'manual', null],
      });
      await pagamentoContas.ativarMatriculaDaCobranca({ id, aluno_id: dados.aluno_id, matricula_id: matriculaId });
    }

    // Best-effort, não bloqueia a resposta — uma conta nova (mesmo pendente)
    // pode mudar se este aluno está em atraso, então atualiza o cache local
    // do agente da catraca (Fase 1 do modo offline/resiliente).
    acessoTerminal.notificarAgenteAtualizacaoAluno(dados.aluno_id);
    res.status(201).json({ id });
  } catch (err) {
    next(err);
  }
});

// GET /api/pagamentos/cobrancas?aluno_id=&status=&busca=&vencimento_de=&vencimento_ate=&pagamento_de=&pagamento_ate=&tipo_pagamento=&ordenar_por=&decrescente=&incluir_inativos=
// busca/lista contas a receber (busca = filtro por nome do aluno). Os parâmetros de
// vencimento/ordenação são usados pelo relatório "Contas a Receber" (Relatórios > Financeiro),
// mas funcionam em qualquer chamada — inclusive a tela normal de Contas a Receber, que
// simplesmente não os envia. Por padrão só traz cobranças de alunos com status='ativo';
// passe incluir_inativos=true (checkbox "mostrar inativos") pra incluir todo mundo. Quando
// aluno_id é informado (tela do próprio aluno) não filtra por status do aluno.
// pagamento_de/pagamento_ate filtram pela DATA EM QUE A CONTA FOI PAGA (em vez do
// vencimento) — usa a mesma data "efetiva" já calculada abaixo como data_pago_calc (o
// pagamento mais recente em pagamentos_cobranca, com fallback pro campo legado
// cobrancas.pago_em quando não há linha de pagamento — mesmo fallback que a tela já usa
// pra exibir a coluna "Data Pago").
router.get('/cobrancas', autenticar, async (req, res, next) => {
  try {
    const {
      aluno_id: alunoId, status, busca,
      vencimento_de: vencimentoDe, vencimento_ate: vencimentoAte,
      pagamento_de: pagamentoDe, pagamento_ate: pagamentoAte,
      tipo_pagamento: tipoPagamento,
      ordenar_por: ordenarPor, decrescente, incluir_inativos: incluirInativos,
      tipo_plano: tipoPlano,
    } = req.query;
    await garantirVencidasAtualizadas();
    const condicoes = [];
    const args = [];
    if (alunoId) { condicoes.push('c.aluno_id = ?'); args.push(alunoId); }
    else if (!(incluirInativos === 'true' || incluirInativos === '1')) { condicoes.push("a.status = 'ativo'"); }
    if (status) { condicoes.push('c.status = ?'); args.push(status); }
    if (busca) { condicoes.push('a.nome LIKE ?'); args.push(`%${busca}%`); }
    if (vencimentoDe) { condicoes.push('c.vencimento >= ?'); args.push(vencimentoDe); }
    if (vencimentoAte) { condicoes.push('c.vencimento <= ?'); args.push(vencimentoAte); }
    const dataPagaEfetiva = `date(COALESCE((SELECT MAX(p.data) FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id), c.pago_em))`;
    if (pagamentoDe) { condicoes.push(`${dataPagaEfetiva} >= ?`); args.push(pagamentoDe); }
    if (pagamentoAte) { condicoes.push(`${dataPagaEfetiva} <= ?`); args.push(pagamentoAte); }
    // tipo_pagamento (2026-08-24, filtro do Relatório Financeiro): a forma de
    // pagamento de uma cobrança mora em DOIS lugares dependendo de como foi
    // paga — cobrancas.metodo_pagamento (gravado direto pelo webhook do
    // Mercado Pago, ou por uma edição manual via PUT) OU pagamentos_cobranca.tipo
    // (gravado pelo fluxo normal "lançar pagamento", ver POST .../pagamentos
    // acima) — por isso checa os dois em vez de só a coluna de cobrancas.
    // "cartao" agrupa cartao_credito + cartao_debito (o filtro no painel só
    // oferece Pix/Cartão/Dinheiro, sem distinguir crédito de débito).
    if (tipoPagamento === 'cartao') {
      condicoes.push(`(
        c.metodo_pagamento IN ('credit_card', 'debit_card')
        OR EXISTS (SELECT 1 FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id AND p.tipo IN ('cartao_credito', 'cartao_debito'))
      )`);
    } else if (tipoPagamento === 'pix' || tipoPagamento === 'dinheiro') {
      condicoes.push(`(
        c.metodo_pagamento = ?
        OR EXISTS (SELECT 1 FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id AND p.tipo = ?)
      )`);
      args.push(tipoPagamento, tipoPagamento);
    }
    const where = condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : '';

    const colunasOrdenacao = { vencimento: 'c.vencimento', valor: 'c.valor_centavos', aluno: 'a.nome', status: 'c.status' };
    const colunaOrdenacao = colunasOrdenacao[ordenarPor] || 'c.criado_em';
    const direcao = decrescente === 'true' || decrescente === '1' ? 'DESC' : (ordenarPor ? 'ASC' : 'DESC');

    const result = await db.execute({
      sql: `SELECT c.*, a.nome as aluno_nome, a.cpf as aluno_cpf, a.telefone as aluno_telefone,
              pl.nome as plano_nome,
              (SELECT COALESCE(SUM(p.valor_centavos), 0) FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id) as valor_pago_centavos,
              (SELECT MAX(p.data) FROM pagamentos_cobranca p WHERE p.cobranca_id = c.id) as data_pago_calc,
              pl.desconto_tipo as plano_desconto_tipo,
              pl.desconto_percentual as plano_desconto_percentual,
              pl.desconto_valor_centavos as plano_desconto_valor_centavos,
              pl.desconto_forma_pagamento as plano_desconto_forma_pagamento
            FROM cobrancas c
            JOIN alunos a ON a.id = c.aluno_id
            LEFT JOIN matriculas m ON m.id = c.matricula_id
            LEFT JOIN planos pl ON pl.id = m.plano_id
            ${where}
            ORDER BY ${colunaOrdenacao} ${direcao}`,
      args,
    });
    // Marca (e, se pedido, filtra) contas de recorrência no cartão x plano normal.
    const linhas = await assinaturas.anexarRecorrencia(result.rows);
    if (tipoPlano === 'recorrencia') return res.json(linhas.filter((c) => c.recorrencia));
    if (tipoPlano === 'normal') return res.json(linhas.filter((c) => !c.recorrencia));
    res.json(linhas);
  } catch (err) {
    next(err);
  }
});

// PUT /api/pagamentos/cobrancas/:id — edição manual (valor, descrição, vencimento, status)
router.put('/cobrancas/:id', autenticar, async (req, res, next) => {
  try {
    const schema = z.object({
      valor_centavos: z.number().int().positive().optional(),
      descricao: z.string().optional(),
      vencimento: z.string().optional().nullable(),
      status: z.enum(['pendente', 'pago', 'atrasado', 'cancelado', 'estornado']).optional(),
      metodo_pagamento: z.string().optional().nullable(),
    });
    const dados = schema.parse(req.body);
    const campos = Object.keys(dados);
    if (campos.length === 0) return res.status(400).json({ erro: 'Nenhum campo informado.' });

    if (dados.status === 'pago') {
      campos.push('pago_em');
      dados.pago_em = new Date().toISOString();
    }

    const sets = campos.map((c) => `${c} = ?`).join(', ');
    const args = [...campos.map((c) => dados[c]), req.params.id];

    const result = await db.execute({ sql: `UPDATE cobrancas SET ${sets} WHERE id = ?`, args });
    if (result.rowsAffected === 0) return res.status(404).json({ erro: 'Cobrança não encontrada.' });
    if (campos.includes('status')) {
      const cobrancaAtualizada = await buscarCobranca(req.params.id);
      if (cobrancaAtualizada && dados.status === 'pago') await pagamentoContas.ativarMatriculaDaCobranca(cobrancaAtualizada);
      if (cobrancaAtualizada) acessoTerminal.notificarAgenteAtualizacaoAluno(cobrancaAtualizada.aluno_id);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/pagamentos/cobrancas/:id
router.delete('/cobrancas/:id', autenticar, async (req, res, next) => {
  try {
    await assinaturas.desvincularCobranca(req.params.id); // conta paga por assinatura: solta o vínculo do pagamento
    await db.execute({ sql: 'DELETE FROM cobrancas WHERE id = ?', args: [req.params.id] });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------------- Pagamentos de uma conta (parcial/parcelado, estilo Secullum) ----------------
// Uma conta pode receber vários pagamentos (dinheiro, pix, cartão...) até a soma bater
// o valor total, momento em que ela é marcada como quitada automaticamente.

async function buscarCobranca(id) {
  const result = await db.execute({ sql: 'SELECT * FROM cobrancas WHERE id = ?', args: [id] });
  return result.rows[0] || null;
}

// Recalcula o total já pago e ajusta o status da conta (quita ou volta a pendente/atrasado).
async function recalcularStatusCobranca(cobrancaId) {
  const cobranca = await buscarCobranca(cobrancaId);
  if (!cobranca) return null;

  const somaResult = await db.execute({
    sql: `SELECT COALESCE(SUM(valor_centavos), 0) as total, MAX(data) as ultima_data
          FROM pagamentos_cobranca WHERE cobranca_id = ?`,
    args: [cobrancaId],
  });
  const { total, ultima_data: ultimaData } = somaResult.rows[0];

  // Não mexe em contas canceladas/estornadas — só no ciclo pendente/atrasado/pago.
  if (cobranca.status === 'cancelado' || cobranca.status === 'estornado') {
    return { ...cobranca, valor_pago_centavos: total };
  }

  if (Number(total) >= cobranca.valor_centavos) {
    await db.execute({
      sql: `UPDATE cobrancas SET status = 'pago', pago_em = ? WHERE id = ?`,
      args: [ultimaData, cobrancaId],
    });
    await pagamentoContas.ativarMatriculaDaCobranca(cobranca);
  } else {
    const vencida = cobranca.vencimento && cobranca.vencimento < new Date().toISOString().slice(0, 10);
    await db.execute({
      sql: `UPDATE cobrancas SET status = ?, pago_em = NULL WHERE id = ?`,
      args: [vencida ? 'atrasado' : 'pendente', cobrancaId],
    });
  }

  // Best-effort, não bloqueia — status financeiro deste aluno pode ter
  // mudado (quitou, ou voltou a ficar em atraso após remover um pagamento).
  acessoTerminal.notificarAgenteAtualizacaoAluno(cobranca.aluno_id);

  return { ...(await buscarCobranca(cobrancaId)), valor_pago_centavos: total };
}

// GET /api/pagamentos/cobrancas/:id/pagamentos — lista os pagamentos registrados de uma conta
router.get('/cobrancas/:id/pagamentos', autenticar, async (req, res, next) => {
  try {
    const result = await db.execute({
      sql: 'SELECT * FROM pagamentos_cobranca WHERE cobranca_id = ? ORDER BY data ASC, criado_em ASC',
      args: [req.params.id],
    });
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/cobrancas/:id/pagamentos { data, valor_centavos, tipo, conta_corrente }
// Registra um pagamento (total ou parcial). Quando a soma bate o valor da conta, ela é
// quitada automaticamente.
//
// Modo totem offline-resiliente (MODO_TOTEM_OFFLINE=true): se o Turso não
// responder na hora, o pagamento NÃO é perdido — entra na fila local (ver
// filaCadastroOffline.service.js) e é aplicado automaticamente assim que a
// internet voltar, MAS só se o status da conta continuar o mesmo de agora
// (ex.: ninguém mais quitou essa conta por outro caminho, tipo Mercado Pago,
// enquanto a academia estava offline). Se o status tiver mudado nesse meio
// tempo, a pendência fica esperando o admin decidir no painel ("Pendências de
// sincronização") — nunca aplica um pagamento em cima de uma conta que já
// mudou de estado sem confirmar antes.
router.post('/cobrancas/:id/pagamentos', autenticar, async (req, res, next) => {
  try {
    const cobranca = await dbResiliente.comFallback(
      'buscarCobrancaParaPagamento',
      () => buscarCobranca(req.params.id),
      async () => {
        const result = await dbOffline.execute({ sql: 'SELECT * FROM cobrancas WHERE id = ?', args: [req.params.id] });
        return result.rows[0] || null;
      },
    );
    if (!cobranca) return res.status(404).json({ erro: 'Conta não encontrada.' });
    // Conta já quitada não aceita novo pagamento — evita lançar em dobro por
    // engano. Se for realmente necessário corrigir, primeiro remove a
    // quitação (POST .../remover-quitacao) e lança de novo.
    if (cobranca.status === 'pago') {
      return res.status(400).json({ erro: 'Esta conta já está quitada. Remova a quitação antes de lançar um novo pagamento.' });
    }

    const schema = z.object({
      data: z.string(),
      valor_centavos: z.number().int().positive(),
      tipo: z.string().optional().nullable(),
      conta_corrente: z.string().optional().nullable(),
    });
    const dados = schema.parse(req.body);
    const id = uuid();

    async function aplicarOnline() {
      await db.execute({
        sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [id, req.params.id, dados.data, dados.valor_centavos, dados.tipo || null, dados.conta_corrente || null],
      });
      return recalcularStatusCobranca(req.params.id);
    }

    if (!dbResiliente.MODO_TOTEM_OFFLINE) {
      const cobrancaAtualizada = await aplicarOnline();
      return res.status(201).json({ id, cobranca: cobrancaAtualizada });
    }

    try {
      const cobrancaAtualizada = await dbResiliente.comTimeout(aplicarOnline(), dbResiliente.timeoutAtual());
      dbResiliente.registrarRecuperacaoSeNecessario();
      return res.status(201).json({ id, cobranca: cobrancaAtualizada });
    } catch (err) {
      dbResiliente.logAlertaOffline('registrar pagamento', err);
      // 2026-07-14: a pendência mostrava só o id da conta, sem indicar de
      // qual aluno era — busca o nome no cache local (melhor esforço, nunca
      // quebra o fluxo principal) só pra exibição no painel.
      let alunoNome = null;
      try {
        const linhaAluno = await dbOffline.execute({ sql: 'SELECT nome FROM alunos WHERE id = ?', args: [cobranca.aluno_id] });
        alunoNome = linhaAluno.rows[0]?.nome || null;
      } catch { /* mantém alunoNome = null — pendência ainda funciona, só sem nome */ }
      filaCadastroOffline.registrar({
        tipo: 'pagamento',
        registroId: req.params.id,
        pagamentoId: id,
        pagamento: dados,
        statusConhecidoAntes: cobranca.status,
        alunoNome,
        descricaoResumo: alunoNome
          ? `Pagamento de R$ ${(dados.valor_centavos / 100).toFixed(2)} de ${alunoNome}`
          : `Pagamento de R$ ${(dados.valor_centavos / 100).toFixed(2)} na conta ${req.params.id}`,
        criadoPor: req.usuario?.email || null,
      });
      return res.status(202).json({
        id,
        enfileirado: true,
        aviso: 'Sem conexão com o Turso agora — pagamento guardado e será sincronizado automaticamente quando a internet voltar.',
      });
    }
  } catch (err) {
    next(err);
  }
});

// DELETE /api/pagamentos/cobrancas/:id/pagamentos/:pagamentoId — remove um pagamento
// lançado indevidamente e recalcula o status da conta (pode voltar a pendente/atrasado).
router.delete('/cobrancas/:id/pagamentos/:pagamentoId', autenticar, async (req, res, next) => {
  try {
    await db.execute({
      sql: 'DELETE FROM pagamentos_cobranca WHERE id = ? AND cobranca_id = ?',
      args: [req.params.pagamentoId, req.params.id],
    });
    const cobrancaAtualizada = await recalcularStatusCobranca(req.params.id);
    res.json({ ok: true, cobranca: cobrancaAtualizada });
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/cobrancas/:id/remover-quitacao — desfaz a quitação (volta a
// conta para pendente/atrasado) sem apagar o histórico de pagamentos já lançados.
router.post('/cobrancas/:id/remover-quitacao', autenticar, async (req, res, next) => {
  try {
    const cobranca = await buscarCobranca(req.params.id);
    if (!cobranca) return res.status(404).json({ erro: 'Conta não encontrada.' });

    const vencida = cobranca.vencimento && cobranca.vencimento < new Date().toISOString().slice(0, 10);
    await db.execute({
      sql: `UPDATE cobrancas SET status = ?, pago_em = NULL WHERE id = ?`,
      args: [vencida ? 'atrasado' : 'pendente', req.params.id],
    });
    acessoTerminal.notificarAgenteAtualizacaoAluno(cobranca.aluno_id);

    res.json({ ok: true, cobranca: await buscarCobranca(req.params.id) });
  } catch (err) {
    next(err);
  }
});

// ---------------- Parcelamento de contas (estilo Secullum "Parcelar Conta" / "Incluir Conta Parcelada") ----------------

// Gera o array de parcelas (data + valor) a partir dos parâmetros do parcelamento.
// Mesma lógica é replicada no front (app.js) só para a "Prévia" instantânea sem round-trip;
// esta função aqui é a que efetivamente vale pra gravar no banco.
function gerarParcelas({
  valorTotalCentavos, numParcelas, dataPrimeiraParcela, diaVencimento,
  valorPrimeiraEspecialCentavos, taxaJurosPercentual, tipoJuros, arredondar,
}) {
  const temPrimeiraEspecial = valorPrimeiraEspecialCentavos != null;
  const restante = temPrimeiraEspecial ? valorTotalCentavos - valorPrimeiraEspecialCentavos : valorTotalCentavos;
  const qtdRestantes = temPrimeiraEspecial ? numParcelas - 1 : numParcelas;
  const valorBase = qtdRestantes > 0 ? restante / qtdRestantes : restante;
  const taxa = (taxaJurosPercentual || 0) / 100;

  const parcelas = [];
  for (let i = 0; i < numParcelas; i++) {
    let valor;
    if (i === 0 && temPrimeiraEspecial) {
      valor = valorPrimeiraEspecialCentavos;
    } else {
      valor = taxa > 0
        ? (tipoJuros === 'composto' ? valorBase * Math.pow(1 + taxa, i) : valorBase * (1 + taxa * i))
        : valorBase;
    }
    valor = arredondar ? Math.round(valor / 100) * 100 : Math.round(valor);

    const data = new Date(`${dataPrimeiraParcela}T00:00:00`);
    data.setMonth(data.getMonth() + i);
    if (diaVencimento) data.setDate(Math.min(diaVencimento, 28)); // evita rolar de mês em fev/abr/etc
    parcelas.push({ data: data.toISOString().slice(0, 10), valor_centavos: valor });
  }

  // A soma dos arredondamentos pode ficar alguns centavos longe do total — a última
  // parcela absorve a diferença pra fechar exatamente o valor da conta.
  const soma = parcelas.reduce((acc, p) => acc + p.valor_centavos, 0);
  const diferenca = valorTotalCentavos - soma;
  if (diferenca !== 0) parcelas[parcelas.length - 1].valor_centavos += diferenca;

  return parcelas;
}

const schemaParcelamento = z.object({
  parcelas: z.number().int().min(2).max(60),
  dia_vencimento: z.number().int().min(1).max(28).optional().nullable(),
  data_primeira_parcela: z.string(),
  valor_primeira_especial_centavos: z.number().int().positive().optional().nullable(),
  taxa_juros_percentual: z.number().min(0).max(100).default(0),
  tipo_juros: z.enum(['simples', 'composto']).default('simples'),
  arredondar: z.boolean().default(false),
  lancar_quitadas: z.boolean().default(false),
});

// Insere no banco as cobranças já geradas por gerarParcelas() pra um aluno/matrícula.
async function inserirParcelas({ alunoId, matriculaId, descricaoBase, parcelas, lancarQuitadas }) {
  const criadas = [];
  for (let i = 0; i < parcelas.length; i++) {
    const p = parcelas[i];
    const id = uuid();
    const status = lancarQuitadas ? 'pago' : (p.data < new Date().toISOString().slice(0, 10) ? 'atrasado' : 'pendente');
    await db.execute({
      sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, status, provedor, descricao, vencimento, pago_em)
            VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
      args: [id, alunoId, matriculaId || null, p.valor_centavos, status,
        `${descricaoBase} (parcela ${i + 1}/${parcelas.length})`, p.data, lancarQuitadas ? p.data : null],
    });
    if (lancarQuitadas) {
      await db.execute({
        sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
              VALUES (?, ?, ?, ?, 'manual', NULL)`,
        args: [uuid(), id, p.data, p.valor_centavos],
      });
    }
    criadas.push({ id, valor_centavos: p.valor_centavos, vencimento: p.data, status });
  }
  return criadas;
}

// POST /api/pagamentos/cobrancas/:id/parcelar — divide uma conta já existente (pendente,
// sem pagamentos lançados) em N parcelas, apagando a conta original.
router.post('/cobrancas/:id/parcelar', autenticar, async (req, res, next) => {
  try {
    const cobranca = await buscarCobranca(req.params.id);
    if (!cobranca) return res.status(404).json({ erro: 'Conta não encontrada.' });

    const somaPagamentos = await db.execute({
      sql: 'SELECT COALESCE(SUM(valor_centavos), 0) as total FROM pagamentos_cobranca WHERE cobranca_id = ?',
      args: [req.params.id],
    });
    if (Number(somaPagamentos.rows[0].total) > 0) {
      return res.status(400).json({ erro: 'Esta conta já tem pagamentos lançados. Remova-os antes de parcelar.' });
    }

    const dados = schemaParcelamento.parse(req.body);
    const parcelas = gerarParcelas({
      valorTotalCentavos: cobranca.valor_centavos,
      numParcelas: dados.parcelas,
      dataPrimeiraParcela: dados.data_primeira_parcela,
      diaVencimento: dados.dia_vencimento,
      valorPrimeiraEspecialCentavos: dados.valor_primeira_especial_centavos,
      taxaJurosPercentual: dados.taxa_juros_percentual,
      tipoJuros: dados.tipo_juros,
      arredondar: dados.arredondar,
    });

    await db.execute({ sql: 'DELETE FROM cobrancas WHERE id = ?', args: [req.params.id] });
    const criadas = await inserirParcelas({
      alunoId: cobranca.aluno_id,
      matriculaId: cobranca.matricula_id,
      descricaoBase: cobranca.descricao || 'Mensalidade',
      parcelas,
      lancarQuitadas: dados.lancar_quitadas,
    });

    res.status(201).json({ ok: true, parcelas: criadas });
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/cobrancas/parceladas — cria uma conta já nascendo parcelada
// (equivalente ao "Incluir Conta Parcelada" do Secullum), sem precisar de uma conta prévia.
router.post('/cobrancas/parceladas', autenticar, async (req, res, next) => {
  try {
    const schema = schemaParcelamento.extend({
      aluno_id: z.string(),
      matricula_id: z.string().optional().nullable(),
      descricao: z.string().default('Mensalidade'),
      valor_centavos: z.number().int().positive(),
    });
    const dados = schema.parse(req.body);

    const parcelas = gerarParcelas({
      valorTotalCentavos: dados.valor_centavos,
      numParcelas: dados.parcelas,
      dataPrimeiraParcela: dados.data_primeira_parcela,
      diaVencimento: dados.dia_vencimento,
      valorPrimeiraEspecialCentavos: dados.valor_primeira_especial_centavos,
      taxaJurosPercentual: dados.taxa_juros_percentual,
      tipoJuros: dados.tipo_juros,
      arredondar: dados.arredondar,
    });

    const criadas = await inserirParcelas({
      alunoId: dados.aluno_id,
      matriculaId: dados.matricula_id,
      descricaoBase: dados.descricao,
      parcelas,
      lancarQuitadas: dados.lancar_quitadas,
    });

    res.status(201).json({ ok: true, parcelas: criadas });
  } catch (err) {
    next(err);
  }
});

// Verifica a assinatura HMAC que o Mercado Pago envia no header "x-signature"
// (docs: https://www.mercadopago.com.br/developers/pt/docs/subscriptions/additional-content/your-integrations/notifications/webhooks).
// Sem isso, qualquer requisição externa consegue forçar o servidor a fazer uma
// consulta de pagamento pra um ID arbitrário — baixo impacto isolado (o status
// só é gravado se a API do Mercado Pago confirmar 'approved' pra aquele ID),
// mas é a defesa recomendada pela própria documentação, então fecha o vetor.
//
// Se MERCADOPAGO_WEBHOOK_SECRET não estiver configurado (.env / painel do
// Mercado Pago -> Webhooks -> "Assinatura secreta"), a verificação é pulada
// com um aviso no log em vez de derrubar o webhook — assim o pagamento
// continua funcionando normalmente até o segredo ser configurado.
function verificarAssinaturaMercadoPago(req) {
  // A mesma URL pode estar cadastrada em MAIS DE UMA aplicação do Mercado Pago, e cada aplicação tem o seu próprio
  // segredo. MERCADOPAGO_WEBHOOK_SECRET aceita vários, separados por vírgula, ponto e vírgula ou quebra de linha
  // (um por aplicação, sempre os de PRODUÇÃO); o aviso vale se bater com qualquer um. Tira espaços/aspas ao colar.
  const secrets = String(process.env.MERCADOPAGO_WEBHOOK_SECRET || '')
    .split(/[\s,;]+/).map((x) => x.trim().replace(/^["']|["']$/g, '').trim()).filter(Boolean);
  if (!secrets.length) {
    return { valido: true, aviso: 'MERCADOPAGO_WEBHOOK_SECRET não configurado — assinatura do webhook NÃO está sendo verificada.' };
  }

  const assinatura = req.headers['x-signature'];
  const requestId = req.headers['x-request-id'];
  const dataId = req.query['data.id'] || req.body?.data?.id;
  if (!assinatura || !dataId) {
    return { valido: false, aviso: `Header x-signature ou data.id ausente (x-signature: ${assinatura ? 'sim' : 'não'}, data.id: ${dataId ? 'sim' : 'não'}).` };
  }

  // O x-signature pode vir com mais de um ts/v1 (headers combinados por proxies, reenvios): aceita QUALQUER v1 que case.
  const tss = [];
  const v1s = [];
  for (const par of String(assinatura).split(',')) {
    const i = par.indexOf('=');
    if (i <= 0) continue;
    const chave = par.slice(0, i).trim();
    const valor = par.slice(i + 1).trim();
    if (chave === 'ts') tss.push(valor);
    else if (chave === 'v1') v1s.push(valor);
  }
  if (!tss.length || !v1s.length) {
    return { valido: false, aviso: `Formato de x-signature inesperado (esperado "ts=...,v1=..."). x-signature bruto="${assinatura}"` };
  }
  const ts = tss[0];

  // Mercado Pago pede o id em minúsculas quando ele é alfanumérico.
  const idParaManifest = /^[a-zA-Z0-9]+$/.test(String(dataId)) ? String(dataId).toLowerCase() : String(dataId);
  // Proxies/CDN do host podem reescrever o x-request-id (a assinatura do MP usa o ORIGINAL).
  // Por isso testa todo cabeçalho que pareça um request id e também o manifest sem ele.
  const candidatos = new Set();
  for (const [nome, valorHeader] of Object.entries(req.headers || {})) {
    if (/request-?id/i.test(nome) && valorHeader) candidatos.add(String(valorHeader));
  }
  const manifests = [];
  for (const t of tss) {
    for (const rid of candidatos) manifests.push(`id:${idParaManifest};request-id:${rid};ts:${t};`);
    manifests.push(`id:${idParaManifest};ts:${t};`);
  }

  const esperados = secrets.flatMap((secret) => manifests.map((m) => crypto.createHmac('sha256', secret).update(m).digest('hex')));
  const valido = v1s.some((v1) => {
    const bufRecebido = Buffer.from(String(v1));
    return esperados.some((hex) => {
      const buf = Buffer.from(hex);
      return buf.length === bufRecebido.length && crypto.timingSafeEqual(buf, bufRecebido);
    });
  });
  if (valido) return { valido, aviso: null };
  const resumoSegredos = secrets.map((x) => `${x.slice(0, 4)}…${x.slice(-4)}(sha256=${crypto.createHash('sha256').update(x).digest('hex').slice(0, 12)})`).join(' | ');
  return {
    valido,
    aviso: `Assinatura do webhook inválida — requisição rejeitada. DADOS PARA O SUPORTE: url="${req.originalUrl}", `
      + `application_id=${req.body?.application_id ?? 'ausente'}, user_id=${req.body?.user_id ?? 'ausente'}, live_mode=${req.body?.live_mode ?? 'ausente'}, type=${req.body?.type ?? req.query?.type ?? 'ausente'}, `
      + `x-request-id=${requestId || 'ausente'}, x-signature="${assinatura}". `
      + `Segredos configurados (${secrets.length}): ${resumoSegredos}. Textos testados=${JSON.stringify(manifests)}. `
      + 'Causas comuns: o segredo da aplicação que originou o pagamento não está na lista (cada aplicação tem o seu; use os de PRODUÇÃO), ou segredo de teste/produção trocado.',
  };
}

// Webhook da InfinitePay (2026-12). A URL é enviada em cada link criado (webhook_url) — não há o que configurar no painel.
// O webhook NÃO tem assinatura: o serviço confere cada aviso em /payment_check antes de baixar qualquer conta.
// Responde 200 quando processou (ou já estava processado) e 400 para o resto (a InfinitePay reenvia em caso de falha).
router.post('/webhook/infinitepay', limitadorWebhook, express.json(), async (req, res) => {
  try {
    const r = await pixProvedor.processarWebhookInfinitePay(req.body);
    res.status(r.status === 200 ? 200 : 400).json({ ok: r.status === 200 });
  } catch (err) {
    console.error('[webhook/infinitepay]', err.message);
    res.status(400).json({ ok: false });
  }
});

// Webhook do Mercado Pago (configurar a URL no painel do app / preferência)
// Docs: https://www.mercadopago.com.br/developers/pt/docs/subscriptions/additional-content/your-integrations/notifications/webhooks
router.post('/webhook/mercadopago', limitadorWebhook, express.json(), async (req, res, next) => {
  try {
    const { valido, aviso } = verificarAssinaturaMercadoPago(req);
    if (!valido) {
      // Modo tolerante (MERCADOPAGO_WEBHOOK_ESTRITO=0), aprovado pelo dono: a assinatura x-signature do Mercado Pago
      // falha nas contas dele mesmo com o segredo certo (mesmo sintoma em todas as aplicações testadas e no Encaixaí).
      // Aqui só registra o alerta e segue. Isso é seguro porque NENHUMA baixa confia no corpo do aviso: o servidor
      // sempre reconsulta o pagamento/assinatura na API do MP (com o Access Token) e só baixa o que ela confirma.
      // O padrão continua estrito (401) quando a variável não está definida.
      if (process.env.MERCADOPAGO_WEBHOOK_ESTRITO === '0') {
        console.warn('[webhook/mercadopago] ASSINATURA INVÁLIDA, processando mesmo assim (MERCADOPAGO_WEBHOOK_ESTRITO=0; a baixa é conferida na API do MP):', aviso);
      } else {
        console.warn('[webhook/mercadopago] rejeitado:', aviso);
        return res.sendStatus(401);
      }
    }
    if (aviso) console.warn('[webhook/mercadopago]', aviso);

    // O MP pode entregar o tipo no corpo (type) ou na query (type/topic).
    // Normaliza ambos os formatos usados pelo simulador e pelos webhooks reais.
    const tipoRecebido = req.body?.type || req.query?.type || req.query?.topic;
    const type = ({ preapproval: 'subscription_preapproval', authorized_payment: 'subscription_authorized_payment' })[tipoRecebido] || tipoRecebido;
    const data = req.body?.data || { id: req.query?.['data.id'] };
    console.info('[webhook/mercadopago] notificação recebida:', { type, dataId: data?.id || null, requestId: req.headers['x-request-id'] || null });

    // Assinaturas (recurso opcional, MERCADOPAGO_ASSINATURAS=1): parcela cobrada
    // ou mudança de status da assinatura. Sem a flag, retorna null e segue.
    if ((type === 'subscription_authorized_payment' || type === 'subscription_preapproval') && data?.id) {
      const baixa = await assinaturas.processarEvento({ type, dataId: data.id });
      if (baixa?.alunoId) acessoTerminal.notificarAgenteAtualizacaoAluno(baixa.alunoId);
    }

    if (type === 'payment' && data?.id) {
      const pagamento = await mercadopago.consultarPagamento(data.id);
      const referenciaExterna = pagamento.external_reference;

      // Pagamento gerado por uma assinatura (external_reference = id da assinatura).
      const baixaAssinatura = await assinaturas.processarPagamentoAprovado(pagamento);
      if (baixaAssinatura?.alunoId) acessoTerminal.notificarAgenteAtualizacaoAluno(baixaAssinatura.alunoId);

      if (pagamento.status === 'approved' && referenciaExterna) {
        await db.execute({
          sql: `UPDATE cobrancas SET status = 'pago', metodo_pagamento = ?, pago_em = datetime('now')
                WHERE id = ?`,
          args: [pagamento.payment_type_id || null, referenciaExterna],
        });
        // Best-effort — Pix confirmado pode ter quitado o que deixava este
        // aluno em atraso; atualiza o cache local do agente da catraca sem
        // esperar o próximo pull periódico.
        const cobrancaPaga = await buscarCobranca(referenciaExterna);
        if (cobrancaPaga) acessoTerminal.notificarAgenteAtualizacaoAluno(cobrancaPaga.aluno_id);
      }
    }
    res.sendStatus(200); // Mercado Pago espera 200 rapidamente
  } catch (err) {
    next(err);
  }
});

// ── Assinaturas do Mercado Pago (cobrança recorrente no cartão) ─────────────
// Recurso opcional: precisa de MERCADOPAGO_ASSINATURAS=1 no ambiente. A baixa
// das parcelas é automática pelo webhook acima; estas rotas só criam, listam e
// cancelam. Ver src/services/assinaturas.service.js.

// POST /api/pagamentos/assinaturas  { matricula_id } → { init_point }
// O init_point é o link que o aluno abre para cadastrar o cartão no Mercado Pago.
router.post('/assinaturas', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const { matricula_id, modalidade, combo } = z.object({ matricula_id: z.string().min(1), modalidade: z.string().min(1).max(40).optional(), combo: z.string().max(40).optional() }).parse(req.body);
    const baseUrl = assinaturas.baseUrlDaRequisicao(req);
    if (modalidade) {
      // Modalidade escolhida no painel (mesmas condições que o aluno vê no portal).
      const m = (await db.execute({ sql: 'SELECT aluno_id FROM matriculas WHERE id = ?', args: [matricula_id] })).rows[0];
      if (!m) return res.status(404).json({ erro: 'Matrícula não encontrada.' });
      return res.status(201).json(await assinaturas.obterOuCriarParaAluno({ alunoId: m.aluno_id, baseUrl, modalidade, combo, admin: true }));
    }
    res.status(201).json(await assinaturas.criarAssinatura({ matriculaId: matricula_id, baseUrl }));
  } catch (err) {
    next(err);
  }
});

// GET /api/pagamentos/assinaturas/config — o painel só mostra o botão se o recurso estiver ligado.
router.get('/assinaturas/config', autenticar, (req, res) => {
  res.json({ habilitado: assinaturas.habilitado() });
});

// GET/PUT /api/pagamentos/assinaturas/oferta-config — textos, argumentos, perguntas e
// desconto da página de oferta (Configurações > Pagamento automático). Só admin.
const ofertaSchema = z.object({
  selo: z.string().max(60),
  titulo: z.string().min(1).max(160),
  subtitulo: z.string().max(300),
  beneficios: z.array(z.string().max(160)).max(8),
  botao: z.string().min(1).max(60),
  microtexto: z.string().max(120),
  faq: z.array(z.object({ p: z.string().min(1).max(160), r: z.string().min(1).max(400) })).max(6),
  desconto: z.object({
    ativo: z.boolean(),
    tipo: z.enum(['percentual', 'valor']),
    percentual: z.number().min(0).max(90),
    valor_centavos: z.number().int().min(0),
  }).refine((d) => !d.ativo || (d.tipo === 'percentual' ? d.percentual > 0 : d.valor_centavos > 0), {
    message: 'Informe o valor do desconto (maior que zero).',
  }),
});

router.get('/assinaturas/oferta-config', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    res.json({
      habilitado: assinaturas.habilitado(),
      oferta: await assinaturas.obterOferta(),
      padrao: assinaturas.OFERTA_PADRAO,
    });
  } catch (err) {
    next(err);
  }
});

router.put('/assinaturas/oferta-config', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const dados = ofertaSchema.parse(req.body);
    res.json({ oferta: await assinaturas.salvarOferta(dados) });
  } catch (err) {
    next(err);
  }
});


// Modalidades, preços e descontos dos novos cadastros. Os valores são lidos
// do banco pelo portal e congelados na assinatura quando o aluno contrata.
const planoCadastroSchema = z.object({
  id: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/),
  nome: z.string().trim().min(1).max(80),
  valor_centavos: z.number().int().min(100).max(1000000),
  limite_cobrancas: z.number().int().min(1).max(120).nullable(),
  ativo: z.boolean(),
  restrito: z.boolean().optional(),
  cpfs_permitidos: z.array(z.string().max(20)).max(50).optional(),
  categorias_permitidas: z.array(z.enum(['aluno', 'professor', 'visitante', 'colaborador', 'bolsista'])).max(5).optional(),
  desconto: z.object({
    ativo: z.boolean(),
    tipo: z.enum(['percentual', 'valor']),
    percentual: z.number().min(0).max(90),
    valor_centavos: z.number().int().min(0).max(1000000),
  }),
});

// Combos (adicional mensal, ex.: avaliação física a cada 90 dias): configuráveis pelo admin.
const comboSchema = z.object({
  id: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/),
  nome: z.string().trim().min(1).max(80),
  adicional_centavos: z.number().int().min(0).max(1000000),
  ativo: z.boolean(),
  restrito: z.boolean().optional(),
  cpfs_permitidos: z.array(z.string().max(20)).max(50).optional(),
  categorias_permitidas: z.array(z.enum(['aluno', 'professor', 'visitante', 'colaborador', 'bolsista'])).max(5).optional(),
});
router.get('/assinaturas/combos', autenticar, apenasAdmin, async (req, res, next) => {
  try { res.json({ combos: await assinaturas.obterCombos() }); }
  catch (err) { next(err); }
});
router.put('/assinaturas/combos', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const dados = z.object({ combos: z.array(comboSchema).max(6) }).parse(req.body);
    res.json({ combos: await assinaturas.salvarCombos(dados.combos) });
  } catch (err) { next(err); }
});

router.get('/assinaturas/planos-cadastro', autenticar, apenasAdmin, async (req, res, next) => {
  try { res.json({ planos: await assinaturas.obterPlanosCadastro() }); }
  catch (err) { next(err); }
});

router.put('/assinaturas/planos-cadastro', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const dados = z.object({ planos: z.array(planoCadastroSchema).min(1).max(12) }).parse(req.body);
    res.json({ planos: await assinaturas.salvarPlanosCadastro(dados.planos) });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/assinaturas/oferta/:id — PÚBLICO (é o que a página /assinar/:id
// consulta). Limitado por IP; o id é um UUID e a resposta não traz dados pessoais.
const limitadorOferta = criarLimitador({
  janelaMs: 5 * 60 * 1000,
  maximo: 120,
  mensagem: 'Muitas requisições. Aguarde alguns minutos.',
});
router.get('/assinaturas/oferta/:id', limitadorOferta, async (req, res, next) => {
  try {
    const oferta = await assinaturas.ofertaPublica(req.params.id);
    if (!oferta) return res.status(404).json({ erro: 'Oferta não encontrada.' });
    res.set('Cache-Control', 'no-store');
    res.json(oferta);
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/assinaturas/oferta/:id/verificar — PÚBLICO. A página /assinar/:id chama isto em loop
// quando o aluno volta do Mercado Pago: confirma o pagamento na hora (sem depender do webhook).
const limitadorVerificar = criarLimitador({
  janelaMs: 5 * 60 * 1000,
  maximo: 400, // vários alunos podem estar no mesmo Wi-Fi da academia
  mensagem: 'Muitas requisições. Aguarde alguns minutos.',
});
router.post('/assinaturas/oferta/:id/verificar', limitadorVerificar, async (req, res, next) => {
  try {
    const r = await assinaturas.verificarOferta(req.params.id, { preapprovalId: String(req.query.preapproval_id || '').slice(0, 64) || null });
    if (!r?.oferta) return res.status(404).json({ erro: 'Oferta não encontrada.' });
    for (const alunoId of new Set(r.alunosAtualizados)) acessoTerminal.notificarAgenteAtualizacaoAluno(alunoId); // libera a catraca já
    res.set('Cache-Control', 'no-store');
    res.json(r.oferta);
  } catch (err) {
    next(err);
  }
});

// GET /api/pagamentos/assinaturas?matricula_id=...
router.get('/assinaturas', autenticar, async (req, res, next) => {
  try {
    const matriculaId = String(req.query.matricula_id || '');
    if (!matriculaId) return res.status(400).json({ erro: 'Informe matricula_id.' });
    res.json(await assinaturas.listar({ matriculaId }));
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/assinaturas/:id/sincronizar — consulta o MP agora e dá baixa no que já foi pago.
router.post('/assinaturas/:id/sincronizar', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const r = await assinaturas.sincronizarAgora({ assinaturaId: req.params.id });
    for (const alunoId of new Set(r.alunosAtualizados)) acessoTerminal.notificarAgenteAtualizacaoAluno(alunoId);
    res.json({ status: r.status, baixas: r.baixas, status_mp: r.status_mp, cobrancas_vistas: r.cobrancas_vistas, pagamentos_vistos: r.pagamentos_vistos });
  } catch (err) {
    next(err);
  }
});

// GET /api/pagamentos/assinaturas/:id/cancelamento-previa — quanto custaria cancelar agora (fidelidade).
router.get('/assinaturas/:id/cancelamento-previa', autenticar, apenasAdmin, async (req, res, next) => {
  try { res.json(await assinaturas.previaCancelamentoPorId(req.params.id)); } catch (err) { next(err); }
});

// DELETE /api/pagamentos/assinaturas/:id — cancela no Mercado Pago e localmente.
router.delete('/assinaturas/:id', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    res.json(await assinaturas.cancelar({ assinaturaId: req.params.id, encerrarMatricula: req.query.encerrar === '1', isentarMulta: req.query.isentar_multa === '1' }));
  } catch (err) {
    next(err);
  }
});

// GET /api/pagamentos/inadimplentes
router.get('/inadimplentes', autenticar, async (req, res, next) => {
  try {
    const result = await db.execute(`
      SELECT c.*, a.nome as aluno_nome FROM cobrancas c
      JOIN alunos a ON a.id = c.aluno_id
      WHERE c.status IN ('pendente', 'atrasado') AND c.vencimento < date('now')
      ORDER BY c.vencimento
    `);
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
});

// ---------------- Geração manual de contas a receber (estilo Secullum) ----------------
// 2026-07: deixou de rodar automaticamente (nem no boot, nem a cada 24h — ver
// src/server.js) por decisão do dono do sistema: gerar contas a receber
// "sozinho" é uma ação financeira, e ele prefere decidir NA HORA, escolhendo
// o período (mês corrente ou meses futuros) em vez de deixar rodando sem
// supervisão. Este é agora o ÚNICO jeito de gerar essas cobranças (fora rodar
// `npm run gerar-cobrancas` manualmente no terminal, que chama a mesma
// função).

// GET /api/pagamentos/gerar-recorrentes/status — data/quantidade/período da
// última geração, pra mostrar ao lado do botão no painel.
router.get('/gerar-recorrentes/status', autenticar, async (req, res, next) => {
  try {
    const result = await db.execute({
      sql: `SELECT valor FROM configuracoes WHERE chave = 'ultima_geracao_cobrancas'`,
      args: [],
    });
    if (!result.rows[0]) return res.json({ executadoEm: null, geradas: null });
    res.json(JSON.parse(result.rows[0].valor));
  } catch (err) {
    next(err);
  }
});

// POST /api/pagamentos/gerar-recorrentes { ano?, mes? } — dispara a rotina
// agora (só admin), gerando as cobranças de todas as matrículas recorrentes
// que faltarem até o FIM do período escolhido (inclusive). `ano`/`mes` são
// opcionais — sem eles, gera até o fim do mês corrente (ex.: hoje é
// 11/07/2026 sem informar período -> gera tudo que falta até 31/07/2026).
// Pra "próximos meses", o painel manda o ano/mês-alvo (ex.: mes=10 gera tudo
// que faltar, de cada matrícula, até outubro — sem duplicar o que já existe,
// e respeitando o ciclo próprio de cada plano: um trimestral só ganha
// cobrança nova no mês da sua própria renovação, não em todo mês do intervalo).
router.post('/gerar-recorrentes', autenticar, apenasAdmin, async (req, res, next) => {
  try {
    const schema = z.object({
      ano: z.number().int().min(2020).max(2100).optional(),
      mes: z.number().int().min(1).max(12).optional(),
    });
    const { ano, mes } = schema.parse(req.body || {});

    const agora = new Date();
    const anoAlvo = ano || agora.getFullYear();
    const mesAlvo = mes || (agora.getMonth() + 1);
    const ateData = ultimoDiaDoMes(`${anoAlvo}-${String(mesAlvo).padStart(2, '0')}`);

    const geradas = await gerarCobrancasRecorrentes({ ateData });
    res.json({ geradas, executadoEm: new Date().toISOString(), ateData });
  } catch (err) {
    next(err);
  }
});

router.verificarAssinaturaMercadoPago = verificarAssinaturaMercadoPago; // exposto para teste
module.exports = router;
