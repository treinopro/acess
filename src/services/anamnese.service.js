/**
 * Anamnese preenchida pelo próprio aluno no portal (2026-12-07).
 *
 * Quando pedir: no primeiro acesso ao portal OU depois que a primeira avaliação física do aluno é cadastrada
 * (o que vier primeiro) — e só enquanto ainda não foi respondida. O aluno pode "preencher depois"; o cartão
 * continua no portal até ele responder. Depois de respondida, ele pode atualizar quando quiser.
 *
 * Endometriose: a pergunta vai para todos. Respondendo "sim", o aluno passa a ter a função de treino por fase
 * do ciclo (programa de periodização "ciclo" criado em modo manual + cartão "Meu ciclo hoje" no portal, com a
 * dor de 0 a 10 e a orientação do dia). Quem não responde "sim" não vê nada disso, nem no portal nem no painel.
 *
 * Dados de saúde são sensíveis (LGPD): ficam só nesta tabela, e só o próprio aluno (portal) e a equipe logada
 * (painel) leem.
 */
const { v4: uuid } = require('uuid');
const db = require('../db/client');
const periodizacao = require('./periodizacao.service');

const DDL = [
  `CREATE TABLE IF NOT EXISTS anamnese_aluno (
    aluno_id TEXT PRIMARY KEY REFERENCES alunos(id) ON DELETE CASCADE,
    solicitada_em TEXT,
    respondida_em TEXT,
    respostas TEXT,
    endometriose INTEGER NOT NULL DEFAULT 0,
    lembrete_em TEXT,
    lembrete_qtd INTEGER NOT NULL DEFAULT 0,
    atualizado_em TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ciclo_registros (
    id TEXT PRIMARY KEY,
    aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    fase_id TEXT,
    fase_nome TEXT,
    dor INTEGER,
    faixa TEXT,
    criado_em TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (aluno_id, data)
  )`,
];

let tabelasGarantidas = null;
function garantirTabelas() {
  if (!tabelasGarantidas) {
    tabelasGarantidas = (async () => {
      await periodizacao.garantirTabelas();
      for (const sql of DDL) await db.execute(sql);
    })().catch((err) => { tabelasGarantidas = null; throw err; });
  }
  return tabelasGarantidas;
}

