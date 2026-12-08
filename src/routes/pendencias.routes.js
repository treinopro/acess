/**
 * Pendências (2026-08-14) — um só lugar pro professor ver tudo que precisa
 * de atenção: serviços vencidos (ver produtosServicos.routes.js), avaliações
 * físicas (renovação vencida, ou etapa do passo a passo ainda não
 * concluída), e ajuste de carga (2026-08-27 — ver treino_exercicios.
 * precisa_ajuste_carga em schema.sql). Nunca bloqueia acesso do aluno — é só
 * uma lista de lembretes internos pro staff.
 */
const express = require('express');
const { z } = require('zod');
const db = require('../db/client');
const { autenticar } = require('../middleware/auth');
const { listarPendenciasServicosVencidos } = require('./produtosServicos.routes');

const router = express.Router();
router.use(autenticar);

// Mesma cadência usada no portal (public/portal.js, CADENCIA_AVALIACAO_DIAS)
// — mantida em sincronia manualmente de propósito (são só duas ocorrências,
// não vale a complexidade de expor isso como configuração ainda).
const CADENCIA_AVALIACAO_DIAS = 90;

// Teste de força (2026-08-19): só vira pendência a partir de N dias depois
// de "prescrever treino" — antes disso o pipeline fica esperando, sem
// aparecer pro professor (mesmo espírito do lembrete de aniversariante: só
// aparece quando chega a hora).
const TESTE_FORCA_DIAS_ESPERA = 20;

const ETAPAS_AVALIACAO = ['realizada', 'prescrever_treino', 'teste_forca', 'treino_ok'];
const PROXIMA_ETAPA_LABEL = {
  realizada: 'Confirmar que a avaliação foi realizada',
  prescrever_treino: 'Prescrever treino',
  teste_forca: 'Fazer o teste de força e marcar concluído',
  treino_ok: 'Confirmar treino aplicado',
};

