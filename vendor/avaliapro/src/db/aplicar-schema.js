'use strict';

const fs = require('fs');
const path = require('path');

// Lê o schema.sql e devolve os comandos, um a um. O schema é idempotente
// (tudo com IF NOT EXISTS) e não usa triggers nem BEGIN/END, então separar
// por ';' no fim da linha é seguro.
function comandosDoSchema() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  return sql
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter((s) => s && !s.split('\n').every((l) => l.trim().startsWith('--')));
}

// Aplica o schema num cliente libSQL CRU (`db.execute({sql,args})`), como o
// do academia-gestao. Só cria o que falta — nunca altera nem apaga dados.
// Usado no boot da versão online, para as tabelas novas (ex.: midias_dados)
// existirem sem um passo manual a cada atualização.
async function aplicarSchema(clienteCru) {
  const comandos = comandosDoSchema();
  for (const sql of comandos) await clienteCru.execute({ sql, args: [] });
  return comandos.length;
}

module.exports = { comandosDoSchema, aplicarSchema };
