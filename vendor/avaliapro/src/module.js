'use strict';

const path = require('path');
const express = require('express');

const { TIPOS, TIPOS_LISTA, camposDe, PROTOCOLOS_ADIPOMETRIA, POSTURAL_VIEWS, TODAS_AS_DOBRAS } = require('./core/fields');
const { PROTOCOLOS } = require('./core/protocol-versions');
const { FUNCTIONAL_TESTS } = require('./core/functional');

const criarMidia = require('./services/midia.service').criarServico;
const criarAvaliacoes = require('./services/avaliacoes.service').criarServico;
const criarComparacao = require('./services/comparacao.service').criarServico;
const criarExtracao = require('./services/extracao.service').criarServico;
const criarAnalises = require('./services/analises.service').criarServico;

const rotasAvaliandos = require('./routes/avaliandos.routes');
const rotasAvaliacoes = require('./routes/avaliacoes.routes');
const rotasExtracao = require('./routes/extracao.routes');
const rotasAnalises = require('./routes/analises.routes');

// ─────────────────────────────────────────────────────────────────
// Ponto único de montagem do AvaliaPro.
//
// É esta função que atende o item 4 do pedido ("possibilidade de
// incluir ele no app de gestão de academia já existente"). O
// academia-gestao monta o AvaliaPro com três linhas:
//
//   const { criarModulo } = require('../avaliapro/src/module');
//   const avaliapro = criarModulo({ db: meusHelpers, modo: 'academia',
//                                   academia: meusHelpers });
//   app.use('/avaliacoes', avaliapro.router);
//
// Nada aqui importa `db/client.js` diretamente: os helpers de banco
// chegam por parâmetro. É isso que permite ao módulo rodar tanto com
// banco próprio (modo avulso) quanto dentro do banco do
// academia-gestao, sem nenhuma bifurcação espalhada pelo código.
// ─────────────────────────────────────────────────────────────────

// Versão serializável da definição de campos, para o front montar o
// formulário sem duplicar a definição. As funções de `TIPOS` não
// atravessam JSON — por isso a resolução acontece aqui.
function descreverTipos() {
  const out = {};
  for (const tipo of TIPOS_LISTA) {
    const def = TIPOS[tipo];
    const entrada = {
      label: def.label,
      icone: def.icone,
      descricao: def.descricao,
      extraivelPorFoto: def.extraivelPorFoto,
      campos: camposDe(tipo, def.protocoloPadrao, 'F'),
    };
    if (def.protocolos) {
      entrada.protocolos = {};
      for (const [chave, p] of Object.entries(def.protocolos)) {
        entrada.protocolos[chave] = {
          label: p.label,
          dobras: p.dobras,
          // Campos já resolvidos para os dois sexos: os pontos
          // anatômicos do protocolo de 3 dobras mudam de nome conforme
          // o sexo, e resolver isso no servidor evita repetir a regra
          // no front.
          camposF: camposDe(tipo, chave, 'F'),
          camposM: camposDe(tipo, chave, 'M'),
        };
      }
      entrada.protocoloPadrao = def.protocoloPadrao;
    }
    if (def.vistas) entrada.vistas = def.vistas;
    out[tipo] = entrada;
  }
  return out;
}

