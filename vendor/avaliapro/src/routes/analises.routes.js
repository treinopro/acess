'use strict';

const express = require('express');

// Rotas das análises postural e funcional. O cálculo vem pronto do
// navegador (é lá que o MediaPipe roda); aqui só se grava, carimba a
// versão e controla a assinatura.

module.exports = function criarRotas({ avaliacoes, midia, analises }) {
  const r = express.Router();

  const erro = (res, e) =>
    res.status(e.status || 500).json({ erro: e.message, codigo: e.codigo });

  async function exigirAvaliacao(req, res) {
    const a = await avaliacoes.buscar(req.params.id);
    if (!a) {
      res.status(404).json({ erro: 'Avaliação não encontrada.' });
      return null;
    }
    return a;
  }

  // ── POTSI (marcação manual do tronco) ──────────────────────────
  r.put('/avaliacoes/:id/potsi', async (req, res) => {
    try {
      if (!(await exigirAvaliacao(req, res))) return;
      const potsi = await analises.salvarPotsi(req.params.id, {
        pontos: req.body?.pontos, autor: req.autor,
      });
      res.json({ potsi });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliacoes/:id/potsi', async (req, res) => {
    try {
      const potsi = await analises.buscarPotsi(req.params.id);
      if (!potsi) return res.status(404).json({ erro: 'Nenhuma marcação POTSI nesta avaliação.' });
      res.json({ potsi });
    } catch (e) { erro(res, e); }
  });

  r.delete('/avaliacoes/:id/potsi', async (req, res) => {
    try {
      const ok = await analises.apagarPotsi(req.params.id, req.autor);
      if (!ok) return res.status(404).json({ erro: 'Nenhuma marcação POTSI nesta avaliação.' });
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  // ── postural ───────────────────────────────────────────────────
  r.post('/avaliacoes/:id/analise-postural', async (req, res) => {
    try {
      if (!(await exigirAvaliacao(req, res))) return;
      const analise = await analises.salvarPostural(req.params.id, {
        medidas: req.body?.medidas,
        achados: req.body?.achados,
        qualidade: req.body?.qualidade,
        modelo: req.body?.modelo,
        autor: req.autor,
      });
      res.status(201).json({ analise });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliacoes/:id/analise-postural', async (req, res) => {
    try {
      const analise = await analises.buscarPostural(req.params.id);
      if (!analise) return res.status(404).json({ erro: 'Nenhuma análise postural nesta avaliação.' });
      res.json({ analise });
    } catch (e) { erro(res, e); }
  });

  // Linha de prumo lateral (2026-09-15) — ajuste manual da âncora X (0-1)
  // pra corrigir a estimativa do MediaPipe do calcanhar/entre os pés.
  // Não invalida a revisão assinada (ver comentário em
  // analises.service.js/salvarPrumoLateral): é reposicionar uma régua
  // visual, não reanalisar.
  r.put('/avaliacoes/:id/analise-postural/prumo', async (req, res) => {
    try {
      const view = req.body?.view;
      const x = Number(req.body?.x);
      if (!['lateral_dir', 'lateral_esq'].includes(view)) {
        return res.status(400).json({ erro: 'view precisa ser lateral_dir ou lateral_esq.' });
      }
      if (!Number.isFinite(x) || x < 0 || x > 1) {
        return res.status(400).json({ erro: 'x precisa ser um número entre 0 e 1.' });
      }
      const analise = await analises.salvarPrumoLateral(req.params.id, view, x);
      if (!analise) return res.status(404).json({ erro: 'Nenhuma análise postural nesta avaliação.' });
      res.json({ analise });
    } catch (e) { erro(res, e); }
  });

  // Descarta a análise (não a avaliação nem as fotos) — pra reanalisar do
  // zero depois de trocar as fotos, sem os números antigos persistindo na
  // tela como se ainda valessem.
  r.delete('/avaliacoes/:id/analise-postural', async (req, res) => {
    try {
      const ok = await analises.apagarPostural(req.params.id, req.autor);
      if (!ok) return res.status(404).json({ erro: 'Nenhuma análise postural nesta avaliação.' });
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  r.post('/avaliacoes/:id/analise-postural/revisar', async (req, res) => {
    try {
      const analise = await analises.revisarPostural(req.params.id, {
        por: req.body?.por, notas: req.body?.notas, autor: req.autor,
      });
      if (!analise) return res.status(404).json({ erro: 'Nenhuma análise postural nesta avaliação.' });
      res.json({ analise });
    } catch (e) { erro(res, e); }
  });

  // ── funcional ──────────────────────────────────────────────────
  r.post('/avaliacoes/:id/analise-funcional', async (req, res) => {
    try {
      if (!(await exigirAvaliacao(req, res))) return;
      const analise = await analises.salvarFuncional(req.params.id, {
        testeChave: req.body?.teste,
        medidas: req.body?.medidas,
        achados: req.body?.achados,
        qualidade: req.body?.qualidade,
        modelo: req.body?.modelo,
        autor: req.autor,
      });
      res.status(201).json({ analise });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliacoes/:id/analises-funcionais', async (req, res) => {
    try {
      res.json({
        analises: await analises.listarFuncionais(req.params.id, req.query.serie === '1'),
        // As mídias vêm junto: a tela precisa saber se o vídeo original
        // ainda está no disco ou se já foi liberado pela retenção.
        midias: await midia.listar(req.params.id),
      });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliacoes/:id/analise-funcional/:teste', async (req, res) => {
    try {
      const analise = await analises.buscarFuncional(req.params.id, req.params.teste);
      if (!analise) return res.status(404).json({ erro: 'Teste ainda não analisado.' });
      res.json({ analise });
    } catch (e) { erro(res, e); }
  });

  r.post('/avaliacoes/:id/analise-funcional/:teste/revisar', async (req, res) => {
    try {
      const analise = await analises.revisarFuncional(req.params.id, req.params.teste, {
        por: req.body?.por, notas: req.body?.notas, autor: req.autor,
      });
      if (!analise) return res.status(404).json({ erro: 'Teste ainda não analisado.' });
      res.json({ analise });
    } catch (e) { erro(res, e); }
  });

  // Aviso global de análises não assinadas.
  r.get('/analises/pendentes', async (req, res) => {
    try { res.json(await analises.pendentesDeRevisao()); } catch (e) { erro(res, e); }
  });

  return r;
};
