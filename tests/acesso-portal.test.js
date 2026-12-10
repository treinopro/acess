const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = 'file:' + path.join(os.tmpdir(), `acesso-portal-${process.pid}.db`);
process.env.JWT_SECRET = 'teste';
const express = require('express');
const db = require('../src/db/client');
const { assinarToken } = require('../src/utils/jwt');
const rotas = require('../src/routes/acessoPortal.routes');

async function subir() {
  await db.execute('CREATE TABLE IF NOT EXISTS alunos (id TEXT PRIMARY KEY, nome TEXT, cpf TEXT, email TEXT, status TEXT, biometria_id TEXT, portal_senha_revelada INTEGER DEFAULT 0)');
  await db.execute("INSERT INTO alunos (id, nome, cpf, email, status, biometria_id, portal_senha_revelada) VALUES ('a1','Ana','111','ana@x.com','ativo','0042',1),('a2','Beto','222','','ativo',NULL,0)");
  const app = express(); app.use(express.json()); app.use('/api/acesso-portal', rotas);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ erro: err.message }));
  return new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
}
const chamar = (s, papel, metodo, url) => fetch(`http://localhost:${s.address().port}/api/acesso-portal${url}`, {
  method: metodo, headers: { authorization: `Bearer ${assinarToken({ id: 'u1', email: 'u@x.com', papel })}` },
});

test('recepção vê senha (com histórico), desconecta Google; professor é barrado', async () => {
  const s = await subir();
  try {
    assert.equal((await chamar(s, 'professor', 'GET', '')).status, 403);
    const lista = await (await chamar(s, 'recepcao', 'GET', '?filtro=nunca')).json();
    assert.deepEqual(lista.itens.map((a) => a.nome), ['Beto']);
    const senha = await (await chamar(s, 'recepcao', 'POST', '/a1/senha')).json();
    assert.equal(senha.senha, '0042');
    await db.execute("UPDATE alunos SET google_sub = 'g1' WHERE id = 'a1'");
    assert.equal((await (await chamar(s, 'admin', 'GET', '?filtro=google')).json()).itens.length, 1);
    await chamar(s, 'recepcao', 'DELETE', '/a1/google');
    const det = await (await chamar(s, 'recepcao', 'GET', '/a1')).json();
    assert.equal(det.google, false);
    assert.deepEqual(det.historico.map((h) => h.acao), ['desconectou o Google', 'consultou a senha']);
  } finally { s.close(); }
});

test('ações do aluno entram no histórico (com limite de repetição) e aparece o último acesso', async () => {
  const { registrarDoAluno } = require('../src/services/acessoPortalLog.service');
  const s = await subir().catch(() => null);
  const srv = s || await new Promise((ok) => { const app = express(); app.use(express.json()); app.use('/api/acesso-portal', rotas); const x = app.listen(0, () => ok(x)); });
  try {
    await registrarDoAluno('a2', 'entrou no portal', { minutosEntre: 30 });
    await registrarDoAluno('a2', 'entrou no portal', { minutosEntre: 30 }); // repetido dentro de 30 min: ignorado
    await registrarDoAluno('a2', 'concluiu um treino');
    const det = await (await chamar(srv, 'recepcao', 'GET', '/a2')).json();
    assert.deepEqual(det.historico.map((h) => [h.acao, h.usuario_email]), [['concluiu um treino', null], ['entrou no portal', null]]);
    const lista = await (await chamar(srv, 'recepcao', 'GET', '?busca=Beto')).json();
    assert.ok(lista.itens[0].ultimo_acesso);
  } finally { srv.close(); }
});