function diasDesde(dataHoraSql) {
  // Colunas etapa_*_em são gravadas com datetime('now') (SQLite, UTC, sem
  // timezone no texto) — new Date() do Node interpreta "YYYY-MM-DD HH:MM:SS"
  // como horário local, então normaliza pra formato ISO com "Z" antes de
  // parsear, senão o cálculo de dias fica errado dependendo do TZ do processo.
  const iso = dataHoraSql.includes('T') ? dataHoraSql : `${dataHoraSql.replace(' ', 'T')}Z`;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

// Dispensar avaliação (2026-12-07): a recepção pode tirar da lista uma avaliação
// (vencida ou com etapa pendente) de aluno que saiu da academia — não tem como
// avisá-lo. A coluna dispensada_em fica no próprio pipeline: uma avaliação NOVA
// do mesmo aluno é outro pipeline, então volta a gerar aviso normalmente.
// A coluna também está em migrate.js; aqui é garantida na primeira chamada para
// que a tela de Pendências não quebre se o servidor subir sem rodar a migração.
let colunaDispensadaGarantida = null;
function garantirColunaDispensada() {
  if (!colunaDispensadaGarantida) {
    colunaDispensadaGarantida = db.execute('ALTER TABLE avaliacao_pipeline ADD COLUMN dispensada_em TEXT')
      .catch((err) => {
        if (/duplicate column name/i.test(err.message)) return;
        colunaDispensadaGarantida = null; // tenta de novo na próxima chamada
        throw err;
      });
  }
  return colunaDispensadaGarantida;
}

/**
 * A avaliação MAIS RECENTE de cada aluno (por data_avaliacao) — só essa entra em qualquer pendência.
 * Se a mais recente foi dispensada, o aluno some da lista (não cai para uma avaliação mais antiga).
 */
async function listarPipelinesMaisRecentes() {
  await garantirColunaDispensada();
  const result = await db.execute(`
    WITH ranked AS (
      SELECT ap.*, a.nome as aluno_nome,
        ROW_NUMBER() OVER (PARTITION BY ap.aluno_id ORDER BY ap.data_avaliacao DESC, ap.criado_em DESC) as rn
      FROM avaliacao_pipeline ap
      JOIN alunos a ON a.id = ap.aluno_id
    )
    SELECT * FROM ranked WHERE rn = 1 AND dispensada_em IS NULL
  `);
  return result.rows;
}

/**
 * Data da avaliação mais recente de cada aluno, olhando TODAS as fontes: avaliações do cadastro, o pipeline
 * e o AvaliaPro (mesmo banco). Uma avaliação nova feita fora do pipeline também resolve a renovação.
 * Devolve Map(aluno_id -> 'AAAA-MM-DD').
 */
async function ultimaAvaliacaoPorAluno() {
  const mapa = new Map();
  const somar = (alunoId, data) => {
    const d = String(data || '').slice(0, 10);
    if (alunoId && d && (!mapa.has(alunoId) || d > mapa.get(alunoId))) mapa.set(alunoId, d);
  };
  const consultas = [
    'SELECT aluno_id, MAX(data_avaliacao) AS d FROM avaliacoes_fisicas GROUP BY aluno_id',
    'SELECT aluno_id, MAX(data_avaliacao) AS d FROM avaliacao_pipeline GROUP BY aluno_id',
    "SELECT v.externo_id AS aluno_id, MAX(ax.data) AS d FROM avaliacoes ax JOIN avaliandos v ON v.id = ax.avaliando_id WHERE v.origem = 'academia' GROUP BY v.externo_id",
  ];
  for (const sql of consultas) {
    try {
      (await db.execute(sql)).rows.forEach((r) => somar(r.aluno_id, r.d));
    } catch (err) {
      if (!/no such (table|column)/i.test(String(err.message || err))) throw err;
    }
  }
  return mapa;
}

function proximaEtapaPendente(pipeline) {
  if (!pipeline.etapa_realizada_em) return 'realizada';
  if (!pipeline.etapa_prescrever_treino_em) return 'prescrever_treino';
  if (!pipeline.etapa_teste_forca_em) return 'teste_forca';
  if (!pipeline.etapa_treino_ok_em) return 'treino_ok';
  return null; // pipeline completo
}

// Exercícios que o aluno reportou mais de 13 repetições no portal (ver
// LIMITE_REPETICOES_SEM_AJUSTE em portal.routes.js) — sinal de que a carga
// prescrita ficou fácil demais. Cada exercício individual some sozinho da
// lista quando o professor atualiza o campo "carga" dele (ver PUT
// /exercicios/:id em treinos.routes.js, que zera precisa_ajuste_carga nesse
// momento) — os exercícios já ficam destacados direto na ficha do treino
// (ver "precisaAjuste" em app.js), então aqui em Pendências agrupamos por
// TREINO (não por exercício): um aluno com 3 exercícios pra ajustar no mesmo
// treino gera 1 card só, não 3 — a pendência inteira some quando o último
// exercício daquele treino for ajustado.
async function listarPendenciasAjusteCarga() {
  const result = await db.execute(`
    SELECT t.id as treino_id, t.nome as treino_nome, t.aluno_id, a.nome as aluno_nome,
           COUNT(*) as qtd_exercicios, MAX(te.concluido_em) as concluido_em
    FROM treino_exercicios te
    JOIN treinos t ON t.id = te.treino_id
    JOIN alunos a ON a.id = t.aluno_id
    WHERE te.precisa_ajuste_carga = 1
    GROUP BY t.id
  `);
  return result.rows;
}

// GET /api/pendencias — junta serviços vencidos + avaliações (renovação
// vencida OU etapa do passo a passo pendente) + ajuste de carga, mais
// recentes primeiro.
router.get('/', async (req, res, next) => {
  try {
    const [servicos, pipelinesRecentes, ajustesCarga, ultimaAvaliacao] = await Promise.all([
      listarPendenciasServicosVencidos(),
      listarPipelinesMaisRecentes(),
      listarPendenciasAjusteCarga(),
      ultimaAvaliacaoPorAluno(),
    ]);

    const pendenciasAjusteCarga = ajustesCarga.map((t) => ({
      tipo: 'ajuste_carga',
      id: t.treino_id,
      aluno_id: t.aluno_id,
      aluno_nome: t.aluno_nome,
      detalhe: t.qtd_exercicios > 1
        ? `${t.treino_nome}: ${t.qtd_exercicios} exercícios passaram de 13 repetições — considere aumentar a carga.`
        : `${t.treino_nome}: 1 exercício passou de 13 repetições — considere aumentar a carga.`,
      data_referencia: (t.concluido_em || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
    }));

    const pendenciasServicos = servicos.map((s) => ({
      tipo: 'servico_vencido',
      id: s.id,
      aluno_id: s.aluno_id,
      aluno_nome: s.aluno_nome,
      detalhe: `${s.nome_produto_servico} venceu em ${s.data_vencimento}`,
      data_referencia: s.data_vencimento,
    }));

    const pendenciasAvaliacao = [];
    for (const p of pipelinesRecentes) {
      // Já existe avaliação mais nova (em qualquer fonte): esta renovação/etapa está resolvida.
      const maisNova = ultimaAvaliacao.get(p.aluno_id);
      if (maisNova && maisNova > String(p.data_avaliacao).slice(0, 10)) continue;
      const diasDesdeAvaliacao = Math.floor((Date.now() - new Date(`${p.data_avaliacao}T12:00:00Z`).getTime()) / 86400000);
      if (diasDesdeAvaliacao > CADENCIA_AVALIACAO_DIAS) {
        pendenciasAvaliacao.push({
          tipo: 'renovacao_avaliacao',
          id: p.id,
          aluno_id: p.aluno_id,
          aluno_nome: p.aluno_nome,
          detalhe: `Avaliação de ${p.data_avaliacao} venceu há ${diasDesdeAvaliacao - CADENCIA_AVALIACAO_DIAS} dia(s) — hora de renovar.`,
          data_referencia: p.data_avaliacao,
        });
        continue; // renovação vencida já cobre o caso — não empilha "etapa pendente" da mesma avaliação velha
      }
      const proxima = proximaEtapaPendente(p);
      // Teste de força só incomoda o professor a partir de
      // TESTE_FORCA_DIAS_ESPERA dias depois de prescrever o treino — antes
      // disso o pipeline fica "esperando" sem gerar pendência nenhuma.
      if (proxima === 'teste_forca' && diasDesde(p.etapa_prescrever_treino_em) < TESTE_FORCA_DIAS_ESPERA) continue;
      if (proxima) {
        pendenciasAvaliacao.push({
          tipo: 'etapa_avaliacao',
          id: p.id,
          aluno_id: p.aluno_id,
          aluno_nome: p.aluno_nome,
          etapa: proxima,
          detalhe: `Avaliação de ${p.data_avaliacao} — próxima etapa: ${PROXIMA_ETAPA_LABEL[proxima]}.`,
          data_referencia: p.data_avaliacao,
        });
      }
    }

    const pendencias = [...pendenciasServicos, ...pendenciasAvaliacao, ...pendenciasAjusteCarga]
      .sort((a, b) => (a.data_referencia < b.data_referencia ? -1 : 1));

    res.json({ pendencias });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/pendencias/avaliacao/:pipelineId/etapa { etapa: 'realizada'|'prescrever_treino'|'teste_forca'|'treino_ok' }
router.patch('/avaliacao/:pipelineId/etapa', async (req, res, next) => {
  try {
    const { etapa } = z.object({ etapa: z.enum(ETAPAS_AVALIACAO) }).parse(req.body);
    const coluna = `etapa_${etapa}_em`;
    const result = await db.execute({
      sql: `UPDATE avaliacao_pipeline SET ${coluna} = datetime('now') WHERE id = ?`,
      args: [req.params.pipelineId],
    });
    if (result.rowsAffected === 0) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/pendencias/avaliacao/:pipelineId/dispensar — tira a avaliação da lista de Pendências
// (renovação vencida ou etapa pendente). Só vale para esta avaliação: uma nova avaliação do aluno volta a gerar aviso.
router.patch('/avaliacao/:pipelineId/dispensar', async (req, res, next) => {
  try {
    await garantirColunaDispensada();
    const result = await db.execute({
      sql: "UPDATE avaliacao_pipeline SET dispensada_em = datetime('now') WHERE id = ? AND dispensada_em IS NULL",
      args: [req.params.pipelineId],
    });
    if (result.rowsAffected === 0) {
      const existe = await db.execute({ sql: 'SELECT 1 FROM avaliacao_pipeline WHERE id = ?', args: [req.params.pipelineId] });
      if (!existe.rows.length) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/pendencias/ajuste-carga/:treinoId/dispensar — tira o aviso de ajuste de carga deste treino
// (zera o sinal nos exercícios dele). Só volta se o aluno reportar de novo mais de 13 repetições no portal.
router.patch('/ajuste-carga/:treinoId/dispensar', async (req, res, next) => {
  try {
    const result = await db.execute({
      sql: 'UPDATE treino_exercicios SET precisa_ajuste_carga = 0 WHERE treino_id = ? AND precisa_ajuste_carga = 1',
      args: [req.params.treinoId],
    });
    if (result.rowsAffected === 0) {
      const existe = await db.execute({ sql: 'SELECT 1 FROM treinos WHERE id = ?', args: [req.params.treinoId] });
      if (!existe.rows.length) return res.status(404).json({ erro: 'Treino não encontrado.' });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
