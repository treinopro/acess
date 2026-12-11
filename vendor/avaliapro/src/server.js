'use strict';

require('dotenv').config();

const express = require('express');
const { criarModulo } = require('./module');
const db = require('./db/client');
const { migrar } = require('./db/migrate');

// Servidor avulso: roda o AvaliaPro sozinho no notebook.
//
// É deliberadamente fino. Toda a lógica está em `criarModulo`, que é o
// mesmo ponto de entrada que o academia-gestao usa para montar o app
// dentro dele — se este arquivo tivesse regra de negócio, os dois
// caminhos começariam a divergir.

const PORT = Number(process.env.PORT) || 3010;

async function iniciar() {
  // Aplicar o schema no boot: o app é para uso local, e exigir um
  // `npm run migrate` manual antes do primeiro uso só geraria uma
  // tela de erro sem explicação. O schema é idempotente.
  await migrar();

  const app = express();

  // O app é local; o CORS existe só para o caso de a tela ser aberta
  // por outro host da rede doméstica (celular no mesmo wi-fi olhando
  // o notebook, por exemplo).
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const avaliapro = criarModulo({
    db: { dbGet: db.dbGet, dbAll: db.dbAll, dbRun: db.dbRun },
    modo: process.env.MODO_ALUNOS || 'standalone',
  });

  app.use('/', avaliapro.router);

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ erro: 'Rota não encontrada.' });
    }
    res.status(404).send('Página não encontrada.');
  });

  app.listen(PORT, () => {
    const midiaSrv = avaliapro.servicos.midia;
    const uso = midiaSrv.armazenamento === 'banco' ? '(dentro do banco)' : midiaSrv.MEDIA_DIR;
    console.log('');
    console.log('  AvaliaPro rodando');
    console.log(`  → http://localhost:${PORT}`);
    console.log('');
    console.log(`  banco:  ${db.usandoRemoto ? process.env.DATABASE_URL : db.DB_PATH}`);
    console.log(`  mídia:  ${uso}`);
    console.log(`  modo:   ${avaliapro.modo}`);
    console.log(`  leitura por foto: ${avaliapro.servicos.extracao.disponivel()
      ? 'ativa (' + avaliapro.servicos.extracao.modelo() + ')'
      : 'desligada — defina GEMINI_API_KEY no .env'}`);
    console.log('');
  });
}

iniciar().catch((e) => {
  console.error('[avaliapro] falha ao iniciar:', e);
  process.exit(1);
});
