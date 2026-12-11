// Periodização do treino: fase atual, prescrição por fase e progressão de carga.
// Banco local descartável, sem rede. Rodar: node --test tests/periodizacao.test.js
process.env.DATABASE_URL = 'file:./teste-periodizacao.db';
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
const svc = require('../src/services/periodizacao.service');
const periodizacaoRoutes = require('../src/routes/periodizacao.routes');
const treinosRoutes = require('../src/routes/treinos.routes');

// ---------- funções puras ----------
const FASES = [
  { id: 'f1', nome: 'Adaptação', duracao_dias: 14 },
  { id: 'f2', nome: 'Força', duracao_dias: 28 },
  { id: 'f3', nome: 'Deload', duracao_dias: 7 },
];

test('calendário: acha a fase pelo tempo desde o início', () => {
  const p = { modo: 'calendario', data_inicio: '2026-01-01', repetir: 0 };
  assert.strictEqual(svc.descobrirFaseAtual(p, FASES, '2026-01-01').fase.id, 'f1');
  assert.strictEqual(svc.descobrirFaseAtual(p, FASES, '2026-01-14').fase.id, 'f1');
  const f2 = svc.descobrirFaseAtual(p, FASES, '2026-01-15');
  assert.strictEqual(f2.fase.id, 'f2');
  assert.strictEqual(f2.dias_na_fase, 0);
  assert.strictEqual(svc.descobrirFaseAtual(p, FASES, '2026-02-12').fase.id, 'f3'); // dia 42 = início do deload
});

test('calendário: antes do início aguarda; depois do fim fica na última (encerrado) ou repete', () => {
  const p = { modo: 'calendario', data_inicio: '2026-01-01', repetir: 0 };
  assert.strictEqual(svc.descobrirFaseAtual(p, FASES, '2025-12-20').aguardando_inicio, true);
  const fim = svc.descobrirFaseAtual(p, FASES, '2026-06-01');
  assert.strictEqual(fim.fase.id, 'f3');
  assert.strictEqual(fim.encerrado, true);
  const rep = svc.descobrirFaseAtual({ ...p, repetir: 1 }, FASES, '2026-02-19'); // dia 49 = volta ao dia 0
  assert.strictEqual(rep.fase.id, 'f1');
  assert.strictEqual(rep.encerrado, false);
});

test('manual: usa a primeira fase até marcar; fase forçada vale em qualquer modo', () => {
  const manual = { modo: 'manual', data_inicio: '2026-01-01', repetir: 0 };
  assert.strictEqual(svc.descobrirFaseAtual(manual, FASES, '2026-03-01').fase.id, 'f1');
  assert.strictEqual(svc.descobrirFaseAtual({ ...manual, fase_manual_id: 'f3', fase_manual_desde: '2026-02-20' }, FASES, '2026-03-01').fase.id, 'f3');
  const cal = { modo: 'calendario', data_inicio: '2026-01-01', fase_manual_id: 'f2', fase_manual_desde: '2026-01-02' };
  const forcada = svc.descobrirFaseAtual(cal, FASES, '2026-01-10');
  assert.strictEqual(forcada.fase.id, 'f2');
  assert.strictEqual(forcada.dias_na_fase, 8);
});

test('progressão: kg a cada N semanas, limite, percentual e carga que não é número', () => {
  const regra = { incremento: 2, unidade: 'kg', cada_semanas: 2, limite: null };
  assert.strictEqual(svc.aplicarProgressao('20kg', regra, 13).carga, '20kg'); // ainda não completou 2 semanas
  assert.strictEqual(svc.aplicarProgressao('20kg', regra, 14).carga, '22kg');
  assert.strictEqual(svc.aplicarProgressao('20 kg', regra, 28).carga, '24 kg');
  assert.strictEqual(svc.aplicarProgressao('12,5kg', { ...regra, incremento: 1.25, cada_semanas: 1 }, 14).carga, '15kg');
  assert.strictEqual(svc.aplicarProgressao('20kg', { ...regra, limite: 23 }, 70).carga, '23kg');
  assert.strictEqual(svc.aplicarProgressao('100kg', { incremento: 5, unidade: '%', cada_semanas: 1, limite: null }, 14).carga, '110,25kg');
  assert.strictEqual(svc.aplicarProgressao('peso corporal', regra, 70).carga, 'peso corporal');
  assert.strictEqual(svc.aplicarProgressao('20kg', { ...regra, incremento: -2 }, 14).carga, '18kg'); // deload progressivo
});

test('prescrição efetiva: a fase sobrescreve só o que preencheu', () => {
  const ex = { series: '4x12', carga: '20kg', intervalo: '60s', observacao: 'base' };
  const ef = svc.prescricaoEfetiva(ex, { series: '3x8', carga: null, intervalo: '', observacao: 'leve' }, null, 0);
  assert.deepStrictEqual([ef.series, ef.carga, ef.intervalo, ef.observacao], ['3x8', '20kg', '60s', 'leve']);
});

