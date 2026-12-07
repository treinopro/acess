// Anamnese do aluno no portal + função de ciclo (só para endometriose). Banco local descartável.
// Rodar: node --test tests/anamnese.test.js
process.env.DATABASE_URL = 'file:./teste-anamnese.db';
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
const anamnese = require('../src/services/anamnese.service');
const portalRoutes = require('../src/routes/portal.routes');
const periodizacaoRoutes = require('../src/routes/periodizacao.routes');
const anamnesePortalRoutes = require('../src/routes/anamnesePortal.routes');

let servidor;
let base;
const admin = () => assinarToken({ id: 'u1', papel: 'admin' });
const CRED = { ana: ['11111111111', '1111'], bia: ['22222222222', '2222'], cris: ['33333333333', '3333'] };

async function chamar(metodo, url, corpo, token) {
  const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, json: await r.json() };
}
const portal = (quem, metodo, rota, corpo) => {
  const [cpf, senha] = CRED[quem];
  return chamar(metodo, `/api/portal/${rota}?cpf=${cpf}&senha=${senha}`, corpo);
};

const BASICAS = {
  doenca: { r: 'nao' }, medicacao: { r: 'nao' }, lesao: { r: 'sim', t: 'joelho direito' }, cirurgia: { r: 'nao' }, sintomas_esforco: { r: 'nao' },
};
const SEM_ENDO = { ...BASICAS, endometriose: { r: 'nao' }, objetivo: { t: 'Emagrecer' } };
const COM_ENDO = { ...BASICAS, endometriose: { r: 'sim' }, endo_dor_pior: { n: 8 }, endo_local: { t: 'pélvica, no ciclo' }, endo_medicacao: { r: 'sim', t: 'anticoncepcional' } };

before(async () => {
  for (const [id, nome, cpf, senha] of [['ana', 'Ana', ...CRED.ana], ['bia', 'Bia', ...CRED.bia], ['cris', 'Cris', ...CRED.cris]]) {
    await db.execute({ sql: 'INSERT INTO alunos (id, nome, cpf, biometria_id, portal_senha_revelada) VALUES (?, ?, ?, ?, 1)', args: [id, nome, cpf, senha] });
  }
  const app = express();
  app.use(express.json());
  app.use('/api/portal', portalRoutes);
  app.use('/api/periodizacao', periodizacaoRoutes);
  app.use('/api/anamnese-portal', anamnesePortalRoutes);
  app.use((err, req, res, next) => res.status(err.status || (err.name === 'ZodError' ? 400 : 500)).json({ erro: err.message })); // eslint-disable-line no-unused-vars
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => { servidor.close(); limparBanco(); });

test('não é pedida a quem nunca acessou e ainda não tem avaliação', async () => {
  assert.strictEqual((await portal('ana', 'GET', 'anamnese')).json.pendente, false);
});

test('é pedida depois do primeiro acesso, ou depois da primeira avaliação', async () => {
  await anamnese.marcarSolicitada('ana');
  assert.strictEqual((await portal('ana', 'GET', 'anamnese')).json.pendente, true);
  await db.execute({ sql: "INSERT INTO avaliacao_pipeline (id, aluno_id, data_avaliacao) VALUES ('p-bia', 'bia', date('now'))" });
  assert.strictEqual((await portal('bia', 'GET', 'anamnese')).json.pendente, true);
});

test('perguntas obrigatórias: sem responder tudo, recusa', async () => {
  const r = await portal('ana', 'PUT', 'anamnese', { respostas: { objetivo: { t: 'x' } } });
  assert.strictEqual(r.status, 400);
});

test('responde "não" para endometriose: salva, deixa de ser pendente e não libera o ciclo', async () => {
  const r = await portal('ana', 'PUT', 'anamnese', { respostas: SEM_ENDO });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.endometriose, false);
  assert.strictEqual((await portal('ana', 'GET', 'anamnese')).json.pendente, false);
  assert.strictEqual((await portal('ana', 'GET', 'ciclo')).json.disponivel, false);
  assert.strictEqual((await portal('ana', 'POST', 'ciclo', { dor: 5 })).status, 403);
  const prog = (await chamar('GET', '/api/periodizacao/aluno/ana', null, admin())).json;
  assert.strictEqual(prog.permite_ciclo, false);
  assert.strictEqual(prog.programa, null);
  assert.strictEqual((await chamar('POST', '/api/periodizacao/aluno/ana/modelo-ciclo', null, admin())).status, 403);
});

