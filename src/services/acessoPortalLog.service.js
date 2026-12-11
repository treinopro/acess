// Histórico de acesso ao portal (2026-12-10): guarda o que o ALUNO faz no portal (entrou, concluiu treino, chamou
// o professor, conectou o Google...) e o que a EQUIPE faz na tela "Acesso ao Portal" (consultou a senha...).
// Registro do aluno: usuario_email NULL. Falha de gravação nunca atrapalha a ação principal.
const db = require('../db/client');

let ok = false;
async function garantirEstrutura() {
  if (ok) return;
  try { await db.execute('ALTER TABLE alunos ADD COLUMN google_sub TEXT'); }
  catch (e) { if (!/duplicate column/i.test(e.message || '')) throw e; }
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_google_sub ON alunos(google_sub) WHERE google_sub IS NOT NULL');
  await db.execute(`CREATE TABLE IF NOT EXISTS acesso_portal_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, aluno_id TEXT NOT NULL, usuario_id TEXT, usuario_email TEXT,
    acao TEXT NOT NULL, criado_em TEXT DEFAULT (datetime('now')))`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_acesso_portal_log_aluno ON acesso_portal_log(aluno_id, id)');
  ok = true;
}

async function registrar(alunoId, acao, usuario = null) {
  await garantirEstrutura();
  await db.execute({
    sql: 'INSERT INTO acesso_portal_log (aluno_id, usuario_id, usuario_email, acao) VALUES (?, ?, ?, ?)',
    args: [alunoId, usuario?.id || null, usuario?.email || null, acao],
  });
}

// Ação do aluno no portal — nunca lança erro. `minutosEntre` evita encher o histórico com a mesma ação repetida
// (ex.: "entrou no portal" a cada atualização da tela).
function registrarDoAluno(alunoId, acao, { minutosEntre = 0 } = {}) {
  return (async () => {
    await garantirEstrutura();
    if (minutosEntre > 0) {
      const r = await db.execute({
        sql: `SELECT 1 FROM acesso_portal_log WHERE aluno_id = ? AND acao = ? AND usuario_email IS NULL AND criado_em > datetime('now', ?) LIMIT 1`,
        args: [alunoId, acao, `-${minutosEntre} minutes`],
      });
      if (r.rows.length) return;
    }
    await registrar(alunoId, acao);
  })().catch((e) => console.error('[acessoPortalLog]', e.message));
}

module.exports = { garantirEstrutura, registrar, registrarDoAluno };
