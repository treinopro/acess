/**
 * Periodização (2026-12-07) — ver src/services/periodizacao.service.js para o modelo.
 *   GET    /api/periodizacao/aluno/:alunoId            programa + fases + fase atual
 *   PUT    /api/periodizacao/aluno/:alunoId            cria/substitui o programa e as fases
 *   POST   /api/periodizacao/aluno/:alunoId/fase-atual { fase_id }   força uma fase
 *   DELETE /api/periodizacao/aluno/:alunoId/fase-atual               volta ao calendário
 *   DELETE /api/periodizacao/aluno/:alunoId            encerra o programa (o treino volta ao normal)
 *   GET    /api/periodizacao/exercicio/:id             prescrição por fase + regra de progressão
 *   PUT    /api/periodizacao/exercicio/:id             grava as duas coisas
 */
const express = require('express');
const { v4: uuid } = require('uuid');
const { z } = require('zod');
const db = require('../db/client');
const { autenticar } = require('../middleware/auth');
const periodizacao = require('../services/periodizacao.service');
const anamnese = require('../services/anamnese.service');

const router = express.Router();
router.use(autenticar);

const texto = z.string().trim().max(500).optional().nullable().transform((v) => (v ? v : null));
const faseSchema = z.object({
  id: z.string().optional(),
  nome: z.string().trim().min(1).max(80),
  duracao_dias: z.number().int().min(1).max(730).optional().nullable(),
  rpe_alvo: z.string().trim().max(20).optional().nullable().transform((v) => (v ? v : null)),
  observacao: texto,
  // Ajuste automático (% sobre a prescrição normal); omitido = mantém o que já estava gravado.
  pct_series: z.number().int().min(10).max(200).optional().nullable(),
  pct_carga: z.number().int().min(10).max(200).optional().nullable(),
  pct_intervalo: z.number().int().min(50).max(300).optional().nullable(),
});
const programaSchema = z.object({
  nome: z.string().trim().min(1).max(80),
  modo: z.enum(['calendario', 'manual']),
  data_inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  repetir: z.boolean().optional().default(false),
  fases: z.array(faseSchema).min(1).max(20),
});

async function resumoDoAluno(alunoId) {
  const { programa, fases } = await periodizacao.obterProgramaAtivo(alunoId);
  // permite_ciclo: só quem respondeu "sim" para endometriose na anamnese pode usar o modelo de ciclo.
  const permiteCiclo = await anamnese.temEndometriose(alunoId);
  let motivoSemCiclo = null;
  if (!permiteCiclo) {
    try {
      const e = await anamnese.estado(alunoId);
      if (!e.respondida) motivoSemCiclo = 'A anamnese do portal ainda não foi respondida (a anamnese antiga do cadastro não vale para isso).';
      else if (e.sexo_conhecido === 'M' || (e.respostas.sexo && e.respostas.sexo.v === 'M')) motivoSemCiclo = 'A anamnese foi respondida, mas o sexo registrado não é feminino.';
      else motivoSemCiclo = 'A anamnese foi respondida, mas sem endometriose ("Não") — ou foi respondida antes dessa pergunta existir; peça para a aluna atualizar no portal.';
    } catch (err) { motivoSemCiclo = null; }
  }
  if (!programa) return { programa: null, fases: [], atual: null, permite_ciclo: permiteCiclo, motivo_sem_ciclo: motivoSemCiclo };
  const ctx = await periodizacao.contextoDoAluno(alunoId);
  return {
    programa: {
      id: programa.id, nome: programa.nome, modo: programa.modo, tipo: programa.tipo || 'geral', data_inicio: programa.data_inicio,
      repetir: Boolean(programa.repetir), fase_manual_id: programa.fase_manual_id || null,
    },
    fases: fases.map((f) => ({
      id: f.id, nome: f.nome, duracao_dias: f.duracao_dias, rpe_alvo: f.rpe_alvo, observacao: f.observacao,
      pct_series: f.pct_series ?? 100, pct_carga: f.pct_carga ?? 100, pct_intervalo: f.pct_intervalo ?? 100,
    })),
    atual: ctx.resumo,
    permite_ciclo: permiteCiclo,
    motivo_sem_ciclo: motivoSemCiclo,
  };
}

router.get('/aluno/:alunoId', async (req, res, next) => {
  try { res.json(await resumoDoAluno(req.params.alunoId)); } catch (err) { next(err); }
});