// ---------- API ----------
let servidor;
let base;
const token = () => assinarToken({ id: 'u1', papel: 'admin' });
async function chamar(metodo, url, corpo) {
  const r = await fetch(base + url, { method: metodo, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, json: await r.json() };
}

before(async () => {
  await db.execute({ sql: "INSERT INTO alunos (id, nome, cpf) VALUES ('al1', 'Aluna Teste', '111')" });
  await db.execute({ sql: "INSERT INTO treinos (id, aluno_id, nome) VALUES ('t1', 'al1', 'Treino A')" });
  await db.execute({ sql: "INSERT INTO treino_exercicios (id, treino_id, exercicio, series, carga, intervalo) VALUES ('e1', 't1', 'Supino', '4x10', '20kg', '60s')" });
  const app = express();
  app.use(express.json());
  app.use('/api/periodizacao', periodizacaoRoutes);
  app.use('/api/treinos', treinosRoutes);
  app.use((err, req, res, next) => res.status(err.name === 'ZodError' ? 400 : 500).json({ erro: err.message })); // eslint-disable-line no-unused-vars
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => { servidor.close(); limparBanco(); });

test('API: sem programa, o treino segue igual', async () => {
  assert.strictEqual((await chamar('GET', '/api/periodizacao/aluno/al1')).json.programa, null);
  const t = (await chamar('GET', '/api/treinos?aluno_id=al1')).json;
  assert.strictEqual(t[0].exercicios[0].hoje, undefined);
});

test('API: cria programa, prescreve por fase, progressão e vê a prescrição de hoje', async () => {
  const inicio = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10); // 20 dias atrás
  const r = await chamar('PUT', '/api/periodizacao/aluno/al1', {
    nome: 'Endometriose', modo: 'calendario', data_inicio: inicio, repetir: false,
    fases: [{ nome: 'Folicular', duracao_dias: 14, rpe_alvo: '7-8' }, { nome: 'Lútea', duracao_dias: 14, rpe_alvo: '5-6', observacao: 'Evite falha' }],
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.json.atual.fase.nome, 'Lútea'); // dia 20 → segunda fase
  const [fol, lut] = r.json.fases;

  const put = await chamar('PUT', '/api/periodizacao/exercicio/e1', {
    fases: [{ fase_id: fol.id, series: '4x8', carga: '30kg' }, { fase_id: lut.id, series: '3x12', observacao: 'leve' }],
    progressao: { incremento: 2, unidade: 'kg', cada_semanas: 1, limite: null },
  });
  assert.strictEqual(put.status, 200);

  // Hoje: Lútea há 6 dias → 0 passos de progressão; carga base (20kg), séries da fase.
  const t = (await chamar('GET', '/api/treinos?aluno_id=al1')).json;
  assert.deepStrictEqual([t[0].exercicios[0].hoje.series, t[0].exercicios[0].hoje.carga, t[0].exercicios[0].hoje.observacao], ['3x12', '20kg', 'leve']);

  // Forçar a Folicular: carga da fase (30kg) + progressão de 0 dias → 30kg; a ficha base não muda.
  assert.strictEqual((await chamar('POST', '/api/periodizacao/aluno/al1/fase-atual', { fase_id: fol.id })).json.atual.fase.nome, 'Folicular');
  const t2 = (await chamar('GET', '/api/treinos?aluno_id=al1')).json;
  assert.strictEqual(t2[0].exercicios[0].hoje.carga, '30kg');
  assert.strictEqual(t2[0].exercicios[0].carga, '20kg');

  // Volta ao calendário.
  assert.strictEqual((await chamar('DELETE', '/api/periodizacao/aluno/al1/fase-atual')).json.atual.fase.nome, 'Lútea');

  const lido = (await chamar('GET', '/api/periodizacao/exercicio/e1')).json;
  assert.strictEqual(lido.fases.length, 2);
  assert.strictEqual(lido.progressao.cada_semanas, 1);
});

test('API: remover uma fase apaga a prescrição dela; encerrar volta ao treino base', async () => {
  const prog = (await chamar('GET', '/api/periodizacao/aluno/al1')).json;
  const [fol] = prog.fases;
  const r = await chamar('PUT', '/api/periodizacao/aluno/al1', { nome: 'Endometriose', modo: 'manual', data_inicio: prog.programa.data_inicio, repetir: false, fases: [{ id: fol.id, nome: 'Folicular', duracao_dias: 14 }] });
  assert.strictEqual(r.json.fases.length, 1);
  assert.strictEqual((await chamar('GET', '/api/periodizacao/exercicio/e1')).json.fases.length, 1);
  assert.strictEqual((await chamar('DELETE', '/api/periodizacao/aluno/al1')).status, 200);
  const t = (await chamar('GET', '/api/treinos?aluno_id=al1')).json;
  assert.strictEqual(t[0].exercicios[0].hoje, undefined);
});

test('API: dados inválidos são recusados', async () => {
  assert.strictEqual((await chamar('PUT', '/api/periodizacao/aluno/al1', { nome: 'X', modo: 'calendario', data_inicio: 'ontem', fases: [] })).status, 400);
  assert.strictEqual((await chamar('PUT', '/api/periodizacao/aluno/nao-existe', { nome: 'X', modo: 'manual', data_inicio: '2026-01-01', fases: [{ nome: 'A' }] })).status, 404);
});

// ---------- ajuste automático por fase (percentuais) ----------
test('ajuste por fase: séries, carga e intervalo seguem o percentual e ignoram o que não é número', () => {
  assert.strictEqual(svc.ajustarSeries('3x10', 60), '2x10');
  assert.strictEqual(svc.ajustarSeries('3x10', 75), '2x10');
  assert.strictEqual(svc.ajustarSeries('1x12', 60), '1x12'); // nunca abaixo de 1 série
  assert.strictEqual(svc.ajustarSeries('3x10', 100), '3x10');
  assert.strictEqual(svc.ajustarSeries('3x10', null), '3x10');
  assert.strictEqual(svc.ajustarCarga('20', 70), '14');
  assert.strictEqual(svc.ajustarCarga('12,5 kg', 70), '9 kg'); // 8,75 → 9 (arredonda a 0,5)
  assert.strictEqual(svc.ajustarCarga('20kg', 95), '19kg');
  assert.strictEqual(svc.ajustarCarga('peso corporal', 70), 'peso corporal');
  assert.strictEqual(svc.ajustarCarga('20-25kg', 70), '20-25kg'); // faixa fica como está
  assert.strictEqual(svc.ajustarIntervalo('60s', 120), '70s');
  assert.strictEqual(svc.ajustarIntervalo('1:30', 120), '1:30');
  assert.strictEqual(svc.ajustarIntervalo('1min', 120), '1,2min');
  assert.strictEqual(svc.descreverAjuste({ pct_series: 60, pct_carga: 70, pct_intervalo: 120 }), 'séries 60%, carga 70%, intervalo +20%');
  assert.strictEqual(svc.descreverAjuste({ pct_series: 100, pct_carga: 100, pct_intervalo: 100 }), '');
});

test('ajuste por fase: o que o professor preencheu na fase vale no lugar do percentual; progressão vem depois', () => {
  const ex = { series: '3x10', carga: '20', intervalo: '60s', observacao: null };
  const fase = { pct_series: 60, pct_carga: 70, pct_intervalo: 120 };
  const so = svc.prescricaoEfetiva(ex, null, null, 0, fase);
  assert.deepStrictEqual([so.series, so.carga, so.intervalo], ['2x10', '14', '70s']);
  const manual = svc.prescricaoEfetiva(ex, { series: '4x8' }, null, 0, fase);
  assert.deepStrictEqual([manual.series, manual.carga], ['4x8', '14']); // série à mão; carga segue o percentual
  const prog = svc.prescricaoEfetiva(ex, null, { incremento: 2, unidade: 'kg', cada_semanas: 1, limite: null }, 14, fase);
  assert.strictEqual(prog.carga, '18'); // 14 + 2 kg × 2 semanas
});

test('API: programa de ciclo sai com o ajuste padrão por fase e o treino de hoje vem ajustado', async () => {
  const anamnese = require('../src/services/anamnese.service');
  const alunoId = 'aluno-ciclo-ajuste';
  await db.execute({ sql: "INSERT INTO alunos (id, nome, cpf) VALUES (?, 'Aluna Ciclo', '99999999999')", args: [alunoId] });
  await anamnese.garantirTabelas();
  await db.execute({ sql: "INSERT INTO anamnese_aluno (aluno_id, solicitada_em, respondida_em, respostas, endometriose) VALUES (?, datetime('now'), datetime('now'), '{}', 1)", args: [alunoId] });
  await anamnese.criarProgramaCiclo(alunoId, { substituir: true });
  const { programa, fases } = await svc.obterProgramaAtivo(alunoId);
  assert.strictEqual(programa.tipo, 'ciclo');
  const por = Object.fromEntries(fases.map((f) => [f.nome, [f.pct_series, f.pct_carga, f.pct_intervalo]]));
  assert.deepStrictEqual(por.Menstrual, [60, 70, 120]);
  assert.deepStrictEqual(por['Lútea'], [75, 85, 100]);
  assert.deepStrictEqual(por.Folicular, [100, 100, 100]);
  await db.execute({ sql: 'UPDATE periodizacoes SET fase_manual_id = ?, fase_manual_desde = ? WHERE id = ?', args: [fases.find((f) => f.nome === 'Menstrual').id, svc.hojeBrasilia(), programa.id] });
  const ctx = await svc.contextoDoAluno(alunoId);
  assert.strictEqual(ctx.resumo.fase.ajuste, 'séries 60%, carga 70%, intervalo +20%');
  const ef = ctx.aplicar({ id: 'x', series: '3x10', carga: '20', intervalo: '60s', observacao: null });
  assert.deepStrictEqual([ef.series, ef.carga, ef.intervalo], ['2x10', '14', '70s']);
});
