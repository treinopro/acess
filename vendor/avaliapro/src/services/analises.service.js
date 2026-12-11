'use strict';

const crypto = require('crypto');
const { PROTOCOLOS, MODELOS } = require('../core/protocol-versions');
const { testeDe } = require('../core/functional');
const Potsi = require('../core/potsi');

// ─────────────────────────────────────────────────────────────────
// Persistência das análises postural e funcional.
//
// O cálculo acontece no navegador (é lá que o MediaPipe roda, sobre a
// foto ou o vídeo, sem mandar imagem para lugar nenhum). O servidor
// guarda o resultado, carimba a versão de protocolo e controla a
// revisão assinada.
//
// A regra da revisão é herdada do TreinoPro e mantida inteira:
// enquanto `revisado_em` for nulo, a análise é uma triagem automática
// não conferida, e a tela precisa dizer isso. Assinar é um ato do
// profissional, não um efeito colateral de abrir o relatório.
// ─────────────────────────────────────────────────────────────────

function criarServico({ dbGet, dbAll, dbRun, auditar }) {
  const registrar = auditar || (async () => {});

  // A tabela de marcações POTSI é criada sob demanda (idempotente): assim
  // funciona em banco já existente e dentro do academia-gestao sem exigir
  // rodar a migração à mão. O mesmo DDL está em db/schema.sql.
  let tabelaPotsiPronta = false;
  async function garantirTabelaPotsi() {
    if (tabelaPotsiPronta) return;
    await dbRun(`CREATE TABLE IF NOT EXISTS marcacoes_potsi (
      id TEXT PRIMARY KEY,
      avaliacao_id TEXT NOT NULL UNIQUE REFERENCES avaliacoes(id) ON DELETE CASCADE,
      pontos_json TEXT NOT NULL,
      total REAL NOT NULL,
      partes_json TEXT NOT NULL DEFAULT '{}',
      limiar REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    tabelaPotsiPronta = true;
  }

  function lerPotsi(row) {
    if (!row) return null;
    return {
      id: row.id,
      avaliacao_id: row.avaliacao_id,
      pontos: JSON.parse(row.pontos_json || '{}'),
      total: row.total,
      partes: JSON.parse(row.partes_json || '{}'),
      limiar: row.limiar,
      faixa: Potsi.classificar(row.total),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  return {
    // ── postural ─────────────────────────────────────────────────
    async salvarPostural(avaliacaoId, { medidas, achados, qualidade, modelo, autor }) {
      const existente = await dbGet(
        'SELECT id FROM analises_posturais WHERE avaliacao_id=?', avaliacaoId);

      const dados = [
        PROTOCOLOS.postural,
        modelo?.nome || MODELOS.foto.nome,
        modelo?.versao || MODELOS.foto.versao,
        JSON.stringify(medidas || {}),
        JSON.stringify(achados || []),
        JSON.stringify(qualidade || {}),
      ];

      if (existente) {
        // Reanálise invalida a revisão anterior: os números mudaram, e
        // uma assinatura dada sobre outro resultado não vale para este.
        // Deixar a assinatura de pé aqui seria o pior tipo de erro —
        // silencioso e com aparência de conferido.
        await dbRun(
          `UPDATE analises_posturais SET protocolo_versao=?, modelo_nome=?,
             modelo_versao=?, medidas_json=?, achados_json=?, qualidade_json=?,
             revisado_por=NULL, revisao_notas=NULL, revisado_em=NULL,
             updated_at=datetime('now') WHERE id=?`,
          ...dados, existente.id);
        await registrar(autor, 'reanalisar', 'analise_postural', existente.id, avaliacaoId);
        return this.buscarPostural(avaliacaoId);
      }

      const id = crypto.randomUUID();
      await dbRun(
        `INSERT INTO analises_posturais (id, avaliacao_id, protocolo_versao,
           modelo_nome, modelo_versao, medidas_json, achados_json, qualidade_json)
         VALUES (?,?,?,?,?,?,?,?)`,
        id, avaliacaoId, ...dados);
      await registrar(autor, 'analisar', 'analise_postural', id, avaliacaoId);
      return this.buscarPostural(avaliacaoId);
    },

    async buscarPostural(avaliacaoId) {
      const row = await dbGet(
        'SELECT * FROM analises_posturais WHERE avaliacao_id=?', avaliacaoId);
      if (!row) return null;
      return {
        id: row.id,
        avaliacao_id: row.avaliacao_id,
        protocolo: row.protocolo_versao,
        modelo: { nome: row.modelo_nome, versao: row.modelo_versao },
        medidas: JSON.parse(row.medidas_json || '{}'),
        achados: JSON.parse(row.achados_json || '[]'),
        qualidade: JSON.parse(row.qualidade_json || '{}'),
        revisado: !!row.revisado_em,
        revisado_por: row.revisado_por,
        revisao_notas: row.revisao_notas,
        revisado_em: row.revisado_em,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    },

    // Ajusta a âncora X (normalizada 0-1) da linha de prumo lateral de UMA
    // vista, sem mexer em mais nada — nem nas outras vistas, nem na
    // assinatura de revisão. É deliberado: arrastar a linha pra corrigir a
    // estimativa do MediaPipe é um ajuste de REFERÊNCIA VISUAL, não uma
    // reanálise (ver salvarPostural acima, que invalida revisado_em de
    // propósito porque ali os NÚMEROS mudam) — aqui os ângulos/percentuais
    // calculados continuam os mesmos, só a régua visual desenhada por cima
    // é reposicionada. 2026-09-15, pedido do dono: MediaPipe não tem ponto
    // sobre as vértebras torácicas, então o "prumo" clínico clássico
    // (ancorado no calcanhar/entre os pés, ajustável à mão) não existia —
    // isso é o que faltava pra dar essa referência visual na vista lateral.
    async salvarPrumoLateral(avaliacaoId, view, x) {
      const row = await dbGet(
        'SELECT medidas_json FROM analises_posturais WHERE avaliacao_id=?', avaliacaoId);
      if (!row) return null;
      const medidas = JSON.parse(row.medidas_json || '{}');
      const vistas = medidas.vistas || [];
      const idx = vistas.findIndex((v) => v.view === view);
      if (idx === -1) return null;
      vistas[idx] = { ...vistas[idx], prumoX: x };
      medidas.vistas = vistas;
      await dbRun(
        `UPDATE analises_posturais SET medidas_json=?, updated_at=datetime('now') WHERE avaliacao_id=?`,
        JSON.stringify(medidas), avaliacaoId);
      return this.buscarPostural(avaliacaoId);
    },

    // Descarta a análise postural salva, sem apagar a avaliação nem as
    // fotos. 2026-09-15 (relato: depois de excluir as fotos e adicionar
    // outras, a avaliação continuava mostrando os números antigos — porque
    // nada limpava analises_posturais quando as fotos mudavam). Dá pro
    // profissional um jeito explícito de começar do zero, sem precisar
    // excluir a avaliação inteira só pra reanalisar.
    async apagarPostural(avaliacaoId, autor) {
      const r = await dbRun('DELETE FROM analises_posturais WHERE avaliacao_id=?', avaliacaoId);
      if (!r.rowsAffected) return false;
      await registrar(autor, 'apagar', 'analise_postural', avaliacaoId, null);
      return true;
    },

    async revisarPostural(avaliacaoId, { por, notas, autor }) {
      const r = await dbRun(
        `UPDATE analises_posturais SET revisado_por=?, revisao_notas=?,
           revisado_em=datetime('now'), updated_at=datetime('now')
         WHERE avaliacao_id=?`,
        por || autor || 'profissional', notas || null, avaliacaoId);
      if (!r.rowsAffected) return null;
      await registrar(autor, 'revisar', 'analise_postural', avaliacaoId, por || null);
      return this.buscarPostural(avaliacaoId);
    },

    // ── POTSI (marcação manual do tronco, vista posterior) ───────
    // Recebe os 8 pontos normalizados (0-1) e RECALCULA o índice aqui, com
    // o mesmo core/potsi.js do navegador — o número gravado nunca é o que
    // o cliente disse, é o que sai dos pontos.
    async salvarPotsi(avaliacaoId, { pontos, autor }) {
      const limpos = {};
      for (const k of Potsi.PONTOS) {
        const p = pontos && pontos[k];
        const x = Number(p && p.x), y = Number(p && p.y);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
          const e = new Error(`Ponto "${k}" ausente ou fora de 0–1.`);
          e.status = 400;
          throw e;
        }
        limpos[k] = { x, y };
      }
      const r = Potsi.calcular(limpos);
      if (!r) {
        const e = new Error('Pontos inválidos: C7 e fenda glútea precisam estar em alturas diferentes.');
        e.status = 400;
        throw e;
      }
      await garantirTabelaPotsi();
      const existente = await dbGet('SELECT id FROM marcacoes_potsi WHERE avaliacao_id=?', avaliacaoId);
      if (existente) {
        await dbRun(
          `UPDATE marcacoes_potsi SET pontos_json=?, total=?, partes_json=?, limiar=?,
             updated_at=datetime('now') WHERE id=?`,
          JSON.stringify(limpos), r.total, JSON.stringify(r.partes), Potsi.LIMIAR_TRIAGEM, existente.id);
        await registrar(autor, 'remarcar', 'potsi', existente.id, avaliacaoId);
      } else {
        const id = crypto.randomUUID();
        await dbRun(
          `INSERT INTO marcacoes_potsi (id, avaliacao_id, pontos_json, total, partes_json, limiar)
           VALUES (?,?,?,?,?,?)`,
          id, avaliacaoId, JSON.stringify(limpos), r.total, JSON.stringify(r.partes), Potsi.LIMIAR_TRIAGEM);
        await registrar(autor, 'marcar', 'potsi', id, avaliacaoId);
      }
      return this.buscarPotsi(avaliacaoId);
    },

    async buscarPotsi(avaliacaoId) {
      await garantirTabelaPotsi();
      return lerPotsi(await dbGet('SELECT * FROM marcacoes_potsi WHERE avaliacao_id=?', avaliacaoId));
    },

    async apagarPotsi(avaliacaoId, autor) {
      await garantirTabelaPotsi();
      const r = await dbRun('DELETE FROM marcacoes_potsi WHERE avaliacao_id=?', avaliacaoId);
      if (!r.rowsAffected) return false;
      await registrar(autor, 'apagar', 'potsi', avaliacaoId, null);
      return true;
    },

    // ── funcional ────────────────────────────────────────────────
    async salvarFuncional(avaliacaoId, { testeChave, medidas, achados, qualidade, modelo, autor }) {
      const def = testeDe(testeChave);
      if (!def) {
        const e = new Error(`Teste funcional desconhecido: ${testeChave}`);
        e.status = 400;
        throw e;
      }

      const serie = medidas?.series || [];
      // A série já vem reduzida a ~100 pontos por analyzeFrames. Fica
      // em coluna própria para que a leitura da lista de análises não
      // arraste a série inteira de seis testes junto.
      const medidasSemSerie = { ...medidas };
      delete medidasSemSerie.series;

      const existente = await dbGet(
        'SELECT id FROM analises_funcionais WHERE avaliacao_id=? AND teste_chave=?',
        avaliacaoId, testeChave);

      const dados = [
        def.label, def.vista, PROTOCOLOS.funcional,
        modelo?.nome || MODELOS.video.nome,
        modelo?.versao || MODELOS.video.versao,
        JSON.stringify(medidasSemSerie),
        JSON.stringify(achados || []),
        JSON.stringify(qualidade || {}),
        JSON.stringify(serie),
      ];

      if (existente) {
        await dbRun(
          `UPDATE analises_funcionais SET teste_label=?, vista=?, protocolo_versao=?,
             modelo_nome=?, modelo_versao=?, medidas_json=?, achados_json=?,
             qualidade_json=?, serie_json=?, revisado_por=NULL, revisao_notas=NULL,
             revisado_em=NULL, updated_at=datetime('now') WHERE id=?`,
          ...dados, existente.id);
      } else {
        await dbRun(
          `INSERT INTO analises_funcionais (id, avaliacao_id, teste_chave, teste_label,
             vista, protocolo_versao, modelo_nome, modelo_versao, medidas_json,
             achados_json, qualidade_json, serie_json)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          crypto.randomUUID(), avaliacaoId, testeChave, ...dados);
      }
      await registrar(autor, 'analisar', 'analise_funcional', avaliacaoId, testeChave);
      return this.buscarFuncional(avaliacaoId, testeChave);
    },

    async buscarFuncional(avaliacaoId, testeChave) {
      const row = await dbGet(
        'SELECT * FROM analises_funcionais WHERE avaliacao_id=? AND teste_chave=?',
        avaliacaoId, testeChave);
      return row ? this.normalizarFuncional(row, true) : null;
    },

    // `comSerie` controla se a série temporal vai junto — a lista de
    // testes não precisa dela, a tela de um teste específico precisa.
    async listarFuncionais(avaliacaoId, comSerie = false) {
      const colunas = comSerie ? '*' : `id, avaliacao_id, teste_chave, teste_label,
        vista, protocolo_versao, modelo_nome, modelo_versao, medidas_json,
        achados_json, qualidade_json, revisado_por, revisao_notas, revisado_em,
        created_at, updated_at`;
      const rows = await dbAll(
        `SELECT ${colunas} FROM analises_funcionais WHERE avaliacao_id=?
         ORDER BY created_at`, avaliacaoId);
      return rows.map((r) => this.normalizarFuncional(r, comSerie));
    },

    normalizarFuncional(row, comSerie) {
      return {
        id: row.id,
        avaliacao_id: row.avaliacao_id,
        teste: row.teste_chave,
        label: row.teste_label,
        vista: row.vista,
        protocolo: row.protocolo_versao,
        modelo: { nome: row.modelo_nome, versao: row.modelo_versao },
        medidas: JSON.parse(row.medidas_json || '{}'),
        achados: JSON.parse(row.achados_json || '[]'),
        qualidade: JSON.parse(row.qualidade_json || '{}'),
        serie: comSerie ? JSON.parse(row.serie_json || '[]') : undefined,
        revisado: !!row.revisado_em,
        revisado_por: row.revisado_por,
        revisao_notas: row.revisao_notas,
        revisado_em: row.revisado_em,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    },

    async revisarFuncional(avaliacaoId, testeChave, { por, notas, autor }) {
      const r = await dbRun(
        `UPDATE analises_funcionais SET revisado_por=?, revisao_notas=?,
           revisado_em=datetime('now'), updated_at=datetime('now')
         WHERE avaliacao_id=? AND teste_chave=?`,
        por || autor || 'profissional', notas || null, avaliacaoId, testeChave);
      if (!r.rowsAffected) return null;
      await registrar(autor, 'revisar', 'analise_funcional', avaliacaoId, testeChave);
      return this.buscarFuncional(avaliacaoId, testeChave);
    },

    // Quantas análises ainda não foram assinadas, e quais são. A tela
    // inicial usa isso para o aviso — no TreinoPro é o "Importante" que
    // fica de pé enquanto houver análise não revisada. `itens` traz o
    // suficiente (avaliando, tipo, avaliação) para o aviso virar um
    // link direto até a ficha certa, em vez de só um contador.
    async pendentesDeRevisao() {
      const p = await dbGet(
        `SELECT COUNT(*) AS n FROM analises_posturais WHERE revisado_em IS NULL`);
      const f = await dbGet(
        `SELECT COUNT(*) AS n FROM analises_funcionais WHERE revisado_em IS NULL`);
      const itens = await dbAll(`
        SELECT av.avaliando_id, ad.nome AS avaliando_nome, av.data,
               ap.avaliacao_id, 'Postural' AS tipo, NULL AS teste_chave, NULL AS teste_label
        FROM analises_posturais ap
        JOIN avaliacoes av ON av.id = ap.avaliacao_id
        JOIN avaliandos ad ON ad.id = av.avaliando_id
        WHERE ap.revisado_em IS NULL
        UNION ALL
        SELECT av.avaliando_id, ad.nome AS avaliando_nome, av.data,
               af.avaliacao_id, 'Funcional' AS tipo, af.teste_chave, af.teste_label
        FROM analises_funcionais af
        JOIN avaliacoes av ON av.id = af.avaliacao_id
        JOIN avaliandos ad ON ad.id = av.avaliando_id
        WHERE af.revisado_em IS NULL
        ORDER BY data DESC
      `);
      return {
        posturais: Number(p?.n || 0),
        funcionais: Number(f?.n || 0),
        total: Number(p?.n || 0) + Number(f?.n || 0),
        itens,
      };
    },
  };
}

module.exports = { criarServico };