router.put('/aluno/:alunoId', async (req, res, next) => {
  try {
    await periodizacao.garantirTabelas();
    const dados = programaSchema.parse(req.body);
    const aluno = await db.execute({ sql: 'SELECT 1 FROM alunos WHERE id = ?', args: [req.params.alunoId] });
    if (!aluno.rows.length) return res.status(404).json({ erro: 'Aluno não encontrado.' });

    const existente = (await db.execute({ sql: 'SELECT * FROM periodizacoes WHERE aluno_id = ? AND ativo = 1 LIMIT 1', args: [req.params.alunoId] })).rows[0];
    const programaId = existente ? existente.id : uuid();
    if (existente) {
      await db.execute({ sql: 'UPDATE periodizacoes SET nome = ?, modo = ?, data_inicio = ?, repetir = ? WHERE id = ?', args: [dados.nome, dados.modo, dados.data_inicio, dados.repetir ? 1 : 0, programaId] });
    } else {
      await db.execute({ sql: 'INSERT INTO periodizacoes (id, aluno_id, nome, modo, data_inicio, repetir) VALUES (?, ?, ?, ?, ?, ?)', args: [programaId, req.params.alunoId, dados.nome, dados.modo, dados.data_inicio, dados.repetir ? 1 : 0] });
    }

    // Fases: mantém o id das que já existiam (preserva a prescrição por fase dos exercícios); apaga as removidas.
    const idsAtuais = new Set((await db.execute({ sql: 'SELECT id FROM periodizacao_fases WHERE periodizacao_id = ?', args: [programaId] })).rows.map((r) => r.id));
    const idsMantidos = new Set();
    for (let i = 0; i < dados.fases.length; i += 1) {
      const f = dados.fases[i];
      if (f.id && idsAtuais.has(f.id)) {
        idsMantidos.add(f.id);
        await db.execute({
          sql: 'UPDATE periodizacao_fases SET nome = ?, ordem = ?, duracao_dias = ?, rpe_alvo = ?, observacao = ?, pct_series = COALESCE(?, pct_series), pct_carga = COALESCE(?, pct_carga), pct_intervalo = COALESCE(?, pct_intervalo) WHERE id = ?',
          args: [f.nome, i, f.duracao_dias ?? null, f.rpe_alvo, f.observacao, f.pct_series ?? null, f.pct_carga ?? null, f.pct_intervalo ?? null, f.id],
        });
      } else {
        const novoId = uuid();
        idsMantidos.add(novoId);
        await db.execute({
          sql: 'INSERT INTO periodizacao_fases (id, periodizacao_id, nome, ordem, duracao_dias, rpe_alvo, observacao, pct_series, pct_carga, pct_intervalo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: [novoId, programaId, f.nome, i, f.duracao_dias ?? null, f.rpe_alvo, f.observacao, f.pct_series ?? null, f.pct_carga ?? null, f.pct_intervalo ?? null],
        });
      }
    }
    for (const id of idsAtuais) {
      if (idsMantidos.has(id)) continue;
      await db.execute({ sql: 'DELETE FROM treino_exercicio_fases WHERE fase_id = ?', args: [id] });
      await db.execute({ sql: 'DELETE FROM periodizacao_fases WHERE id = ?', args: [id] });
      await db.execute({ sql: 'UPDATE periodizacoes SET fase_manual_id = NULL, fase_manual_desde = NULL WHERE id = ? AND fase_manual_id = ?', args: [programaId, id] });
    }
    res.json(await resumoDoAluno(req.params.alunoId));
  } catch (err) { next(err); }
});

// Modelo "treino por fase do ciclo" (Menstrual / Folicular / Ovulatória / Lútea). Só para quem respondeu "sim"
// para endometriose na anamnese — para os demais alunos a função não existe.
router.post('/aluno/:alunoId/modelo-ciclo', async (req, res, next) => {
  try {
    if (!(await anamnese.temEndometriose(req.params.alunoId))) {
      return res.status(403).json({ erro: 'Este aluno não informou endometriose na anamnese; o modelo de ciclo não está disponível.' });
    }
    await anamnese.criarProgramaCiclo(req.params.alunoId, { substituir: true });
    res.json(await resumoDoAluno(req.params.alunoId));
  } catch (err) { next(err); }
});

