'use strict';

require('dotenv').config();

const path = require('path');
const { db, DB_PATH, DATA_DIR, usandoRemoto } = require('./client');
const { ampliarTiposAvaliacao, precisaAmpliar } = require('./migracoes');
const { comandosDoSchema } = require('./aplicar-schema');

// O schema é idempotente (tudo com IF NOT EXISTS), então migrar é só
// reexecutá-lo. Statements são separados por ';' no fim da linha —
// o schema não usa triggers nem BEGIN/END, onde isso quebraria.
async function migrar() {
  const statements = comandosDoSchema();

  for (const stmt of statements) {
    await db.execute(stmt);
  }
  await migrarTipos();
  return statements.length;
}

// Banco criado antes do tipo "Resistência do tronco": recria a tabela
// avaliacoes com o CHECK novo (ver migracoes.js). Só no banco local,
// onde dá para fazer a cópia de segurança antes. Falha aqui não derruba
// o app: ele continua funcionando, só sem o tipo novo.
async function migrarTipos() {
  const r = await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='avaliacoes'");
  const sql = r.rows[0] && r.rows[0].sql;
  if (!sql || !precisaAmpliar(sql)) return;
  if (usandoRemoto) {
    console.warn('[avaliapro] banco remoto sem o tipo "Resistência do tronco": a migração ' +
      'automática só roda em banco local (precisa de cópia de segurança). Faça backup e ' +
      'migre à parte antes de usar esse tipo.');
    return;
  }
  const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(DATA_DIR, 'backups', `avaliapro-antes-resistencia-${carimbo}.db`);
  try {
    const res = await ampliarTiposAvaliacao(db, { backupPath });
    if (res.feito) {
      console.log(`[avaliapro] tipo "Resistência do tronco" habilitado; ${res.depois.avaliacoes} ` +
        `avaliações preservadas. Cópia de segurança: ${res.backup}`);
    }
  } catch (e) {
    console.error('[avaliapro] ' + e.message);
  }
}

if (require.main === module) {
  migrar()
    .then((n) => {
      console.log(`[avaliapro] schema aplicado (${n} comandos).`);
      console.log(`[avaliapro] banco: ${usandoRemoto ? process.env.DATABASE_URL : DB_PATH}`);
      process.exit(0);
    })
    .catch((e) => {
      console.error('[avaliapro] falha ao aplicar o schema:', e.message);
      process.exit(1);
    });
}

module.exports = { migrar };
