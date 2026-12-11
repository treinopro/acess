// Periodização + testes físicos: banco local DESCARTÁVEL, nunca produção.
// Rodar: node --test tests/periodizacao.test.js
process.env.DATABASE_URL = 'file:./teste-periodizacao.db';
delete process.env.DATABASE_AUTH_TOKEN;
process.env.JWT_SECRET = 'teste-descartavel';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ARQ = path.join(process.cwd(), 'teste-periodizacao.db');
let db, servidor, base, token, alunoId;

async function chamar(metodo, rota, corpo) {
  const r = await fetch(base + rota, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, dados: await r.json().catch(() => null) };
}

before(async () => {
  fs.rmSync(ARQ, { force: true });
  execFileSync(process.execPath, ['src/db/migrate.js'], { env: process.env, stdio: 'ignore' });
  db = require('../src/db/client');
  const { v4: uuid } = require('uuid');
  alunoId = uuid();
  await db.execute({ sql: 'INSERT INTO alunos (id, nome, cpf) VALUES (?, ?, ?)', args: [alunoId, 'Aluno Fictício', '52998224725'] });
  const { assinarToken } = require('../src/utils/jwt');
  token = assinarToken({ id: 'u1', papel: 'admin' });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/periodizacao', require('../src/routes/periodizacao.routes'));
  app.use((err, _req, res, _next) => res.status(err.name === 'ZodError' ? 400 : 500).json({ erro: err.message }));
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => { servidor && servidor.close(); fs.rmSync(ARQ, { force: true }); });

test('periodização: cria, lista com fases, edita e exclui', async () => {
  const c = await chamar('POST', '/api/periodizacao', { aluno_id: alunoId, nome: 'Macro', data_inicio: '2026-12-14', fases: [{ nome: 'A', semanas: 4 }, { nome: 'B', semanas: 2 }] });
  assert.equal(c.status, 201);
  const l = await chamar('GET', `/api/periodizacao?aluno_id=${alunoId}`);
  assert.equal(l.dados[0].fases.length, 2);
  const u = await chamar('PUT', `/api/periodizacao/${c.dados.id}`, { nome: 'Macro 2', data_inicio: '2026-12-14', fases: [{ nome: 'C', semanas: 1 }] });
  assert.equal(u.dados.fases.length, 1);
  await chamar('DELETE', `/api/periodizacao/${c.dados.id}`);
  const f = await db.execute('SELECT COUNT(*) AS n FROM periodizacao_fases');
  assert.equal(Number(f.rows[0].n), 0, 'fases removidas em cascata');
});

test('testes físicos: valida tipo e aluno, grava e exclui', async () => {
  assert.equal((await chamar('POST', '/api/periodizacao/testes', { aluno_id: alunoId, data: '2026-12-11', tipo: 'xx', segundos: 10 })).status, 400);
  assert.equal((await chamar('POST', '/api/periodizacao/testes', { aluno_id: 'nao-existe', data: '2026-12-11', tipo: 'prancha', segundos: 10 })).status, 404);
  const ok = await chamar('POST', '/api/periodizacao/testes', { aluno_id: alunoId, data: '2026-12-11', tipo: 'sorensen', segundos: 80 });
  assert.equal(ok.status, 201);
  assert.equal((await chamar('GET', `/api/periodizacao/testes?aluno_id=${alunoId}`)).dados.length, 1);
  await chamar('DELETE', `/api/periodizacao/testes/${ok.dados.id}`);
  assert.equal((await chamar('GET', `/api/periodizacao/testes?aluno_id=${alunoId}`)).dados.length, 0);
});
