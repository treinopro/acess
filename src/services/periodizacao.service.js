/**
 * Periodização do treino (2026-12-07). Um programa por aluno com FASES que mudam (ex.: menstrual /
 * folicular / ovulatória / lútea, ou adaptação / força / deload) e progressão de carga por exercício.
 *
 *  - periodizacoes: o programa do aluno (modo calendário ou manual; só um ativo por aluno).
 *  - periodizacao_fases: as fases, na ordem, cada uma com duração em dias, RPE-alvo e observação.
 *  - treino_exercicio_fases: prescrição do exercício NAQUELA fase (séries/carga/intervalo/observação);
 *    campo vazio = usa o valor base do exercício.
 *  - treino_exercicio_progressao: regra "sobe X (kg ou %) a cada N semanas", com limite opcional;
 *    conta as semanas desde o início da fase atual.
 *
 * Quem decide a fase atual:
 *  - modo 'calendario': pelo tempo desde data_inicio (soma a duração das fases; com `repetir` volta à primeira);
 *  - modo 'manual': a fase marcada pelo professor (a primeira, se ainda não marcou nenhuma);
 *  - em qualquer modo, `fase_manual_id` (forçar uma fase) vale até ser limpo.
 *
 * As tabelas são criadas pela migração E garantidas na primeira chamada (garantirTabelas), para o painel
 * e o portal não quebrarem se o servidor subir sem rodar a migração.
 */
const db = require('../db/client');