// tipo: 'texto' | 'sim_nao' | 'sim_nao_detalhe' | 'escala' (0 a 10). depende: só aparece se a resposta indicada for 'sim'.
const PERGUNTAS = [
  // Sexo: só é perguntado se o sistema ainda não souber (as avaliações físicas já registram). Quem é do sexo feminino
  // vê as perguntas de endometriose; os demais não veem nenhuma delas.
  { id: 'sexo', secao: 'Sobre você', tipo: 'opcao', obrigatoria: true, rotulo: 'Qual é o seu sexo?', opcoes: [{ v: 'F', l: 'Feminino' }, { v: 'M', l: 'Masculino' }] },
  { id: 'objetivo', secao: 'Sobre você', tipo: 'texto', rotulo: 'Qual é o seu principal objetivo com o treino?' },
  { id: 'atividade_atual', secao: 'Sobre você', tipo: 'texto', rotulo: 'Pratica alguma atividade física hoje? Qual e quantas vezes por semana?' },
  { id: 'doenca', secao: 'Saúde', tipo: 'sim_nao_detalhe', obrigatoria: true, rotulo: 'Tem alguma doença diagnosticada (pressão alta, diabetes, problema no coração, asma…)?', detalhe: 'Qual?' },
  { id: 'medicacao', secao: 'Saúde', tipo: 'sim_nao_detalhe', obrigatoria: true, rotulo: 'Usa algum medicamento de uso contínuo?', detalhe: 'Qual?' },
  { id: 'lesao', secao: 'Saúde', tipo: 'sim_nao_detalhe', obrigatoria: true, rotulo: 'Tem alguma lesão, dor ou limitação (coluna, joelho, ombro…)?', detalhe: 'Onde e desde quando?' },
  { id: 'cirurgia', secao: 'Saúde', tipo: 'sim_nao_detalhe', obrigatoria: true, rotulo: 'Já fez alguma cirurgia?', detalhe: 'Qual e quando?' },
  { id: 'sintomas_esforco', secao: 'Saúde', tipo: 'sim_nao', obrigatoria: true, rotulo: 'Sente dor no peito, tontura ou falta de ar quando se exercita?' },
  { id: 'endometriose', secao: 'Endometriose', tipo: 'sim_nao', obrigatoria: true, rotulo: 'Você tem endometriose (diagnosticada ou em investigação)?', ajuda: 'Se isso não se aplica a você, responda "Não".' },
  { id: 'endo_diagnostico', secao: 'Endometriose', tipo: 'sim_nao_detalhe', depende: 'endometriose', rotulo: 'O diagnóstico está confirmado?', detalhe: 'Há quanto tempo?' },
  { id: 'endo_medicacao', secao: 'Endometriose', tipo: 'sim_nao_detalhe', depende: 'endometriose', rotulo: 'Faz tratamento hormonal ou toma medicação para dor?', detalhe: 'Qual?' },
  { id: 'endo_cirurgia', secao: 'Endometriose', tipo: 'sim_nao_detalhe', depende: 'endometriose', rotulo: 'Fez cirurgia por causa da endometriose?', detalhe: 'Quando, qual foi e como ficou a liberação médica?' },
  { id: 'endo_local', secao: 'Endometriose', tipo: 'texto', depende: 'endometriose', rotulo: 'Onde dói (pélvica, lombar, intestino) e em que momentos (ciclo, treino, relação)?' },
  { id: 'endo_dor_pior', secao: 'Endometriose', tipo: 'escala', depende: 'endometriose', rotulo: 'Dor de 0 a 10 no seu pior dia' },
  { id: 'endo_dor_normal', secao: 'Endometriose', tipo: 'escala', depende: 'endometriose', rotulo: 'Dor de 0 a 10 em um dia normal' },
  { id: 'endo_fadiga', secao: 'Endometriose', tipo: 'sim_nao_detalhe', depende: 'endometriose', rotulo: 'Tem fadiga, anemia ou sangramento intenso?', detalhe: 'Conte um pouco.' },
  { id: 'endo_exercicios', secao: 'Endometriose', tipo: 'texto', depende: 'endometriose', rotulo: 'Qual exercício já piorou os seus sintomas? E qual ajudou?' },
  { id: 'endo_acompanhamento', secao: 'Endometriose', tipo: 'sim_nao_detalhe', depende: 'endometriose', rotulo: 'Faz fisioterapia pélvica ou acompanhamento médico regular?', detalhe: 'Com quem?' },
  { id: 'endo_contato_medico', secao: 'Endometriose', tipo: 'texto', depende: 'endometriose', rotulo: 'Contato do seu médico (opcional — só se você autorizar)' },
];

// Fases do ciclo (texto do professor). Programa em modo MANUAL: o ciclo muda de mulher para mulher.
const FASES_CICLO = [
  { nome: 'Menstrual', duracao_dias: 5, rpe_alvo: '4-6', observacao: 'Dor e fadiga maiores. Treino leve a moderado, de 30 a 40 min: caminhada, mobilidade, yoga ou pilates. Se estiver no "vermelho", só alongamento e respiração.' },
  { nome: 'Folicular', duracao_dias: 9, rpe_alvo: '7-8', observacao: 'Costuma ter mais energia. Melhor fase para progredir carga e volume: musculação completa.' },
  { nome: 'Ovulatória', duracao_dias: 3, rpe_alvo: '7', observacao: 'Pode manter a intensidade. Algumas alunas têm dor na ovulação: se acontecer, use o plano B (treino moderado).' },
  { nome: 'Lútea', duracao_dias: 11, rpe_alvo: '5-6', observacao: 'Inchaço, humor e dor podem voltar. Reduza o volume aos poucos, priorize treino moderado e recuperação, e evite chegar à falha.' },
];
const NOME_PROGRAMA_CICLO = 'Treino por fase do ciclo';

