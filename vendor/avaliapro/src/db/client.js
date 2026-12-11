'use strict';

const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

// Raiz do projeto (src/db/client.js -> ../..).
const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = path.join(ROOT, 'data');

// Por padrão o banco é um arquivo no próprio notebook. DATABASE_URL só
// é usado se alguém quiser apontar para um libSQL remoto mais adiante —
// é o gancho do item 3 ("possibilidade de mudar isso futuramente"),
// deixado pronto mas desligado.
const usandoRemoto = !!process.env.DATABASE_URL;
const DB_PATH = path.join(DATA_DIR, 'avaliapro.db');

if (!usandoRemoto) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = createClient({
  url: process.env.DATABASE_URL || `file:${DB_PATH}`,
  authToken: process.env.DATABASE_AUTH_TOKEN || undefined,
});

// Helpers no mesmo formato usado pelo TreinoPro e pelo academia-gestao,
// para que o código portado de lá não precise ser reescrito.
async function dbGet(sql, ...args) {
  const r = await db.execute({ sql, args });
  return r.rows[0];
}
async function dbAll(sql, ...args) {
  const r = await db.execute({ sql, args });
  return r.rows;
}
async function dbRun(sql, ...args) {
  return db.execute({ sql, args });
}

module.exports = { db, dbGet, dbAll, dbRun, DB_PATH, DATA_DIR, usandoRemoto };
