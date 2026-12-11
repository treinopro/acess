'use strict';

// ─────────────────────────────────────────────────────────────────
// Ponte entre um cliente libSQL cru e o formato { dbGet, dbAll, dbRun }
// que todo o resto do AvaliaPro espera.
//
// O AvaliaPro (src/db/client.js) já exporta nesse formato. O
// academia-gestao, em `src/db/client.js` de lá, exporta o cliente
// libSQL cru — `db.execute({ sql, args })` — porque suas próprias
// rotas chamam `.execute` diretamente. Esta ponte deixa os dois
// integráveis sem reescrever nenhum dos dois projetos: o AvaliaPro
// continua falando dbGet/dbAll/dbRun, e quem monta o módulo dentro do
// academia-gestao só embrulha o `db` dele com esta função.
// ─────────────────────────────────────────────────────────────────

function envolverClienteLibsql(clienteCru) {
  return {
    async dbGet(sql, ...args) {
      const r = await clienteCru.execute({ sql, args });
      return r.rows[0];
    },
    async dbAll(sql, ...args) {
      const r = await clienteCru.execute({ sql, args });
      return r.rows;
    },
    async dbRun(sql, ...args) {
      return clienteCru.execute({ sql, args });
    },
  };
}

module.exports = { envolverClienteLibsql };
