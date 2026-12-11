'use strict';

const express = require('express');

module.exports = function criarRotas({ alunos, avaliacoes, midia, comparacao }) {
  const r = express.Router();

  const erro = (res, e) =>
    res.status(e.status || 500).json({ erro: e.message, codigo: e.codigo });

  // Aceita `dados` em base64 (data URL ou base64 puro) e devolve
  // Buffer + mime. Base64 no corpo JSON evita uma dependência de
  // multipart para o volume que este app tem — a foto vira arquivo em
  // disco logo em seguida, então o base64 existe só em trânsito.
  function decodificarArquivo(entrada) {
    if (!entrada?.dados) {
      const e = new Error('Arquivo ausente.');
      e.status = 400;
      throw e;
    }
    let base64 = entrada.dados;
    let mime = entrada.mime;
    const m = /^data:([^;]+);base64,(.*)$/s.exec(base64);
    if (m) { mime = mime || m[1]; base64 = m[2]; }
    if (!mime) {
      const e = new Error('Tipo do arquivo não informado.');
      e.status = 400;
      throw e;
    }
    return { mime, dados: Buffer.from(base64, 'base64') };
  }

  r.post('/avaliandos/:id/avaliacoes', async (req, res) => {
    try {
      const avaliando = await alunos.buscar(req.params.id);
      if (!avaliando) return res.status(404).json({ erro: 'Avaliando não encontrado.' });
      const criada = await avaliacoes.criar({
        avaliandoId: avaliando.id,
        tipo: req.body?.tipo,
        protocolo: req.body?.protocolo,
        data: req.body?.data,
        fields: req.body?.fields,
        origem: req.body?.origem,
        observacoes: req.body?.observacoes,
        autor: req.autor,
      });
      res.status(201).json({ avaliacao: criada });
    } catch (e) { erro(res, e); }
  });

  r.get('/avaliacoes/:id', async (req, res) => {
    try {
      const a = await avaliacoes.buscar(req.params.id);
      if (!a) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
      res.json({ avaliacao: a });
    } catch (e) { erro(res, e); }
  });

  r.put('/avaliacoes/:id', async (req, res) => {
    try {
      const a = await avaliacoes.atualizar(req.params.id, {
        data: req.body?.data,
        fields: req.body?.fields,
        protocolo: req.body?.protocolo,
        observacoes: req.body?.observacoes,
        autor: req.autor,
      });
      if (!a) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
      res.json({ avaliacao: a });
    } catch (e) { erro(res, e); }
  });

  r.delete('/avaliacoes/:id', async (req, res) => {
    try {
      const ok = await avaliacoes.apagar(req.params.id, req.autor);
      if (!ok) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  // ── mídia ──────────────────────────────────────────────────────
  r.post('/avaliacoes/:id/midias', async (req, res) => {
    try {
      const avaliacao = await avaliacoes.buscar(req.params.id);
      if (!avaliacao) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
      const { mime, dados } = decodificarArquivo(req.body);
      const salva = await midia.salvar({
        avaliandoId: avaliacao.avaliando_id,
        avaliacaoId: avaliacao.id,
        categoria: req.body?.categoria || 'anotacao',
        chave: req.body?.chave,
        largura: req.body?.largura,
        altura: req.body?.altura,
        mime,
        dados,
      });
      res.status(201).json({ midia: salva });
    } catch (e) { erro(res, e); }
  });

  r.get('/midias/:id', async (req, res) => {
    try {
      const m = await midia.ler(req.params.id);
      if (!m) return res.status(404).json({ erro: 'Arquivo não encontrado.' });
      if (m.liberado) {
        return res.status(410).json({
          erro: 'O arquivo original foi liberado pela política de retenção em ' +
            `${m.liberado_em}. A análise e a miniatura continuam disponíveis.`,
        });
      }
      if (m.ausente || !m.dados) {
        return res.status(404).json({
          erro: 'O registro existe mas o arquivo não está na pasta de mídia. ' +
            'A pasta pode ter sido movida — confira MEDIA_DIR.',
        });
      }
      res.setHeader('Content-Type', m.mime || 'application/octet-stream');
      // Conteúdo imutável (o id é único por arquivo), mas privado: é
      // imagem de pessoa identificada, não pode ir para cache
      // compartilhado.
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.send(m.dados);
    } catch (e) { erro(res, e); }
  });

  r.delete('/midias/:id', async (req, res) => {
    try {
      const ok = await midia.apagar(req.params.id);
      if (!ok) return res.status(404).json({ erro: 'Arquivo não encontrado.' });
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  // ── comparação (item 2 do pedido) ──────────────────────────────
  r.get('/comparar', async (req, res) => {
    try {
      const ids = String(req.query.ids || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!ids.length) return res.status(400).json({ erro: 'Informe ao menos uma avaliação.' });
      res.json(await comparacao.comparar(ids, { avaliandoId: req.query.avaliando }));
    } catch (e) { erro(res, e); }
  });

  // ── espaço em disco e retenção ─────────────────────────────────
  r.get('/uso-disco', async (req, res) => {
    try { res.json(await midia.uso()); } catch (e) { erro(res, e); }
  });

  r.post('/uso-disco/liberar', async (req, res) => {
    try {
      res.json(await midia.liberarOriginais({
        manterUltimos: Number(req.body?.manterUltimos) || 8,
        avaliandoId: req.body?.avaliandoId,
      }));
    } catch (e) { erro(res, e); }
  });

  return r;
};
