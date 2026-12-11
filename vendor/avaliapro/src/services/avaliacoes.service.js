'use strict';

const crypto = require('crypto');
const { computeForTipo } = require('../core/anthropometry');
const { TIPOS, idsAceitos } = require('../core/fields');

// Serviço de avaliações. Regra central, válida em todo o app: o que o
// avaliador mediu vive em `fields`; o que sai de fórmula vive em
// `computed` e é SEMPRE recalculado na gravação. Nunca se confia num
// `computed` vindo do cliente — senão um %G editado no DevTools entra
// no relatório como se fosse conta.

const hoje = () => new Date().toISOString().slice(0, 10);

// Triagem clínica manual da avaliação postural (Adams, ATR, cifose).
// Não é campo de formulário: é um bloco próprio em `fields._triagem`,
// com valores conferidos aqui. Devolve null quando nada foi preenchido.
function sanitizarTriagem(t) {
  if (!t || typeof t !== 'object') return null;
  const out = {};
  for (const k of ['adams', 'kyphosis']) {
    if (t[k] === 'positive' || t[k] === 'negative') out[k] = t[k];
  }
  for (const k of ['atrDegrees', 'kyphosisDegrees']) {
    const n = String(t[k] ?? '').trim().replace(',', '.');
    if (/^-?\d+(\.\d+)?$/.test(n)) out[k] = n;
  }
  const metodo = String(t.kyphosisMethod ?? '').trim().slice(0, 80);
  if (metodo) out.kyphosisMethod = metodo;
  return Object.keys(out).length ? out : null;
}