function criarModulo({
  db,                 // { dbGet, dbAll, dbRun }
  modo,               // 'standalone' | 'academia'
  academia,           // helpers do banco do academia-gestao (modo 'academia')
  servirEstaticos = true,
  armazenamento,      // 'disco' (padrão) | 'banco' — onde ficam as fotos (ver midia.service.js)
  autor,              // função (req) => identificador de quem está usando
} = {}) {
  if (!db || !db.dbGet) {
    throw new Error('criarModulo: informe os helpers de banco em `db`.');
  }

  const modoAlunos = modo || process.env.MODO_ALUNOS || 'standalone';
  if (modoAlunos === 'academia' && !academia) {
    throw new Error(
      'criarModulo: modo "academia" exige os helpers de banco do ' +
      'academia-gestao em `academia`. Ver src/adapters/README.md.');
  }

  const auditar = async (ator, acao, entidade, entidadeId, detalhe) => {
    await db.dbRun(
      `INSERT INTO auditoria (ator, acao, entidade, entidade_id, detalhe)
       VALUES (?,?,?,?,?)`,
      ator || null, acao, entidade || null, entidadeId || null, detalhe || null);
  };

  const alunos = modoAlunos === 'academia'
    ? require('./adapters/alunos.academia').criarAdapter({ ...db, academia })
    : require('./adapters/alunos.standalone').criarAdapter(db);

  const midia = criarMidia({ ...db, armazenamento });
  const avaliacoes = criarAvaliacoes({ ...db, midia, auditar });
  const comparacao = criarComparacao(db);
  const extracao = criarExtracao({ ...db, midia });
  const analises = criarAnalises({ ...db, auditar });

  const router = express.Router();

  // As fotos e os vídeos viajam em base64 no corpo JSON. O teto precisa
  // caber um vídeo de teste funcional; abaixo disso o upload falha com
  // "entity too large", que não diz nada a quem está usando.
  // Com as imagens no banco (nuvem) o teto é bem menor: não há vídeo e a
  // foto já chega reduzida pelo navegador.
  router.use(express.json({ limit: midia.aceitaVideo ? '600mb' : '12mb' }));

  // Identifica quem está agindo, para o log de auditoria. Em modo
  // avulso no notebook não há login — o ator é o próprio aparelho.
  router.use((req, res, next) => {
    req.autor = autor ? autor(req) : (req.usuario?.id || 'local');
    next();
  });

  // Respostas da API nunca ficam em cache: lista e avaliação mudam a cada
  // envio, e uma cópia velha (do navegador ou de um proxy) fazia a foto ou
  // a avaliação nova só aparecer depois de recarregar a página. A rota de
  // mídia sobrescreve isso com o cache imutável dela.
  router.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Configuração que o front precisa para montar tudo: tipos, campos,
  // protocolos, versões e estado da leitura por foto.
  router.get('/api/config', async (req, res) => {
    // Banco criado antes de um tipo novo (ex.: "Resistência do tronco") não o
    // aceita: o CHECK da tabela recusa. Em vez de deixar o botão aparecer e
    // falhar ao salvar, o tipo some da lista até o banco ser migrado.
    const tipos = descreverTipos();
    try {
      const t = await db.dbGet("SELECT sql FROM sqlite_master WHERE type='table' AND name='avaliacoes'");
      if (t && t.sql) {
        for (const nome of Object.keys(tipos)) {
          if (!t.sql.includes("'" + nome + "'")) delete tipos[nome];
        }
      }
    } catch (e) { /* sem acesso ao catálogo: mostra todos */ }
    res.json({
      modo: modoAlunos,
      // O front esconde o que o servidor não consegue guardar.
      armazenamento: midia.armazenamento,
      videoFuncional: midia.aceitaVideo,
      cadastroSomenteLeitura: alunos.somenteLeitura,
      tipos,
      protocolosAdipometria: PROTOCOLOS_ADIPOMETRIA,
      // Todos os ids de dobra, de qualquer protocolo. A tela usa para
      // saber em quais campos calcular a variação entre as duas medidas.
      dobras: TODAS_AS_DOBRAS,
      vistasPosturais: POSTURAL_VIEWS,
      testesFuncionais: FUNCTIONAL_TESTS.map((t) => ({
        chave: t.chave, label: t.label, vista: t.vista,
        instrucao: t.instrucao, duracao: t.duracao,
      })),
      versoes: PROTOCOLOS,
      extracao: {
        disponivel: extracao.disponivel(),
        modelo: extracao.modelo(),
        motivo: extracao.indisponivelPorque(),
      },
    });
  });

  router.use('/api', rotasAvaliandos({ alunos, avaliacoes, comparacao }));
  router.use('/api', rotasAvaliacoes({ alunos, avaliacoes, midia, comparacao }));
  router.use('/api', rotasExtracao({ alunos, avaliacoes, midia, extracao }));
  router.use('/api', rotasAnalises({ avaliacoes, midia, analises }));

  if (servirEstaticos) {
    // O núcleo de cálculo (posture.js, functional.js, fields.js...) é
    // servido ao navegador a partir da MESMA pasta que o Node importa.
    // Os arquivos têm um invólucro UMD justamente para isso: existe uma
    // cópia só da matemática, então não há como o cálculo da tela
    // divergir do cálculo dos testes.
    router.use('/core', express.static(path.join(__dirname, 'core'), {
      setHeaders: (res) => res.setHeader('Content-Type', 'text/javascript'),
    }));
    router.use(express.static(path.join(__dirname, '..', 'public')));
  }

  return {
    router,
    servicos: { alunos, avaliacoes, midia, comparacao, extracao, analises },
    auditar,
    modo: modoAlunos,
  };
}

module.exports = { criarModulo, descreverTipos };
