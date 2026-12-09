// Gestão do acesso dos alunos ao portal (2026-12-09): ver quem já entrou, quem conectou a conta Google,
// consultar a senha (código de 4 dígitos) para passar ao aluno, desconectar o Google e refazer o 1º acesso.
// Admin e recepção; professor não. Consultar a senha fica registrado (quem, quando).
const express = require('express');
const { z } = require('zod');
const db = require('../db/client');
const { autenticar } = require('../middleware/auth');
const acessoTerminal = require('../services/acessoTerminal.service');
const { sqlAtualizadoEm } = require('../services/alunoAtualizadoEm.service');

const router = express.Router();
router.use(autenticar, (req, res, next) => {
  if (!['admin', 'recepcao'].includes(req.usuario?.papel)) return res.status(403).json({ erro: 'Sem permissão para gerenciar o acesso dos alunos.' });
  next();
});

const TAMANHO_PAGINA = 100;
let ok = false;
async function garantirEstrutura() {
  if (ok) return;
  try { await db.execute('ALTER TABLE alunos ADD COLUMN google_sub TEXT'); }
  catch (e) { if (!/duplicate column/i.test(e.message || '')) throw e; }
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_google_sub ON alunos(google_sub) WHERE google_sub IS NOT NULL');
  await db.execute(`CREATE TABLE IF NOT EXISTS acesso_portal_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, aluno_id TEXT NOT NULL, usuario_id TEXT, usuario_email TEXT,
    acao TEXT NOT NULL, criado_em TEXT DEFAULT (datetime('now')))`);
  ok = true;
}

async function registrar(req, alunoId, acao) {
  await db.execute({ sql: 'INSERT INTO acesso_portal_log (aluno_id, usuario_id, usuario_email, acao) VALUES (?, ?, ?, ?)', args: [alunoId, req.usuario.id || null, req.usuario.email || null, acao] });
}

function resumo(a) {
  return {
    id: a.id, nome: a.nome, cpf: a.cpf, email: a.email || '', status: a.status,
    google: Boolean(a.google_sub), ja_acessou: Boolean(a.portal_senha_revelada), tem_senha: Boolean(a.biometria_id),
  };
}

// GET /api/acesso-portal?busca=&filtro=google|sem_google|nunca
router.get('/', async (req, res, next) => {
  try {
    await garantirEstrutura();
    const { busca, filtro, inativos, inicio } = z.object({ busca: z.string().trim().optional(), filtro: z.enum(['google', 'sem_google', 'nunca']).optional(), inativos: z.string().optional(), inicio: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    const where = []; const args = [];
    if (busca) { where.push('(nome LIKE ? OR cpf LIKE ? OR email LIKE ?)'); const t = `%${busca}%`; args.push(t, t.replace(/\D/g, '') ? `%${busca.replace(/\D/g, '')}%` : t, t); }
    if (inativos !== '1') where.push("COALESCE(status,'') <> 'inativo'");
    if (filtro === 'google') where.push('google_sub IS NOT NULL');
    if (filtro === 'sem_google') where.push('google_sub IS NULL AND COALESCE(portal_senha_revelada,0) = 1');
    if (filtro === 'nunca') where.push('COALESCE(portal_senha_revelada,0) = 0');
    const filtroSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = Number((await db.execute({ sql: `SELECT COUNT(*) AS n FROM alunos ${filtroSql}`, args })).rows[0].n);
    const r = await db.execute({
      sql: `SELECT id, nome, cpf, email, status, google_sub, portal_senha_revelada, biometria_id FROM alunos
            ${filtroSql} ORDER BY nome COLLATE NOCASE LIMIT ${TAMANHO_PAGINA} OFFSET ?`,
      args: [...args, inicio],
    });
    res.json({ total, itens: r.rows.map(resumo) });
  } catch (err) { next(err); }
});

// GET /api/acesso-portal/:id — situação de um aluno + últimas ações
router.get('/:id', async (req, res, next) => {
  try {
    await garantirEstrutura();
    const a = (await db.execute({ sql: 'SELECT id, nome, cpf, email, status, google_sub, portal_senha_revelada, biometria_id FROM alunos WHERE id = ?', args: [req.params.id] })).rows[0];
    if (!a) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    const log = await db.execute({ sql: 'SELECT usuario_email, acao, criado_em FROM acesso_portal_log WHERE aluno_id = ? ORDER BY id DESC LIMIT 10', args: [a.id] });
    res.json({ ...resumo(a), historico: log.rows });
  } catch (err) { next(err); }
});

// POST /api/acesso-portal/:id/senha — mostra a senha do portal (gera se o aluno ainda não tem). Fica no histórico.
router.post('/:id/senha', async (req, res, next) => {
  try {
    await garantirEstrutura();
    const a = (await db.execute({ sql: 'SELECT id, biometria_id FROM alunos WHERE id = ?', args: [req.params.id] })).rows[0];
    if (!a) return res.status(404).json({ erro: 'Aluno não encontrado.' });
    const senha = a.biometria_id || await acessoTerminal.atribuirCodigoAluno(a.id);
    await registrar(req, a.id, 'consultou a senha');
    res.set('Cache-Control', 'no-store').json({ senha });
  } catch (err) { next(err); }
});

// DELETE /api/acesso-portal/:id/google — desconecta a conta Google (aluno conecta outra no portal)
router.delete('/:id/google', async (req, res, next) => {
  try {
    await garantirEstrutura();
    await db.execute({ sql: `UPDATE alunos SET google_sub = NULL${sqlAtualizadoEm()} WHERE id = ?`, args: [req.params.id] });
    await registrar(req, req.params.id, 'desconectou o Google');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/acesso-portal/:id/refazer-primeiro-acesso — a senha volta a ser mostrada ao aluno na próxima entrada
router.post('/:id/refazer-primeiro-acesso', async (req, res, next) => {
  try {
    await garantirEstrutura();
    await db.execute({ sql: `UPDATE alunos SET portal_senha_revelada = 0${sqlAtualizadoEm()} WHERE id = ?`, args: [req.params.id] });
    await registrar(req, req.params.id, 'refez o primeiro acesso');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
