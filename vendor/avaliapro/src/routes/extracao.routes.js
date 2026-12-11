'use strict';

const express = require('express');

// Rotas da leitura por foto. Dois passos separados de propósito:
//
//   POST /extracao          → lê e PROPÕE (não grava avaliação)
//   POST /extracao/:id/aceitar → grava o que o avaliador confirmou
//
// Um passo só seria mais curto, mas transformaria "conferir" em
// "desfazer": a avaliação já existiria antes de alguém olhar. Como o
// pedido foi "restando pra mim apenas conferir ou complementar", a
// conferência precisa acontecer antes da gravação, não depois.

module.exports = function criarRotas({ alunos, avaliacoes, midia, extracao }) {
  const r = express.Router();

  const erro = (res, e) =>
    res.status(e.status || 500).json({ erro: e.message, codigo: e.codigo });

  function decodificar(entrada) {
    let base64 = entrada?.dados || '';
    let mime = entrada?.mime;
    const m = /^data:([^;]+);base64,(.*)$/s.exec(base64);
    if (m) { mime = mime || m[1]; base64 = m[2]; }
    return { mime: mime || 'image/jpeg', dados: Buffer.from(base64, 'base64') };
  }

  r.get('/extracao/status', (req, res) => {
    res.json({
      disponivel: extracao.disponivel(),
      modelo: extracao.modelo(),
      motivo: extracao.indisponivelPorque(),
    });
  });

  r.get('/extracao/estatisticas', async (req, res) => {
    try { res.json(await extracao.estatisticas()); } catch (e) { erro(res, e); }
  });

  // Lê a(s) foto(s) e devolve a proposta para conferência.
  r.post('/extracao', async (req, res) => {
    try {
      const imagens = (req.body?.imagens || []).map(decodificar).filter((i) => i.dados.length);
      if (!imagens.length) {
        return res.status(400).json({ erro: 'Envie ao menos uma foto da anotação.' });
      }
      // Mais de uma foto é o caso da ficha frente e verso, ou da folha
      // fotografada em duas partes por ser grande demais para uma foto
      // legível. O modelo recebe as duas no mesmo pedido e consolida.
      if (imagens.length > 4) {
        return res.status(400).json({ erro: 'No máximo 4 fotos por leitura.' });
      }

      const contexto = {};
      let avaliando = null;
      if (req.body?.avaliandoId) {
        avaliando = await alunos.buscar(req.body.avaliandoId);
        if (avaliando) {
          contexto.nomeEsperado = avaliando.nome;
          contexto.sexo = avaliando.sexo || undefined;
        }
      }

      const proposta = await extracao.extrair({
        tipo: req.body?.tipo,
        protocolo: req.body?.protocolo,
        imagens,
        contexto,
      });

      // A idade sai da data de nascimento, não da leitura: um número
      // escrito à mão vale menos que a data de nascimento cadastrada, e
      // idade errada muda o %G calculado.
      if (avaliando?.nascimento) {
        const idade = alunos.idadeEm(avaliando.nascimento, proposta.data || undefined);
        if (idade != null) {
          proposta.idadeSugerida = idade;
          if (proposta.campos.idade &&
              String(proposta.campos.idade.valor) !== String(idade)) {
            proposta.alertas.push(
              `A idade escrita na ficha (${proposta.campos.idade.valor}) não bate ` +
              `com a data de nascimento cadastrada (${idade} anos). ` +
              'Vale conferir qual está certa.');
          }
        }
      }

      res.json({ proposta });
    } catch (e) { erro(res, e); }
  });

  // Grava o que o avaliador confirmou. `fields` é o estado final da
  // tela de conferência — já com as correções e complementos dele.
  r.post('/extracao/:id/aceitar', async (req, res) => {
    try {
      const proposta = await extracao.buscar(req.params.id);
      if (!proposta) return res.status(404).json({ erro: 'Proposta não encontrada.' });
      if (proposta.status === 'aceito') {
        return res.status(409).json({ erro: 'Esta leitura já foi aceita.' });
      }

      const avaliando = await alunos.buscar(req.body?.avaliandoId);
      if (!avaliando) return res.status(404).json({ erro: 'Avaliando não encontrado.' });

      // Avaliação existente (complementar) ou nova.
      let avaliacao;
      if (req.body?.avaliacaoId) {
        avaliacao = await avaliacoes.atualizar(req.body.avaliacaoId, {
          data: req.body?.data,
          fields: req.body?.fields,
          protocolo: proposta.protocolo,
          autor: req.autor,
        });
        if (!avaliacao) return res.status(404).json({ erro: 'Avaliação não encontrada.' });
      } else {
        avaliacao = await avaliacoes.criar({
          avaliandoId: avaliando.id,
          tipo: proposta.tipo,
          protocolo: proposta.protocolo,
          data: req.body?.data,
          fields: req.body?.fields,
          // Marca a origem: no histórico e no PDF fica visível que
          // estes números entraram por leitura de foto conferida, e
          // não digitados um a um.
          origem: 'foto',
          observacoes: req.body?.observacoes,
          autor: req.autor,
        });
      }

      // A foto da anotação fica guardada junto da avaliação. É o
      // documento de origem: sem ela, conferir um número estranho
      // meses depois vira palavra contra palavra.
      let midiaId = null;
      if (req.body?.imagens?.length) {
        for (const img of req.body.imagens) {
          const { mime, dados } = decodificar(img);
          if (!dados.length) continue;
          const salva = await midia.salvar({
            avaliandoId: avaliando.id,
            avaliacaoId: avaliacao.id,
            categoria: 'anotacao',
            mime,
            dados,
          });
          midiaId = midiaId || salva.id;
        }
      }

      await extracao.registrarDecisao(proposta.id, {
        status: 'aceito',
        aceitos: req.body?.fields || {},
        avaliacaoId: avaliacao.id,
        midiaId,
      });

      res.status(201).json({ avaliacao: await avaliacoes.buscar(avaliacao.id) });
    } catch (e) { erro(res, e); }
  });

  r.post('/extracao/:id/descartar', async (req, res) => {
    try {
      await extracao.registrarDecisao(req.params.id, { status: 'descartado' });
      res.json({ ok: true });
    } catch (e) { erro(res, e); }
  });

  return r;
};
