const express = require('express');
const { v4: uuid } = require('uuid');
const { z } = require('zod');
const db = require('../db/client');
const { autenticar } = require('../middleware/auth');

// Periodização + testes físicos de resistência do tronco (port do TreinoPro).
// Só equipe autenticada; o aluno lê a periodização por GET /api/portal/periodizacao.
const router = express.Router();
router.use(autenticar);

const TIPOS_TESTE = ['prancha', 'prancha_lateral_d', 'prancha_lateral_e', 'sorensen', 'flexao_tronco'];
const dataSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const faseSchema = z.object({
  nome: z.string().trim().min(1).max(80),
  foco: z.string().max(200).optional().nullable(),
  semanas: z.number().int().min(1).max(52),
  series_repeticoes: z.string().max(60).optional().nullable(),
  intensidade: z.string().max(60).optional().nullable(),
});
const periodizacaoSchema = z.object({
  aluno_id: z.string().min(1),
  nome: z.string().trim().min(1).max(120),
  objetivo: z.string().max(300).optional().nullable(),
  data_inicio: dataSchema,
  visivel_portal: z.boolean().optional().default(true),
  observacoes_internas: z.string().max(2000).optional().nullable(),
  fases: z.array(faseSchema).max(20).default([]),
});

async function carregarComFases(linhas) {
  const saida = [];
  for (const p of linhas) {
    const f = await db.execute({ sql: 'SELECT * FROM periodizacao_fases WHERE periodizacao_id = ? ORDER BY ordem', args: [p.id] });
    saida.push({ ...p, fases: f.rows });
  }
  return saida;
}

async function gravarFases(periodizacaoId, fases) {
  await db.execute({ sql: 'DELETE FROM periodizacao_fases WHERE periodizacao_id = ?', args: [periodizacaoId] });
  let ordem = 0;
  for (const f of fases) {
    await db.execute({
      sql: `INSERT INTO periodizacao_fases (id, periodizacao_id, ordem, nome, foco, semanas, series_repeticoes, intensidade)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [uuid(), periodizacaoId, ordem++, f.nome, f.foco || null, f.semanas, f.series_repeticoes || null, f.intensidade || null],
    });
  }
}

// GET /api/periodizacao?aluno_id=
router.get('/', async (req, res, next) => {
  try {
    const { aluno_id } = z.object({ aluno_id: z.string().min(1) }).parse(req.query);
    const r = await db.execute({ sql: 'SELECT * FROM periodizacoes WHERE aluno_id = ? ORDER BY data_inicio DESC, criado_em DESC', args: [aluno_id] });
    res.json(await carregarComFases(r.rows));
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const d = periodizacaoSchema.parse(req.body);
    const aluno = await db.execute({ sql: 'SELECT id FROM alunos WHERE id = ?', args: [d.aluno_id] });
    if (!aluno.rows.length) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    const id = uuid();
    await db.execute({
      sql: `INSERT INTO periodizacoes (id, aluno_id, nome, objetivo, data_inicio, visivel_portal, observacoes_internas)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [id, d.aluno_id, d.nome, d.objetivo || null, d.data_inicio, d.visivel_portal ? 1 : 0, d.observacoes_internas || null],
    });
    await gravarFases(id, d.fases);
    const r = await db.execute({ sql: 'SELECT * FROM periodizacoes WHERE id = ?', args: [id] });
    res.status(201).json((await carregarComFases(r.rows))[0]);
  } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const d = periodizacaoSchema.omit({ aluno_id: true }).parse(req.body);
    const atual = await db.execute({ sql: 'SELECT id FROM periodizacoes WHERE id = ?', args: [req.params.id] });
    if (!atual.rows.length) return res.status(404).json({ erro: 'Periodização não encontrada.' });
    await db.execute({
      sql: `UPDATE periodizacoes SET nome = ?, objetivo = ?, data_inicio = ?, visivel_portal = ?, observacoes_internas = ? WHERE id = ?`,
      args: [d.nome, d.objetivo || null, d.data_inicio, d.visivel_portal ? 1 : 0, d.observacoes_internas || null, req.params.id],
    });
    await gravarFases(req.params.id, d.fases);
    const r = await db.execute({ sql: 'SELECT * FROM periodizacoes WHERE id = ?', args: [req.params.id] });
    res.json((await carregarComFases(r.rows))[0]);
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await db.execute({ sql: 'DELETE FROM periodizacoes WHERE id = ?', args: [req.params.id] });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// ---- Testes físicos de resistência do tronco ----
const testeSchema = z.object({
  aluno_id: z.string().min(1),
  data: dataSchema,
  tipo: z.enum(TIPOS_TESTE),
  segundos: z.number().int().min(0).max(3600),
  observacao: z.string().max(300).optional().nullable(),
});

router.get('/testes', async (req, res, next) => {
  try {
    const { aluno_id } = z.object({ aluno_id: z.string().min(1) }).parse(req.query);
    const r = await db.execute({ sql: 'SELECT * FROM testes_fisicos WHERE aluno_id = ? ORDER BY data DESC, criado_em DESC', args: [aluno_id] });
    res.json(r.rows);
  } catch (err) { next(err); }
});

router.post('/testes', async (req, res, next) => {
  try {
    const d = testeSchema.parse(req.body);
    const aluno = await db.execute({ sql: 'SELECT id FROM alunos WHERE id = ?', args: [d.aluno_id] });
    if (!aluno.rows.length) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    const id = uuid();
    await db.execute({
      sql: 'INSERT INTO testes_fisicos (id, aluno_id, data, tipo, segundos, observacao) VALUES (?, ?, ?, ?, ?, ?)',
      args: [id, d.aluno_id, d.data, d.tipo, d.segundos, d.observacao || null],
    });
    const r = await db.execute({ sql: 'SELECT * FROM testes_fisicos WHERE id = ?', args: [id] });
    res.status(201).json(r.rows[0]);
  } catch (err) { next(err); }
});

router.delete('/testes/:id', async (req, res, next) => {
  try {
    await db.execute({ sql: 'DELETE FROM testes_fisicos WHERE id = ?', args: [req.params.id] });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