router.post('/aluno/:alunoId/fase-atual', async (req, res, next) => {
  try {
    const { fase_id: faseId } = z.object({ fase_id: z.string().min(1) }).parse(req.body);
    const { programa, fases } = await periodizacao.obterProgramaAtivo(req.params.alunoId);
    if (!programa) return res.status(404).json({ erro: 'Este aluno não tem periodização ativa.' });
    if (!fases.some((f) => f.id === faseId)) return res.status(400).json({ erro: 'Fase inválida.' });
    await db.execute({ sql: 'UPDATE periodizacoes SET fase_manual_id = ?, fase_manual_desde = ? WHERE id = ?', args: [faseId, periodizacao.hojeBrasilia(), programa.id] });
    res.json(await resumoDoAluno(req.params.alunoId));
  } catch (err) { next(err); }
});

router.delete('/aluno/:alunoId/fase-atual', async (req, res, next) => {
  try {
    const { programa } = await periodizacao.obterProgramaAtivo(req.params.alunoId);
    if (!programa) return res.status(404).json({ erro: 'Este aluno não tem periodização ativa.' });
    await db.execute({ sql: 'UPDATE periodizacoes SET fase_manual_id = NULL, fase_manual_desde = NULL WHERE id = ?', args: [programa.id] });
    res.json(await resumoDoAluno(req.params.alunoId));
  } catch (err) { next(err); }
});

router.delete('/aluno/:alunoId', async (req, res, next) => {
  try {
    await periodizacao.garantirTabelas();
    await db.execute({ sql: 'UPDATE periodizacoes SET ativo = 0 WHERE aluno_id = ? AND ativo = 1', args: [req.params.alunoId] });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/exercicio/:id', async (req, res, next) => {
  try {
    await periodizacao.garantirTabelas();
    const fases = (await db.execute({ sql: 'SELECT fase_id, series, carga, intervalo, observacao FROM treino_exercicio_fases WHERE treino_exercicio_id = ?', args: [req.params.id] })).rows;
    const progressao = (await db.execute({ sql: 'SELECT incremento, unidade, cada_semanas, limite FROM treino_exercicio_progressao WHERE treino_exercicio_id = ?', args: [req.params.id] })).rows[0] || null;
    res.json({ fases, progressao });
  } catch (err) { next(err); }
});

const exercicioPeriodSchema = z.object({
  fases: z.array(z.object({ fase_id: z.string(), series: texto, carga: texto, intervalo: texto, observacao: texto })).default([]),
  progressao: z.object({
    incremento: z.number().finite().min(-1000).max(1000),
    unidade: z.enum(['kg', '%']),
    cada_semanas: z.number().int().min(1).max(52),
    limite: z.number().finite().min(0).max(100000).optional().nullable(),
  }).nullable().optional(),
});

router.put('/exercicio/:id', async (req, res, next) => {
  try {
    await periodizacao.garantirTabelas();
    const dados = exercicioPeriodSchema.parse(req.body);
    const ex = await db.execute({ sql: 'SELECT te.id, t.aluno_id FROM treino_exercicios te JOIN treinos t ON t.id = te.treino_id WHERE te.id = ?', args: [req.params.id] });
    if (!ex.rows[0]) return res.status(404).json({ erro: 'Exercício não encontrado.' });
    const { fases: fasesDoAluno } = await periodizacao.obterProgramaAtivo(ex.rows[0].aluno_id);
    const idsValidos = new Set(fasesDoAluno.map((f) => f.id));

    await db.execute({ sql: 'DELETE FROM treino_exercicio_fases WHERE treino_exercicio_id = ?', args: [req.params.id] });
    for (const f of dados.fases) {
      if (!idsValidos.has(f.fase_id)) continue;
      if (!f.series && !f.carga && !f.intervalo && !f.observacao) continue; // tudo vazio = segue o valor base
      await db.execute({ sql: 'INSERT INTO treino_exercicio_fases (treino_exercicio_id, fase_id, series, carga, intervalo, observacao) VALUES (?, ?, ?, ?, ?, ?)', args: [req.params.id, f.fase_id, f.series, f.carga, f.intervalo, f.observacao] });
    }
    await db.execute({ sql: 'DELETE FROM treino_exercicio_progressao WHERE treino_exercicio_id = ?', args: [req.params.id] });
    if (dados.progressao && dados.progressao.incremento !== 0) {
      const p = dados.progressao;
      await db.execute({ sql: 'INSERT INTO treino_exercicio_progressao (treino_exercicio_id, incremento, unidade, cada_semanas, limite) VALUES (?, ?, ?, ?, ?)', args: [req.params.id, p.incremento, p.unidade, p.cada_semanas, p.limite ?? null] });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