/** Orientação do dia pela dor (0 a 10): até 3 normal; 4 a 6 reduz o volume em 30 a 50%; 7 ou mais vira mobilidade ou descanso. */
function orientacaoPorDor(dor) {
  if (dor <= 3) return { faixa: 'verde', texto: 'Dor leve: siga o treino normal.' };
  if (dor <= 6) return { faixa: 'amarela', texto: 'Dor moderada: reduza o volume do treino em 30% a 50% (menos séries) e não vá até a falha.' };
  return { faixa: 'vermelha', texto: 'Dor forte: hoje faça só mobilidade, alongamento e respiração, ou descanse.' };
}

/** 'F' | 'M' | null a partir de um texto livre (as avaliações guardam "F", "Feminino", "female"...). */
function normalizarSexo(valor) {
  const t = String(valor == null ? '' : valor).trim().toLowerCase();
  if (/^(f|fem|feminino|female|mulher)/.test(t)) return 'F';
  if (/^(m|masc|masculino|male|homem)/.test(t)) return 'M';
  return null;
}

/** Sexo registrado nas avaliações físicas do aluno (AvaliaPro). Null se não houver avaliação ou as tabelas não existirem. */
async function sexoDasAvaliacoes(alunoId) {
  try {
    const r = await db.execute({
      sql: `SELECT ax.fields_json FROM avaliacoes ax JOIN avaliandos av ON av.id = ax.avaliando_id
            WHERE av.origem = 'academia' AND av.externo_id = ? ORDER BY ax.data DESC, ax.created_at DESC LIMIT 5`,
      args: [alunoId],
    });
    for (const row of r.rows) {
      let campos = {};
      try { campos = JSON.parse(row.fields_json || '{}'); } catch { campos = {}; }
      const sexo = normalizarSexo(campos.sexo);
      if (sexo) return sexo;
    }
  } catch (err) {
    if (!/no such (table|column)/i.test(String(err.message || err))) throw err;
  }
  return null;
}

/** Sexo efetivo: o das avaliações (se houver) ou o que o aluno informou na própria anamnese. */
function sexoEfetivo(sexoConhecido, respostas) {
  return sexoConhecido || normalizarSexo(respostas.sexo && respostas.sexo.v);
}

function perguntasVisiveis(respostas, sexoConhecido = null) {
  const sexo = sexoEfetivo(sexoConhecido, respostas);
  return PERGUNTAS.filter((p) => {
    if (p.id === 'sexo') return !sexoConhecido; // já sabemos pelas avaliações: não pergunta
    if (p.secao === 'Endometriose' && sexo !== 'F') return false; // endometriose: só para o sexo feminino
    return !p.depende || (respostas[p.depende] && respostas[p.depende].r === 'sim');
  });
}

/** Valida e limpa as respostas. Lança Error com .status = 400 se faltar algo obrigatório. */
function validarRespostas(brutas, sexoConhecido = null) {
  const limpas = {};
  const entrada = brutas && typeof brutas === 'object' ? brutas : {};
  const texto = (v) => String(v == null ? '' : v).trim().slice(0, 1000);
  for (const p of PERGUNTAS) {
    const b = entrada[p.id];
    if (!b || typeof b !== 'object') continue;
    if (p.tipo === 'texto') {
      const t = texto(b.t);
      if (t) limpas[p.id] = { t };
    } else if (p.tipo === 'escala') {
      const n = Number(b.n);
      if (Number.isInteger(n) && n >= 0 && n <= 10) limpas[p.id] = { n };
    } else if (p.tipo === 'opcao') {
      if (p.opcoes.some((o) => o.v === b.v)) limpas[p.id] = { v: b.v };
    } else if (b.r === 'sim' || b.r === 'nao') {
      limpas[p.id] = { r: b.r };
      if (p.tipo === 'sim_nao_detalhe' && b.r === 'sim') { const t = texto(b.t); if (t) limpas[p.id].t = t; }
    }
  }
  // Descarta o que não vale para este aluno (perguntas de endometriose para quem não é do sexo feminino ou respondeu "não").
  const visiveis = new Set(perguntasVisiveis(limpas, sexoConhecido).map((p) => p.id));
  for (const id of Object.keys(limpas)) if (!visiveis.has(id)) delete limpas[id];
  const faltando = PERGUNTAS.filter((p) => visiveis.has(p.id) && p.obrigatoria && !limpas[p.id]);
  if (faltando.length) {
    const err = new Error(`Responda todas as perguntas obrigatórias (faltou: ${faltando.map((p) => p.rotulo).join(' | ')})`);
    err.status = 400;
    throw err;
  }
  return limpas;
}