test('responde "sim": cria o programa de ciclo e libera o cartão só para essa aluna', async () => {
  const r = await portal('bia', 'PUT', 'anamnese', { respostas: { ...COM_ENDO, endo_cirurgia: { r: 'sim' } } });
  assert.strictEqual(r.json.endometriose, true);
  const ciclo = (await portal('bia', 'GET', 'ciclo')).json;
  assert.strictEqual(ciclo.disponivel, true);
  assert.deepStrictEqual(ciclo.fases.map((f) => f.nome), ['Menstrual', 'Folicular', 'Ovulatória', 'Lútea']);
  assert.strictEqual((await portal('ana', 'GET', 'ciclo')).json.disponivel, false); // outra aluna continua sem ver
  const prog = (await chamar('GET', '/api/periodizacao/aluno/bia', null, admin())).json;
  assert.strictEqual(prog.permite_ciclo, true);
  assert.strictEqual(prog.programa.tipo, 'ciclo');
  assert.strictEqual(prog.programa.modo, 'manual');
});

test('ciclo: aluna informa a fase e a dor; a fase do programa muda e a orientação segue a dor', async () => {
  const ciclo = (await portal('bia', 'GET', 'ciclo')).json;
  const lutea = ciclo.fases.find((f) => f.nome === 'Lútea');
  const r = await portal('bia', 'POST', 'ciclo', { fase_id: lutea.id, dor: 5 });
  assert.strictEqual(r.json.faixa, 'amarela');
  assert.match(r.json.orientacao, /30% a 50%/);
  const prog = (await chamar('GET', '/api/periodizacao/aluno/bia', null, admin())).json;
  assert.strictEqual(prog.atual.fase.nome, 'Lútea');
  // Segundo registro no mesmo dia substitui o primeiro.
  assert.strictEqual((await portal('bia', 'POST', 'ciclo', { dor: 8 })).json.faixa, 'vermelha');
  assert.strictEqual((await portal('bia', 'POST', 'ciclo', { dor: 2 })).json.faixa, 'verde');
  const hoje = (await portal('bia', 'GET', 'ciclo')).json.registro_hoje;
  assert.strictEqual(hoje.dor, 2);
  assert.strictEqual(hoje.fase_nome, 'Lútea');
  assert.strictEqual((await portal('bia', 'POST', 'ciclo', { dor: 11 })).status, 400);
});

test('mudar a resposta para "não" desliga a função de ciclo', async () => {
  await portal('bia', 'PUT', 'anamnese', { respostas: SEM_ENDO });
  assert.strictEqual((await portal('bia', 'GET', 'ciclo')).json.disponivel, false);
  assert.strictEqual((await chamar('GET', '/api/periodizacao/aluno/bia', null, admin())).json.programa, null);
});

test('professor que já montou um programa não é sobrescrito automaticamente', async () => {
  await chamar('PUT', '/api/periodizacao/aluno/cris', { nome: 'Meu bloco', modo: 'calendario', data_inicio: '2026-12-01', fases: [{ nome: 'Força', duracao_dias: 28 }] }, admin());
  await portal('cris', 'PUT', 'anamnese', { respostas: COM_ENDO });
  const prog = (await chamar('GET', '/api/periodizacao/aluno/cris', null, admin())).json;
  assert.strictEqual(prog.programa.nome, 'Meu bloco');
  assert.strictEqual(prog.permite_ciclo, true);
  // O professor pode trocar para o modelo de ciclo de propósito.
  const troca = await chamar('POST', '/api/periodizacao/aluno/cris/modelo-ciclo', null, admin());
  assert.strictEqual(troca.json.programa.tipo, 'ciclo');
});

test('painel: vê as respostas legíveis; quem não tem endometriose não tem histórico de ciclo', async () => {
  const bia = (await chamar('GET', '/api/anamnese-portal/cris', null, admin())).json;
  assert.strictEqual(bia.endometriose, true);
  assert.ok(bia.itens.some((i) => /dor de 0 a 10 no seu pior dia/i.test(i.pergunta) && i.resposta === '8/10'));
  const ana = (await chamar('GET', '/api/anamnese-portal/ana', null, admin())).json;
  assert.strictEqual(ana.endometriose, false);
  assert.ok(!ana.itens.some((i) => i.secao === 'Endometriose' && i.pergunta !== 'Você tem endometriose (diagnosticada ou em investigação)?'));
  assert.strictEqual((await chamar('GET', '/api/anamnese-portal/ana')).status, 401);
});

test('orientação pela dor: limites 3/4 e 6/7', () => {
  assert.strictEqual(anamnese.orientacaoPorDor(3).faixa, 'verde');
  assert.strictEqual(anamnese.orientacaoPorDor(4).faixa, 'amarela');
  assert.strictEqual(anamnese.orientacaoPorDor(6).faixa, 'amarela');
  assert.strictEqual(anamnese.orientacaoPorDor(7).faixa, 'vermelha');
});