const DDL = [
  `CREATE TABLE IF NOT EXISTS periodizacoes (
    id TEXT PRIMARY KEY,
    aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    modo TEXT NOT NULL DEFAULT 'calendario',
    data_inicio TEXT NOT NULL,
    repetir INTEGER NOT NULL DEFAULT 0,
    tipo TEXT NOT NULL DEFAULT 'geral', -- 'ciclo' = criado pela anamnese (endometriose); 'geral' = montado pelo professor
    fase_manual_id TEXT,
    fase_manual_desde TEXT,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS periodizacao_fases (
    id TEXT PRIMARY KEY,
    periodizacao_id TEXT NOT NULL REFERENCES periodizacoes(id) ON DELETE CASCADE,
    nome TEXT NOT NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    duracao_dias INTEGER,
    rpe_alvo TEXT,
    observacao TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS treino_exercicio_fases (
    treino_exercicio_id TEXT NOT NULL REFERENCES treino_exercicios(id) ON DELETE CASCADE,
    fase_id TEXT NOT NULL REFERENCES periodizacao_fases(id) ON DELETE CASCADE,
    series TEXT,
    carga TEXT,
    intervalo TEXT,
    observacao TEXT,
    PRIMARY KEY (treino_exercicio_id, fase_id)
  )`,
  `CREATE TABLE IF NOT EXISTS treino_exercicio_progressao (
    treino_exercicio_id TEXT PRIMARY KEY REFERENCES treino_exercicios(id) ON DELETE CASCADE,
    incremento REAL NOT NULL,
    unidade TEXT NOT NULL DEFAULT 'kg',
    cada_semanas INTEGER NOT NULL DEFAULT 1,
    limite REAL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_periodizacoes_aluno ON periodizacoes(aluno_id)',
  'CREATE INDEX IF NOT EXISTS idx_periodizacao_fases_prog ON periodizacao_fases(periodizacao_id)',
];

let tabelasGarantidas = null;
function garantirTabelas() {
  if (!tabelasGarantidas) {
    tabelasGarantidas = (async () => {
      for (const sql of DDL) await db.execute(sql);
    })().catch((err) => { tabelasGarantidas = null; throw err; });
  }
  return tabelasGarantidas;
}

/** Hoje (AAAA-MM-DD) no horário de Brasília — a fase vira à meia-noite daqui, não da UTC. */
function hojeBrasilia() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function diasEntre(dataA, dataB) {
  const t = (d) => { const [a, m, dia] = String(d).slice(0, 10).split('-').map(Number); return Date.UTC(a, m - 1, dia, 12); };
  return Math.round((t(dataB) - t(dataA)) / 86400000);
}

/**
 * Descobre a fase atual. `fases` já ordenadas. Devolve null se não há fase aplicável, ou
 * { fase, dias_na_fase, dias_total_fase, indice, encerrado }.
 */
function descobrirFaseAtual(programa, fases, hoje = hojeBrasilia()) {
  if (!programa || !fases.length) return null;
  const montar = (indice, diasNaFase) => ({
    fase: fases[indice], indice, dias_na_fase: Math.max(0, diasNaFase), dias_total_fase: fases[indice].duracao_dias || null, encerrado: false,
  });

  if (programa.fase_manual_id) {
    const i = fases.findIndex((f) => f.id === programa.fase_manual_id);
    if (i >= 0) return montar(i, diasEntre(programa.fase_manual_desde || programa.data_inicio, hoje));
  }
  if (programa.modo === 'manual') return montar(0, diasEntre(programa.data_inicio, hoje));

  // Calendário: percorre as fases somando a duração (fase sem duração ocupa o resto e não passa dela).
  const decorrido = diasEntre(programa.data_inicio, hoje);
  if (decorrido < 0) return { ...montar(0, 0), aguardando_inicio: true };
  const total = fases.reduce((s, f) => s + (f.duracao_dias || 0), 0);
  let alvo = decorrido;
  if (total > 0 && decorrido >= total) {
    if (!programa.repetir) return { ...montar(fases.length - 1, decorrido - (total - (fases[fases.length - 1].duracao_dias || 0))), encerrado: true };
    alvo = decorrido % total;
  }
  let acumulado = 0;
  for (let i = 0; i < fases.length; i += 1) {
    const dur = fases[i].duracao_dias;
    if (!dur || alvo < acumulado + dur) return montar(i, alvo - acumulado);
    acumulado += dur;
  }
  return montar(fases.length - 1, alvo - acumulado);
}

/** Lê o número no começo de uma carga ("20kg", "12,5 kg") — null se a carga não começa por número. */
function lerCarga(texto) {
  const m = /^\s*(\d+(?:[.,]\d+)?)(.*)$/.exec(String(texto || ''));
  if (!m) return null;
  return { valor: parseFloat(m[1].replace(',', '.')), sufixo: m[2] };
}

function formatarNumero(n) {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

/**
 * Aplica a regra de progressão à carga. `diasNaFase` conta a partir do início da fase atual.
 * Só mexe em carga que começa por número; o resto ("peso corporal") segue como está.
 */
function aplicarProgressao(carga, regra, diasNaFase) {
  if (!regra || !carga) return { carga, passos: 0 };
  const lida = lerCarga(carga);
  if (!lida) return { carga, passos: 0 };
  const cada = Math.max(1, Number(regra.cada_semanas) || 1);
  const passos = Math.floor(Math.max(0, diasNaFase) / 7 / cada);
  if (!passos) return { carga, passos: 0 };
  const inc = Number(regra.incremento) || 0;
  let valor = regra.unidade === '%' ? lida.valor * ((1 + inc / 100) ** passos) : lida.valor + inc * passos;
  if (regra.limite != null && regra.limite !== '') {
    const limite = Number(regra.limite);
    valor = inc >= 0 ? Math.min(valor, limite) : Math.max(valor, limite);
  }
  valor = Math.max(0, valor);
  return { carga: `${formatarNumero(valor)}${lida.sufixo}`, passos };
}

/** Prescrição do exercício hoje: base + o que a fase sobrescreve + progressão. */
function prescricaoEfetiva(exercicio, sobrescritaFase, regra, diasNaFase) {
  const pegar = (campo) => {
    const v = sobrescritaFase && sobrescritaFase[campo];
    return v != null && String(v).trim() !== '' ? v : exercicio[campo];
  };
  const base = { series: pegar('series'), carga: pegar('carga'), intervalo: pegar('intervalo'), observacao: pegar('observacao') };
  const { carga, passos } = aplicarProgressao(base.carga, regra, diasNaFase);
  return { ...base, carga, progressao_passos: passos };
}

async function obterProgramaAtivo(alunoId) {
  await garantirTabelas();
  const prog = (await db.execute({ sql: 'SELECT * FROM periodizacoes WHERE aluno_id = ? AND ativo = 1 ORDER BY criado_em DESC LIMIT 1', args: [alunoId] })).rows[0];
  if (!prog) return { programa: null, fases: [] };
  const fases = (await db.execute({ sql: 'SELECT * FROM periodizacao_fases WHERE periodizacao_id = ? ORDER BY ordem', args: [prog.id] })).rows;
  return { programa: prog, fases };
}

/**
 * Para o portal e o painel: devolve { resumo, aplicar(exercicio) }. Sem programa ativo, `resumo` é null e
 * `aplicar` devolve o exercício como está.
 */
async function contextoDoAluno(alunoId, hoje = hojeBrasilia()) {
  const { programa, fases } = await obterProgramaAtivo(alunoId);
  const atual = descobrirFaseAtual(programa, fases, hoje);
  if (!atual) return { resumo: null, aplicar: (ex) => ex };

  const sobrescritas = new Map();
  const regras = new Map();
  const fasesIds = fases.map((f) => f.id);
  if (fasesIds.length) {
    const r = await db.execute({
      sql: `SELECT * FROM treino_exercicio_fases WHERE fase_id = ?`,
      args: [atual.fase.id],
    });
    r.rows.forEach((row) => sobrescritas.set(row.treino_exercicio_id, row));
  }
  (await db.execute('SELECT * FROM treino_exercicio_progressao')).rows.forEach((row) => regras.set(row.treino_exercicio_id, row));

  const resumo = {
    nome: programa.nome,
    modo: programa.modo,
    fase: { id: atual.fase.id, nome: atual.fase.nome, rpe_alvo: atual.fase.rpe_alvo || null, observacao: atual.fase.observacao || null },
    semana_na_fase: Math.floor(atual.dias_na_fase / 7) + 1,
    dia_na_fase: atual.dias_na_fase + 1,
    dias_total_fase: atual.dias_total_fase,
    encerrado: Boolean(atual.encerrado),
    aguardando_inicio: Boolean(atual.aguardando_inicio),
  };
  const aplicar = (ex) => ({ ...ex, ...prescricaoEfetiva(ex, sobrescritas.get(ex.id), regras.get(ex.id), atual.dias_na_fase) });
  return { resumo, aplicar };
}

module.exports = {
  DDL, garantirTabelas, hojeBrasilia, diasEntre, descobrirFaseAtual, lerCarga, aplicarProgressao,
  prescricaoEfetiva, obterProgramaAtivo, contextoDoAluno,
};