async function marcarSolicitada(alunoId) {
  await garantirTabelas();
  await db.execute({ sql: "INSERT OR IGNORE INTO anamnese_aluno (aluno_id, solicitada_em) VALUES (?, datetime('now'))", args: [alunoId] });
}

async function lerLinha(alunoId) {
  await garantirTabelas();
  return (await db.execute({ sql: 'SELECT * FROM anamnese_aluno WHERE aluno_id = ?', args: [alunoId] })).rows[0] || null;
}

async function temAvaliacao(alunoId) {
  const r = await db.execute({
    sql: `SELECT (SELECT COUNT(*) FROM avaliacoes_fisicas WHERE aluno_id = ?) + (SELECT COUNT(*) FROM avaliacao_pipeline WHERE aluno_id = ?) AS n`,
    args: [alunoId, alunoId],
  });
  if (Number(r.rows[0].n) > 0) return true;
  // Avaliações feitas/importadas no AvaliaPro (mesmo banco): é onde estão as de quem já era aluno antes da anamnese.
  try {
    const av = await db.execute({
      sql: `SELECT COUNT(*) AS n FROM avaliacoes ax JOIN avaliandos v ON v.id = ax.avaliando_id WHERE v.origem = 'academia' AND v.externo_id = ?`,
      args: [alunoId],
    });
    return Number(av.rows[0].n) > 0;
  } catch (err) {
    if (/no such (table|column)/i.test(String(err.message || err))) return false;
    throw err;
  }
}

/** { respondida, pendente, endometriose, respostas } — pendente = ainda não respondeu E (já acessou o portal OU já tem avaliação). */
async function estado(alunoId) {
  const linha = await lerLinha(alunoId);
  const respondida = Boolean(linha && linha.respondida_em);
  const pendente = !respondida && (Boolean(linha) || await temAvaliacao(alunoId));
  let respostas = {};
  try { respostas = linha && linha.respostas ? JSON.parse(linha.respostas) : {}; } catch { respostas = {}; }
  return { respondida, pendente, endometriose: Boolean(linha && linha.endometriose), respostas, respondida_em: linha ? linha.respondida_em : null, sexo_conhecido: await sexoDasAvaliacoes(alunoId) };
}

async function desativarProgramaCiclo(alunoId) {
  await db.execute({ sql: "UPDATE periodizacoes SET ativo = 0 WHERE aluno_id = ? AND ativo = 1 AND tipo = 'ciclo'", args: [alunoId] });
}

/**
 * Cria o programa "Treino por fase do ciclo" (manual, 4 fases) para a aluna. Se ela já tem um programa ativo que NÃO
 * é de ciclo (montado pelo professor), não mexe — a não ser com `substituir`.
 */
async function criarProgramaCiclo(alunoId, { substituir = false } = {}) {
  await garantirTabelas();
  const ativo = (await db.execute({ sql: 'SELECT id, tipo FROM periodizacoes WHERE aluno_id = ? AND ativo = 1 LIMIT 1', args: [alunoId] })).rows[0];
  if (ativo && ativo.tipo === 'ciclo') return { criado: false, programaId: ativo.id };
  if (ativo && !substituir) return { criado: false, programaId: ativo.id, existeOutro: true };
  if (ativo) await db.execute({ sql: 'UPDATE periodizacoes SET ativo = 0 WHERE id = ?', args: [ativo.id] });
  const id = uuid();
  await db.execute({ sql: "INSERT INTO periodizacoes (id, aluno_id, nome, modo, data_inicio, repetir, tipo) VALUES (?, ?, ?, 'manual', ?, 1, 'ciclo')", args: [id, alunoId, NOME_PROGRAMA_CICLO, periodizacao.hojeBrasilia()] });
  for (let i = 0; i < FASES_CICLO.length; i += 1) {
    const f = FASES_CICLO[i];
    const aj = periodizacao.AJUSTE_PADRAO_CICLO[f.nome] || { series: 100, carga: 100, intervalo: 100 };
    await db.execute({
      sql: 'INSERT INTO periodizacao_fases (id, periodizacao_id, nome, ordem, duracao_dias, rpe_alvo, observacao, pct_series, pct_carga, pct_intervalo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      args: [uuid(), id, f.nome, i, f.duracao_dias, f.rpe_alvo, f.observacao, aj.series, aj.carga, aj.intervalo],
    });
  }
  return { criado: true, programaId: id };
}

