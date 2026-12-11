'use strict';

const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────────
// Migrações que o schema idempotente (CREATE ... IF NOT EXISTS) não
// consegue fazer sozinho.
//
// Ampliar a lista do CHECK(tipo IN (...)) de `avaliacoes` exige recriar
// a tabela: o SQLite não altera CHECK. O perigo está nas tabelas filhas
// (midias, analises_*, marcacoes_potsi, extracoes), todas com
// REFERENCES avaliacoes(id) ON DELETE CASCADE: um DROP TABLE com as
// chaves estrangeiras LIGADAS apagaria em cascata todas as fotos,
// vídeos e análises. Por isso, nesta ordem e sem exceção:
//   1. cópia de segurança completa do banco (VACUUM INTO) — sem ela, não migra;
//   2. PRAGMA foreign_keys=OFF, CONFERIDO (se continuar ligado, aborta);
//   3. tudo dentro de UMA transação: cria a tabela nova a partir do SQL
//      da atual (mesmas colunas, inclusive as acrescentadas depois),
//      copia, troca, recria índices e gatilhos;
//   4. confere foreign_key_check e as contagens de todas as tabelas
//      antes e depois; qualquer divergência → ROLLBACK;
//   5. devolve foreign_keys ao estado em que estava.
// É o procedimento de 12 passos da documentação do SQLite
// ("Making Other Kinds Of Table Schema Changes").
// ─────────────────────────────────────────────────────────────────

const TIPO_NOVO = 'Resistência do tronco';
const FILHAS = ['midias', 'extracoes', 'analises_posturais', 'marcacoes_potsi', 'analises_funcionais'];

async function valor(db, sql, args) {
  const r = await db.execute(args ? { sql, args } : sql);
  const linha = r.rows[0];
  if (!linha) return null;
  return linha[r.columns[0]];
}

async function contar(db, tabelas) {
  const out = {};
  for (const t of tabelas) out[t] = Number(await valor(db, `SELECT COUNT(*) FROM "${t}"`));
  return out;
}

function precisaAmpliar(sqlTabela) {
  return /CHECK\s*\(\s*tipo\s+IN/i.test(sqlTabela) && !sqlTabela.includes(`'${TIPO_NOVO}'`);
}

// db: cliente @libsql/client (ou compatível com execute). Opções:
//   backupPath  arquivo da cópia de segurança (obrigatório)
//   _falharAntesDoCommit  só para teste: força o ROLLBACK
async function ampliarTiposAvaliacao(db, opcoes = {}) {
  const sqlAtual = await valor(db,
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='avaliacoes'");
  if (!sqlAtual) return { feito: false, motivo: 'tabela avaliacoes não existe' };
  if (!precisaAmpliar(sqlAtual)) return { feito: false, motivo: 'já atualizado' };

  const sqlNova = sqlAtual
    .replace(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?["`]?avaliacoes["`]?/i, 'CREATE TABLE avaliacoes_nova')
    .replace(/'Funcional'/, `'Funcional','${TIPO_NOVO}'`);
  if (!sqlNova.startsWith('CREATE TABLE avaliacoes_nova') || !sqlNova.includes(`'${TIPO_NOVO}'`)) {
    throw new Error('Migração de tipos: não reconheci o SQL atual da tabela avaliacoes; nada foi alterado.');
  }

  // 1. cópia de segurança
  if (!opcoes.backupPath) throw new Error('Migração de tipos: informe backupPath; sem cópia de segurança não migro.');
  fs.mkdirSync(path.dirname(opcoes.backupPath), { recursive: true });
  if (fs.existsSync(opcoes.backupPath)) throw new Error('Migração de tipos: o arquivo de backup já existe: ' + opcoes.backupPath);
  await db.execute({ sql: 'VACUUM INTO ?', args: [opcoes.backupPath] });
  if (!fs.existsSync(opcoes.backupPath) || fs.statSync(opcoes.backupPath).size === 0) {
    throw new Error('Migração de tipos: a cópia de segurança não foi criada; nada foi alterado.');
  }

  const existentes = new Set((await db.execute(
    "SELECT name FROM sqlite_master WHERE type='table'")).rows.map((r) => r.name));
  const tabelas = ['avaliacoes'].concat(FILHAS.filter((t) => existentes.has(t)));
  const extras = (await db.execute(
    "SELECT sql FROM sqlite_master WHERE tbl_name='avaliacoes' AND type IN ('index','trigger') AND sql IS NOT NULL"
  )).rows.map((r) => r.sql);

  // 2. chaves estrangeiras desligadas, conferido
  const fkAntes = Number(await valor(db, 'PRAGMA foreign_keys'));
  await db.execute('PRAGMA foreign_keys=OFF');
  if (Number(await valor(db, 'PRAGMA foreign_keys')) !== 0) {
    throw new Error('Migração de tipos: não consegui desligar as chaves estrangeiras; nada foi alterado.');
  }

  const antes = await contar(db, tabelas);
  try {
    // 3. troca dentro de uma transação
    await db.execute('BEGIN IMMEDIATE');
    try {
      await db.execute(sqlNova);
      await db.execute('INSERT INTO avaliacoes_nova SELECT * FROM avaliacoes');
      await db.execute('DROP TABLE avaliacoes');
      await db.execute('ALTER TABLE avaliacoes_nova RENAME TO avaliacoes');
      for (const sql of extras) await db.execute(sql);

      // 4. conferências
      const orfas = (await db.execute('PRAGMA foreign_key_check')).rows;
      if (orfas.length) throw new Error(`foreign_key_check encontrou ${orfas.length} referência(s) quebrada(s)`);
      const depois = await contar(db, tabelas);
      const divergentes = tabelas.filter((t) => antes[t] !== depois[t]);
      if (divergentes.length) throw new Error('contagens divergentes em ' + divergentes.join(', '));
      if (!(await valor(db, "SELECT sql FROM sqlite_master WHERE type='table' AND name='avaliacoes'")).includes(`'${TIPO_NOVO}'`)) {
        throw new Error('a tabela nova não ficou com o tipo novo');
      }
      if (opcoes._falharAntesDoCommit) throw new Error('falha simulada');

      await db.execute('COMMIT');
      return { feito: true, antes, depois, backup: opcoes.backupPath };
    } catch (e) {
      try { await db.execute('ROLLBACK'); } catch (_) { /* já desfeita */ }
      throw new Error('Migração de tipos desfeita (ROLLBACK): ' + e.message +
        '. O banco ficou como estava; cópia de segurança em ' + opcoes.backupPath);
    }
  } finally {
    // 5. volta ao estado anterior
    await db.execute(`PRAGMA foreign_keys=${fkAntes ? 'ON' : 'OFF'}`);
  }
}

module.exports = { ampliarTiposAvaliacao, precisaAmpliar, TIPO_NOVO, FILHAS };
