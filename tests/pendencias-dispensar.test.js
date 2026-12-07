// Pendências: dispensar uma avaliação (aluno que saiu da academia) — some da lista e não volta.
// Banco local descartável, sem rede. Rodar: node --test tests/pendencias-dispensar.test.js
process.env.DATABASE_URL = 'file:./teste-pendencias-dispensar.db';
delete process.env.DATABASE_AUTH_TOKEN;
process.env.JWT_SECRET = 'segredo-de-teste';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const arquivoBanco = path.resolve(process.env.DATABASE_URL.replace('file:', ''));
function limparBanco() {
  for (const f of [arquivoBanco, `${arquivoBanco}-journal`, `${arquivoBanco}-wal`, `${arquivoBanco}-shm`]) { try { fs.unlinkSync(f); } catch (e) { /* ok */ } }
}
limparBanco();
require('child_process').execFileSync(process.execPath, [path.join(__dirname, '..', 'src', 'db', 'migrate.js')], {
  env: { ...process.env, DATABASE_AUTH_TOKEN: '' },
  stdio: 'pipe',
});

const express = require('express');
const db = require('../src/db/client');
const { assinarToken } = require('../src/utils/jwt');
const pendenciasRoutes = require('../src/routes/pendencias.routes');

let servidor;
let base;
const token = () => assinarToken({ id: 'u1', papel: 'admin' });
async function chamar(metodo, url) {
  const r = await fetch(base + url, { method: metodo, headers: { Authorization: `Bearer ${token()}` } });
  return { status: r.status, json: await r.json() };
}
const diasAtras = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const listar = async () => (await chamar('GET', '/api/pendencias')).json.pendencias;

before(async () => {
  for (const [id, nome] of [['a1', 'Aluna Saiu'], ['a2', 'Aluna Fica']]) {
    await db.execute({ sql: 'INSERT INTO alunos (id, nome, cpf) VALUES (?, ?, ?)', args: [id, nome, id] });
  }
  // a1: avaliação vencida há bastante tempo; a2 também.
  await db.execute({ sql: 'INSERT INTO avaliacao_pipeline (id, aluno_id, data_avaliacao) VALUES (?, ?, ?)', args: ['p1', 'a1', diasAtras(120)] });
  await db.execute({ sql: 'INSERT INTO avaliacao_pipeline (id, aluno_id, data_avaliacao) VALUES (?, ?, ?)', args: ['p2', 'a2', diasAtras(120)] });
  const app = express();
  app.use(express.json());
  app.use('/api/pendencias', pendenciasRoutes);
  app.use((err, req, res, next) => res.status(500).json({ erro: err.message })); // eslint-disable-line no-unused-vars
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => { servidor.close(); limparBanco(); });

test('as duas avaliações vencidas aparecem', async () => {
  const lista = await listar();
  assert.deepStrictEqual(lista.map((p) => p.id).sort(), ['p1', 'p2']);
});

test('dispensar tira só aquela avaliação da lista', async () => {
  const r = await chamar('PATCH', '/api/pendencias/avaliacao/p1/dispensar');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual((await listar()).map((p) => p.id), ['p2']);
});

test('dispensar de novo é inofensivo; id inexistente dá 404', async () => {
  assert.strictEqual((await chamar('PATCH', '/api/pendencias/avaliacao/p1/dispensar')).status, 200);
  assert.strictEqual((await chamar('PATCH', '/api/pendencias/avaliacao/nao-existe/dispensar')).status, 404);
});

test('uma avaliação NOVA do aluno dispensado volta a gerar aviso quando vencer', async () => {
  await db.execute({ sql: 'INSERT INTO avaliacao_pipeline (id, aluno_id, data_avaliacao) VALUES (?, ?, ?)', args: ['p3', 'a1', diasAtras(100)] });
  assert.deepStrictEqual((await listar()).map((p) => p.id).sort(), ['p2', 'p3']);
});

test('se a mais recente foi dispensada, não cai para uma avaliação antiga do mesmo aluno', async () => {
  await chamar('PATCH', '/api/pendencias/avaliacao/p3/dispensar');
  assert.deepStrictEqual((await listar()).map((p) => p.id), ['p2']);
});

test('dispensar ajuste de carga tira o aviso do treino; treino inexistente dá 404', async () => {
  await db.execute({ sql: 'INSERT INTO treinos (id, aluno_id, nome) VALUES (?, ?, ?)', args: ['t1', 'a2', 'Treino A'] });
  await db.execute({ sql: 'INSERT INTO treino_exercicios (id, treino_id, exercicio, precisa_ajuste_carga) VALUES (?, ?, ?, 1)', args: ['e1', 't1', 'Supino'] });
  assert.ok((await listar()).some((p) => p.tipo === 'ajuste_carga' && p.id === 't1'));
  assert.strictEqual((await chamar('PATCH', '/api/pendencias/ajuste-carga/t1/dispensar')).status, 200);
  assert.ok(!(await listar()).some((p) => p.tipo === 'ajuste_carga'));
  assert.strictEqual((await chamar('PATCH', '/api/pendencias/ajuste-carga/nao-existe/dispensar')).status, 404);
});