/** Grava as respostas e aplica o efeito da endometriose (liga ou desliga a função de ciclo). */
async function salvar(alunoId, respostasBrutas) {
  const sexoConhecido = await sexoDasAvaliacoes(alunoId);
  const respostas = validarRespostas(respostasBrutas, sexoConhecido);
  // Endometriose só vale para o sexo feminino (as perguntas nem são mostradas aos demais).
  const endometriose = sexoEfetivo(sexoConhecido, respostas) === 'F' && respostas.endometriose && respostas.endometriose.r === 'sim' ? 1 : 0;
  await garantirTabelas();
  await db.execute({
    sql: `INSERT INTO anamnese_aluno (aluno_id, solicitada_em, respondida_em, respostas, endometriose, atualizado_em)
          VALUES (?, datetime('now'), datetime('now'), ?, ?, datetime('now'))
          ON CONFLICT(aluno_id) DO UPDATE SET respondida_em = COALESCE(respondida_em, datetime('now')),
            respostas = excluded.respostas, endometriose = excluded.endometriose, atualizado_em = datetime('now')`,
    args: [alunoId, JSON.stringify(respostas), endometriose],
  });
  if (endometriose) await criarProgramaCiclo(alunoId);
  else await desativarProgramaCiclo(alunoId);
  return { endometriose: Boolean(endometriose) };
}

async function temEndometriose(alunoId) {
  const linha = await lerLinha(alunoId);
  return Boolean(linha && linha.endometriose);
}

/** Dados do cartão "Meu ciclo hoje" — só para quem respondeu "sim" na endometriose. */
async function cicloDoAluno(alunoId) {
  if (!(await temEndometriose(alunoId))) return { disponivel: false };
  const { programa, fases } = await periodizacao.obterProgramaAtivo(alunoId);
  const ctx = await periodizacao.contextoDoAluno(alunoId);
  const hoje = periodizacao.hojeBrasilia();
  const reg = (await db.execute({ sql: 'SELECT fase_id, fase_nome, dor, faixa FROM ciclo_registros WHERE aluno_id = ? AND data = ?', args: [alunoId, hoje] })).rows[0] || null;
  return {
    disponivel: true,
    fases: programa && programa.tipo === 'ciclo' ? fases.map((f) => ({ id: f.id, nome: f.nome })) : [],
    fase_atual: ctx.resumo ? { id: ctx.resumo.fase.id, nome: ctx.resumo.fase.nome, rpe_alvo: ctx.resumo.fase.rpe_alvo, observacao: ctx.resumo.fase.observacao } : null,
    registro_hoje: reg ? { ...reg, orientacao: orientacaoPorDor(reg.dor).texto } : null,
  };
}

