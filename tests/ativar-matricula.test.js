const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = 'file:' + path.join(os.tmpdir(), `ativar-matricula-${process.pid}.db`);
process.env.JWT_SECRET = 'teste';
const db = require('../src/db/client');
const { ativarMatriculaDaCobranca } = require('../src/services/pagamentoContas.service');

test('conta quitada ativa a matrícula pendente (e só a pendente)', async () => {
  await db.execute('CREATE TABLE alunos (id TEXT PRIMARY KEY, status TEXT)');
  await db.execute('CREATE TABLE matriculas (id TEXT PRIMARY KEY, aluno_id TEXT, status TEXT)');
  await db.execute("INSERT INTO alunos VALUES ('a','ativo')");
  await db.execute("INSERT INTO matriculas VALUES ('m1','a','pendente'),('m2','a','cancelada')");
  assert.equal(await ativarMatriculaDaCobranca({ id: 'c1', aluno_id: 'a', matricula_id: 'm1' }), true);
  assert.equal(await ativarMatriculaDaCobranca({ id: 'c1', aluno_id: 'a', matricula_id: 'm1' }), false); // já ativa
  assert.equal(await ativarMatriculaDaCobranca({ id: 'c2', aluno_id: 'a', matricula_id: 'm2' }), false); // cancelada não volta
  assert.equal(await ativarMatriculaDaCobranca({ id: 'c3', aluno_id: 'a', matricula_id: null }), false);
  const st = (await db.execute('SELECT id, status FROM matriculas ORDER BY id')).rows.map((r) => r.status);
  assert.deepEqual(st, ['ativa', 'cancelada']);
});