// Aceita só os campos que existem para o tipo (ver core/fields.js) e
// normaliza número decimal com vírgula — que é como a pessoa digita, e
// como o Gemini devolve ao ler uma ficha escrita à mão em português.
function sanitizarCampos(tipo, protocolo, entrada) {
  const permitidos = new Set(idsAceitos(tipo, protocolo));
  const out = {};
  for (const [k, v] of Object.entries(entrada || {})) {
    if (k === '_triagem' && tipo === 'Postural') {
      const triagem = sanitizarTriagem(v);
      if (triagem) out[k] = triagem;
      continue;
    }
    if (!permitidos.has(k)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') {
      const t = v.trim();
      if (!t) continue;
      // "12,5" → "12.5", mas só quando o texto inteiro é um número.
      const comoNumero = t.replace(',', '.');
      out[k] = /^-?\d+(\.\d+)?$/.test(comoNumero) ? comoNumero : t;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function normalizar(row, extras = {}) {
  if (!row) return null;
  return {
    id: row.id,
    avaliando_id: row.avaliando_id,
    tipo: row.tipo,
    protocolo: row.protocolo || null,
    data: row.data,
    fields: JSON.parse(row.fields_json || '{}'),
    computed: JSON.parse(row.computed_json || '{}'),
    origem: row.origem,
    observacoes: row.observacoes || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...extras,
  };
}

function criarServico({ dbGet, dbAll, dbRun, midia, auditar }) {
  const registrar = auditar || (async () => {});

  return {
    sanitizarCampos,

    async listar(avaliandoId, { tipo } = {}) {
      const args = [avaliandoId];
      let sql = `SELECT a.*,
          (SELECT COUNT(*) FROM midias m
            WHERE m.avaliacao_id=a.id AND m.categoria='foto_postural') AS fotos,
          (SELECT COUNT(*) FROM midias m
            WHERE m.avaliacao_id=a.id AND m.categoria='video_funcional') AS videos
        FROM avaliacoes a WHERE a.avaliando_id=?`;
      if (tipo) { sql += ' AND a.tipo=?'; args.push(tipo); }
      // Ordem cronológica crescente: as comparações e os gráficos leem
      // esta lista como linha do tempo, e inverter aqui evitaria um
      // `.reverse()` espalhado por três lugares na tela.
      sql += ' ORDER BY a.data ASC, a.created_at ASC';
      const rows = await dbAll(sql, ...args);
      return rows.map((r) => normalizar(r, {
        fotos: Number(r.fotos || 0),
        videos: Number(r.videos || 0),
      }));
    },

    async buscar(id) {
      const row = await dbGet('SELECT * FROM avaliacoes WHERE id=?', id);
      if (!row) return null;
      return normalizar(row, { midias: await midia.listar(id) });
    },

    async criar({ avaliandoId, tipo, protocolo, data, fields, origem, observacoes, autor }) {
      if (!TIPOS[tipo]) {
        const e = new Error(`Tipo de avaliação desconhecido: ${tipo}`);
        e.status = 400;
        throw e;
      }
      const proto = tipo === 'Adipometria'
        ? (protocolo || TIPOS.Adipometria.protocoloPadrao)
        : null;
      const campos = sanitizarCampos(tipo, proto, fields);
      const computed = computeForTipo(tipo, campos, proto);
      const id = crypto.randomUUID();

      try {
        await dbRun(
          `INSERT INTO avaliacoes (id, avaliando_id, tipo, protocolo, data,
             fields_json, computed_json, origem, observacoes, created_by)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          id, avaliandoId, tipo, proto, data || hoje(),
          JSON.stringify(campos), JSON.stringify(computed),
          origem === 'foto' || origem === 'importado' ? origem : 'manual',
          observacoes || null, autor || null
        );
      } catch (e) {
        // Banco antigo, ainda sem o tipo novo no CHECK (migração não rodou).
        if (/CHECK constraint failed/i.test(String(e.message))) {
          const erro = new Error(`O banco ainda não aceita o tipo "${tipo}". Reinicie o AvaliaPro ` +
            'para aplicar a migração (veja o log do servidor).');
          erro.status = 409;
          throw erro;
        }
        throw e;
      }
      await registrar(autor, 'criar', 'avaliacao', id, `${tipo}${proto ? ' ' + proto : ''}`);
      return this.buscar(id);
    },

    async atualizar(id, { data, fields, protocolo, observacoes, autor }) {
      const atual = await dbGet('SELECT * FROM avaliacoes WHERE id=?', id);
      if (!atual) return null;

      const proto = atual.tipo === 'Adipometria'
        ? (protocolo || atual.protocolo || TIPOS.Adipometria.protocoloPadrao)
        : atual.protocolo;

      // Mesclagem, não substituição: salvar só o campo editado não pode
      // apagar os outros. Enviar string vazia apaga o campo — é como se
      // limpa uma medida errada.
      const anteriores = JSON.parse(atual.fields_json || '{}');
      const novos = sanitizarCampos(atual.tipo, proto, fields);
      const removidos = Object.entries(fields || {})
        .filter(([, v]) => v === '' || v === null)
        .map(([k]) => k);
      const campos = { ...anteriores, ...novos };
      removidos.forEach((k) => { delete campos[k]; });
      // Triagem enviada toda em branco apaga a anterior.
      if (fields && '_triagem' in fields && !novos._triagem) delete campos._triagem;

      const computed = computeForTipo(atual.tipo, campos, proto);
      await dbRun(
        `UPDATE avaliacoes SET data=?, protocolo=?, fields_json=?, computed_json=?,
           observacoes=?, updated_at=datetime('now') WHERE id=?`,
        data || atual.data, proto,
        JSON.stringify(campos), JSON.stringify(computed),
        observacoes !== undefined ? observacoes : atual.observacoes,
        id
      );
      // A triagem muda as hipóteses do laudo: assinatura dada sobre
      // outro resultado não vale para este.
      if (JSON.stringify(anteriores._triagem || null) !== JSON.stringify(campos._triagem || null)) {
        await dbRun(
          `UPDATE analises_posturais SET revisado_por=NULL, revisao_notas=NULL,
             revisado_em=NULL, updated_at=datetime('now') WHERE avaliacao_id=?`, id);
      }
      await registrar(autor, 'atualizar', 'avaliacao', id, atual.tipo);
      return this.buscar(id);
    },

    async apagar(id, autor) {
      const atual = await dbGet('SELECT tipo FROM avaliacoes WHERE id=?', id);
      if (!atual) return false;
      // Os arquivos precisam sair explicitamente: ON DELETE CASCADE
      // limpa as linhas de `midias`, mas não toca no disco.
      for (const m of await midia.listar(id)) await midia.apagar(m.id);
      await dbRun('DELETE FROM avaliacoes WHERE id=?', id);
      await registrar(autor, 'apagar', 'avaliacao', id, atual.tipo);
      return true;
    },

    // Recalcula `computed` de todas as avaliações. Necessário quando uma
    // fórmula muda: sem isso o histórico continua exibindo o número
    // calculado pela versão antiga, e a comparação entre duas datas
    // passa a misturar duas matemáticas diferentes.
    async recalcularTudo() {
      const rows = await dbAll('SELECT id, tipo, protocolo, fields_json FROM avaliacoes');
      let n = 0;
      for (const r of rows) {
        const campos = JSON.parse(r.fields_json || '{}');
        const computed = computeForTipo(r.tipo, campos, r.protocolo);
        await dbRun('UPDATE avaliacoes SET computed_json=? WHERE id=?',
          JSON.stringify(computed), r.id);
        n++;
      }
      return n;
    },

    // Última avaliação de cada tipo, para a tela do avaliando.
    async resumoPorTipo(avaliandoId) {
      const rows = await dbAll(
        `SELECT tipo, COUNT(*) AS n, MAX(data) AS ultima
         FROM avaliacoes WHERE avaliando_id=? GROUP BY tipo`, avaliandoId);
      const out = {};
      for (const r of rows) out[r.tipo] = { total: Number(r.n), ultima: r.ultima };
      return out;
    },
  };
}

module.exports = { criarServico, sanitizarCampos, normalizar };