/** A aluna informa a fase do ciclo em que está e a dor de hoje (0 a 10). Guarda 1 registro por dia. */
async function registrarCiclo(alunoId, { faseId, dor }) {
  if (!(await temEndometriose(alunoId))) { const e = new Error('Função indisponível para este cadastro.'); e.status = 403; throw e; }
  const d = Number(dor);
  if (!Number.isInteger(d) || d < 0 || d > 10) { const e = new Error('Informe a dor de 0 a 10.'); e.status = 400; throw e; }
  const { programa, fases } = await periodizacao.obterProgramaAtivo(alunoId);
  let fase = null;
  if (faseId) {
    fase = programa && programa.tipo === 'ciclo' ? fases.find((f) => f.id === faseId) : null;
    if (!fase) { const e = new Error('Fase inválida.'); e.status = 400; throw e; }
    await db.execute({ sql: 'UPDATE periodizacoes SET fase_manual_id = ?, fase_manual_desde = COALESCE(CASE WHEN fase_manual_id = ? THEN fase_manual_desde END, ?) WHERE id = ?', args: [fase.id, fase.id, periodizacao.hojeBrasilia(), programa.id] });
  }
  const orient = orientacaoPorDor(d);
  await db.execute({
    sql: `INSERT INTO ciclo_registros (id, aluno_id, data, fase_id, fase_nome, dor, faixa) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(aluno_id, data) DO UPDATE SET fase_id = COALESCE(excluded.fase_id, fase_id), fase_nome = COALESCE(excluded.fase_nome, fase_nome), dor = excluded.dor, faixa = excluded.faixa`,
    args: [uuid(), alunoId, periodizacao.hojeBrasilia(), fase ? fase.id : null, fase ? fase.nome : null, d, orient.faixa],
  });
  return { faixa: orient.faixa, orientacao: orient.texto };
}

/** Para o painel: respostas já com os rótulos das perguntas + últimos registros do ciclo. */
async function resumoParaPainel(alunoId) {
  const e = await estado(alunoId);
  const itens = perguntasVisiveis(e.respostas, e.sexo_conhecido).filter((p) => e.respostas[p.id]).map((p) => {
    const r = e.respostas[p.id];
    let resposta = '';
    if (p.tipo === 'opcao') resposta = (p.opcoes.find((o) => o.v === r.v) || {}).l || '';
    else if (p.tipo === 'texto') resposta = r.t || '';
    else if (p.tipo === 'escala') resposta = `${r.n}/10`;
    else resposta = (r.r === 'sim' ? 'Sim' : 'Não') + (r.t ? ` — ${r.t}` : '');
    return { secao: p.secao, pergunta: p.rotulo, resposta };
  });
  let registros = [];
  if (e.endometriose) {
    registros = (await db.execute({ sql: 'SELECT data, fase_nome, dor, faixa FROM ciclo_registros WHERE aluno_id = ? ORDER BY data DESC LIMIT 14', args: [alunoId] })).rows;
  }
  return { respondida: e.respondida, respondida_em: e.respondida_em, endometriose: e.endometriose, itens, registros_ciclo: registros };
}

// ── Alcançar quem já é aluno (2026-12-08) ───────────────────────────────────────
// Quem já tem avaliação e ainda não respondeu vê o cartão no próximo acesso ao portal. Para não esperar o aluno
// abrir o portal, a recepção pode avisá-lo por notificação no celular ou por WhatsApp/e-mail (modelo abaixo).
const NOME_TEMPLATE_ANAMNESE = 'Anamnese pelo Portal do Aluno';
const TEMPLATE_ANAMNESE = {
  nome: NOME_TEMPLATE_ANAMNESE,
  saudacao: 'Olá {nome}!',
  corpo: 'Para montar o seu treino com mais segurança, precisamos que você responda uma anamnese rápida (leva uns 2 minutos).\n\n'
    + 'É só entrar no Portal do Aluno pelo link abaixo e tocar em "Responder agora". Suas respostas ficam só com a equipe da academia.',
  link_tipo: 'portal',
};

/** Garante o modelo de mensagem da anamnese (a migração também cria; aqui é a garantia para o painel não depender dela). */
async function garantirTemplateAnamnese() {
  const existente = (await db.execute({ sql: 'SELECT id FROM mensagens_templates WHERE nome = ?', args: [NOME_TEMPLATE_ANAMNESE] })).rows[0];
  if (existente) return existente.id;
  const id = uuid();
  await db.execute({
    sql: 'INSERT INTO mensagens_templates (id, nome, saudacao, corpo, link_tipo, ativo) VALUES (?, ?, ?, ?, ?, 1)',
    args: [id, TEMPLATE_ANAMNESE.nome, TEMPLATE_ANAMNESE.saudacao, TEMPLATE_ANAMNESE.corpo, TEMPLATE_ANAMNESE.link_tipo],
  });
  return id;
}

/**
 * Alunos ativos (categoria "aluno") que já têm avaliação e ainda não responderam a anamnese.
 * Cada um vem com: se tem notificação no celular ativada e quando/quantas vezes já foi lembrado.
 */
