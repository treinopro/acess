'use strict';

const express = require('express');

// Rotas de pessoa avaliada. Todas passam pelo adaptador — nenhuma toca
// direto na tabela `avaliandos`, senão o modo integrado com o
// academia-gestao quebraria em silêncio. Ver src/adapters/README.md.

module.exports = function criarRotas({ alunos, avaliacoes, comparacao }) {
  const r = express.Router();

  const erro = (res, e) =>
    res.status(e.status || 500).json({ erro: e.message, codigo: e.codigo });

  r.get('/avaliandos', async (req, res) => {
    try {
      const lista = await alunos.listar({
        busca: req.query.busca,
        incluirArquivados: req.query.arquivados === '1',
      });
      res.json({ avaliandos: lista, somenteLeitura: alunos.somenteLeitura, modo: alunos.nome });
    } catch (e) { erro(res, e); }
  });

  r.post('/avaliandos', async (req, res) => {
    try {
      if (!String(req.body?.nome || '').trim()) {
        return res.status(400).json({ erro: 'O nome é obrigatório.' });
      }
      res.status(201).json({ avaliando: await alunos.criar(req.body) });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliandos/:id', async (req, res) => {
    try {
      const avaliando = await alunos.buscar(req.params.id);
      if (!avaliando) return res.status(404).json({ erro: 'Avaliando não encontrado.' });
      res.json({
        avaliando,
        resumo: await avaliacoes.resumoPorTipo(avaliando.id),
        // Idade calculada a partir da data de nascimento, para
        // pré-preencher a adipometria em vez de o avaliador digitar de
        // novo a cada avaliação (e errar, mudando o %G).
        idade: alunos.idadeEm(avaliando.nascimento),
      });
    } catch (e) { erro(res, e); }
  });

  r.put('/avaliandos/:id', async (req, res) => {
    try {
      const atualizado = await alunos.atualizar(req.params.id, req.body || {});
      if (!atualizado) return res.status(404).json({ erro: 'Avaliando não encontrado.' });
      const resposta = { avaliando: atualizado };
      // No modo integrado só `sexo` é gravável aqui. Avisar quais
      // campos foram ignorados evita a impressão de que salvou.
      if (atualizado._ignorados?.length) {
        resposta.aviso =
          `Estes campos são mantidos no sistema de gestão da academia e não ` +
          `foram alterados aqui: ${atualizado._ignorados.join(', ')}.`;
        delete atualizado._ignorados;
      }
      res.json(resposta);
    } catch (e) { erro(res, e); }
  });

  r.post('/avaliandos/:id/arquivar', async (req, res) => {
    try {
      await alunos.arquivar(req.params.id, req.body?.arquivado !== false);
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliandos/:id/avaliacoes', async (req, res) => {
    try {
      res.json({
        avaliacoes: await avaliacoes.listar(req.params.id, { tipo: req.query.tipo }),
      });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliandos/:id/evolucao', async (req, res) => {
    try {
      if (!req.query.tipo) return res.status(400).json({ erro: 'Informe o tipo.' });
      res.json(await comparacao.evolucao(req.params.id, req.query.tipo));
    } catch (e) { erro(res, e); }
  });

  return r;
};