async function listarPendentes() {
  await garantirTabelas();
  const consulta = (comAvaliaPro) => `
    SELECT a.id, a.nome, an.lembrete_em, COALESCE(an.lembrete_qtd, 0) AS lembrete_qtd,
           EXISTS (SELECT 1 FROM push_subscriptions ps WHERE ps.aluno_id = a.id) AS tem_push
    FROM alunos a LEFT JOIN anamnese_aluno an ON an.aluno_id = a.id
    WHERE a.status = 'ativo' AND COALESCE(a.categoria, 'aluno') = 'aluno'
      AND an.respondida_em IS NULL
      AND (EXISTS (SELECT 1 FROM avaliacao_pipeline p WHERE p.aluno_id = a.id)
           OR EXISTS (SELECT 1 FROM avaliacoes_fisicas f WHERE f.aluno_id = a.id)
           ${comAvaliaPro ? "OR EXISTS (SELECT 1 FROM avaliacoes ax JOIN avaliandos v ON v.id = ax.avaliando_id WHERE v.origem = 'academia' AND v.externo_id = a.id)" : ''})
    ORDER BY a.nome`;
  let r;
  try {
    r = await db.execute(consulta(true));
  } catch (err) {
    if (!/no such (table|column)/i.test(String(err.message || err))) throw err;
    r = await db.execute(consulta(false)); // instalação sem o AvaliaPro
  }
  return r.rows.map((row) => ({ id: row.id, nome: row.nome, lembrete_em: row.lembrete_em, lembrete_qtd: Number(row.lembrete_qtd), tem_push: Boolean(Number(row.tem_push)) }));
}

/**
 * Avisa por notificação no celular os pendentes (ou só os `alunoIds` informados, se ainda forem pendentes).
 * Não reenvia a quem já foi avisado nas últimas `minDias` dias, para não incomodar.
 */
async function avisarPendentesPorPush({ alunoIds = null, minDias = 3 } = {}) {
  const webPush = require('./webPush.service');
  const pendentes = await listarPendentes();
  const escolhidos = alunoIds ? pendentes.filter((p) => alunoIds.includes(p.id)) : pendentes;
  const limite = Date.now() - minDias * 86400000;
  let enviados = 0; let semPush = 0; let jaAvisados = 0;
  for (const p of escolhidos) {
    if (!p.tem_push) { semPush += 1; continue; }
    if (p.lembrete_em && new Date(`${String(p.lembrete_em).replace(' ', 'T')}Z`).getTime() > limite) { jaAvisados += 1; continue; }
    // eslint-disable-next-line no-await-in-loop
    const r = await webPush.enviarParaAluno(p.id, {
      titulo: 'Anamnese rápida',
      corpo: 'Responda a anamnese no Portal do Aluno para montarmos seu treino com segurança. Leva uns 2 minutos.',
      url: '/portal.html',
      tag: 'anamnese',
    });
    if (r.enviados > 0) {
      enviados += 1;
      // eslint-disable-next-line no-await-in-loop
      await db.execute({
        sql: `INSERT INTO anamnese_aluno (aluno_id, solicitada_em, lembrete_em, lembrete_qtd) VALUES (?, datetime('now'), datetime('now'), 1)
              ON CONFLICT(aluno_id) DO UPDATE SET lembrete_em = datetime('now'), lembrete_qtd = lembrete_qtd + 1`,
        args: [p.id],
      });
    } else {
      semPush += 1;
    }
  }
  return { total: escolhidos.length, enviados, sem_push: semPush, ja_avisados: jaAvisados };
}

module.exports = {
  listarPendentes, avisarPendentesPorPush, garantirTemplateAnamnese, normalizarSexo, sexoDasAvaliacoes,
  PERGUNTAS, FASES_CICLO, NOME_PROGRAMA_CICLO, garantirTabelas, validarRespostas, perguntasVisiveis, marcarSolicitada, estado,
  salvar, temEndometriose, criarProgramaCiclo, cicloDoAluno, registrarCiclo, resumoParaPainel, orientacaoPorDor,
};
