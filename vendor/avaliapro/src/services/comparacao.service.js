'use strict';

const { metricasDe, PARES_LATERAIS, valorEm, direcao } = require('../core/metrics');
const { round1 } = require('../core/anthropometry');

// ─────────────────────────────────────────────────────────────────
// Comparação entre N avaliações selecionadas.
//
// O TreinoPro compara sempre as DUAS últimas do tipo, automaticamente
// (index.html:4240 — `var prev=all[all.length-2], curr=all[all.length-1]`).
// Não dá para escolher quais, nem comparar três ou mais, nem confrontar
// "antes do início" com "hoje" pulando o meio.
//
// Aqui a seleção é livre: escolhe-se quais avaliações entram e o
// serviço devolve, para cada métrica, a série completa (para o
// gráfico), o total do período e a variação entre pontos consecutivos.
// ─────────────────────────────────────────────────────────────────

// Variação percentual protegida contra divisão por zero. Um bem-estar
// que sai de 0 para 5 não tem "aumento de ∞%" — devolve null e a tela
// mostra só o valor absoluto.
function variacaoPct(de, para) {
  if (!de) return null;
  return Math.round(((para - de) / Math.abs(de)) * 1000) / 10;
}

function diasEntre(a, b) {
  const d1 = new Date(a + 'T00:00:00');
  const d2 = new Date(b + 'T00:00:00');
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return null;
  return Math.round((d2 - d1) / 86400000);
}

function lerJson(texto, padrao) {
  try { return JSON.parse(texto || ''); } catch (e) { return padrao; }
}

// Postural guarda os números em analises_posturais, não em
// fields/computed da avaliação (era por isso que a comparação postural
// saía vazia). Aqui cada vista analisada é anexada em
// `avaliacao.postural.<vista>` — o mesmo caminho que core/metrics.js
// declara para as métricas posturais — sem a `pose` (33 pontos por
// vista), que só serve para desenhar e engordaria a resposta.
async function anexarPosturais(dbAll, lista) {
  const posturais = lista.filter((a) => a.tipo === 'Postural');
  if (!posturais.length) return;
  const ids = posturais.map((a) => a.id);
  const rows = await dbAll(
    `SELECT avaliacao_id, protocolo_versao, medidas_json FROM analises_posturais
     WHERE avaliacao_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  const porId = new Map(rows.map((r) => [r.avaliacao_id, r]));
  for (const a of posturais) {
    const r = porId.get(a.id);
    a.semAnalise = !r;
    a.postural = {};
    if (!r) continue;
    a.protocoloAnalise = r.protocolo_versao;
    for (const v of lerJson(r.medidas_json, {}).vistas || []) {
      if (!v || !v.view) continue;
      const { pose, ...medidas } = v;
      a.postural[v.view] = medidas;
    }
  }
}

function criarServico({ dbAll }) {
  return {
    // `ids` são as avaliações escolhidas. Podem ser de tipos
    // diferentes — o resultado vem agrupado por tipo, porque comparar
    // uma perimetria com uma adipometria não faz sentido campo a campo.
    async comparar(ids, { avaliandoId } = {}) {
      if (!Array.isArray(ids) || !ids.length) {
        return { grupos: [], avaliacoes: [] };
      }
      const marcadores = ids.map(() => '?').join(',');
      const args = [...ids];
      let sql = `SELECT * FROM avaliacoes WHERE id IN (${marcadores})`;
      if (avaliandoId) { sql += ' AND avaliando_id=?'; args.push(avaliandoId); }
      sql += ' ORDER BY data ASC, created_at ASC';

      const rows = await dbAll(sql, ...args);
      const avaliacoes = rows.map((r) => ({
        id: r.id,
        tipo: r.tipo,
        protocolo: r.protocolo,
        data: r.data,
        origem: r.origem,
        fields: JSON.parse(r.fields_json || '{}'),
        computed: JSON.parse(r.computed_json || '{}'),
      }));
      await anexarPosturais(dbAll, avaliacoes);

      // Agrupa por tipo preservando a ordem cronológica.
      const porTipo = new Map();
      for (const a of avaliacoes) {
        if (!porTipo.has(a.tipo)) porTipo.set(a.tipo, []);
        porTipo.get(a.tipo).push(a);
      }

      const grupos = [];
      for (const [tipo, lista] of porTipo) {
        grupos.push(this.compararGrupo(tipo, lista));
      }
      return { grupos, avaliacoes };
    },

    compararGrupo(tipo, lista) {
      const datas = lista.map((a) => a.data);
      const metricas = [];

      for (const def of metricasDe(tipo)) {
        const serie = lista.map((a) => ({
          id: a.id,
          data: a.data,
          valor: valorEm(a, def.path),
        }));

        // Métrica que ninguém preencheu em nenhuma das avaliações
        // escolhidas não vira linha vazia na tabela.
        const preenchidos = serie.filter((p) => p.valor != null);
        if (!preenchidos.length) continue;

        const primeiro = preenchidos[0];
        const ultimo = preenchidos[preenchidos.length - 1];
        const delta = preenchidos.length > 1
          ? round1(ultimo.valor - primeiro.valor)
          : null;

        // Variação entre pontos consecutivos, para a coluna "desde a
        // anterior" — é o que responde "melhorou neste mês?", enquanto
        // o total responde "melhorou desde que começou?".
        const passos = [];
        for (let i = 1; i < preenchidos.length; i++) {
          const de = preenchidos[i - 1];
          const para = preenchidos[i];
          passos.push({
            de: de.data,
            para: para.data,
            delta: round1(para.valor - de.valor),
            pct: variacaoPct(de.valor, para.valor),
            dias: diasEntre(de.data, para.data),
          });
        }

        metricas.push({
          path: def.path,
          label: def.label,
          unit: def.unit,
          melhor: def.melhor,
          grupo: def.grupo || null,
          destaque: !!def.destaque,
          serie,
          primeiro: primeiro.valor,
          ultimo: ultimo.valor,
          delta,
          pct: preenchidos.length > 1 ? variacaoPct(primeiro.valor, ultimo.valor) : null,
          direcao: direcao(delta, def.melhor),
          dias: preenchidos.length > 1 ? diasEntre(primeiro.data, ultimo.data) : null,
          min: Math.min(...preenchidos.map((p) => p.valor)),
          max: Math.max(...preenchidos.map((p) => p.valor)),
        });
      }

      return {
        tipo,
        datas,
        avaliacoes: lista.map((a) => ({
          id: a.id, data: a.data, protocolo: a.protocolo, origem: a.origem,
          // Só Postural: avaliação sem análise (fotos ainda não
          // analisadas) e a versão do protocolo com que foi medida.
          semAnalise: !!a.semAnalise,
          protocoloAnalise: a.protocoloAnalise || null,
        })),
        metricas,
        assimetrias: this.assimetrias(tipo, lista),
        periodo: lista.length > 1
          ? { de: datas[0], ate: datas[datas.length - 1], dias: diasEntre(datas[0], datas[datas.length - 1]) }
          : null,
      };
    },

    // Diferença entre lado direito e esquerdo ao longo das avaliações.
    // Uma assimetria estável de 1 cm no braço é achado normal; uma que
    // cresce de 0,5 para 2,5 cm em três meses é sinal de compensação —
    // e só aparece olhando a série, não uma medida isolada.
    assimetrias(tipo, lista) {
      const pares = PARES_LATERAIS[tipo];
      if (!pares) return [];
      const out = [];
      for (const par of pares) {
        const serie = lista.map((a) => {
          const d = valorEm(a, par.d);
          const e = valorEm(a, par.e);
          return {
            data: a.data,
            direito: d,
            esquerdo: e,
            diferenca: d != null && e != null ? round1(d - e) : null,
          };
        }).filter((p) => p.diferenca != null);
        if (!serie.length) continue;

        const atual = serie[serie.length - 1];
        out.push({
          label: par.label,
          unit: par.unit,
          serie,
          atual: atual.diferenca,
          // O sinal diz o lado; para "cresceu ou diminuiu" o que
          // importa é o módulo.
          tendencia: serie.length > 1
            ? round1(Math.abs(atual.diferenca) - Math.abs(serie[0].diferenca))
            : null,
        });
      }
      return out;
    },

    // Série completa de uma métrica ao longo de TODAS as avaliações de
    // um tipo (não só as selecionadas) — é o gráfico de evolução da
    // tela do avaliando.
    async evolucao(avaliandoId, tipo) {
      const rows = await dbAll(
        `SELECT id, data, protocolo, fields_json, computed_json
         FROM avaliacoes WHERE avaliando_id=? AND tipo=?
         ORDER BY data ASC, created_at ASC`, avaliandoId, tipo);
      const lista = rows.map((r) => ({
        id: r.id,
        data: r.data,
        protocolo: r.protocolo,
        fields: JSON.parse(r.fields_json || '{}'),
        computed: JSON.parse(r.computed_json || '{}'),
        tipo,
      }));
      await anexarPosturais(dbAll, lista);
      if (!lista.length) return { tipo, metricas: [] };
      return this.compararGrupo(tipo, lista);
    },
  };
}

module.exports = { criarServico, variacaoPct, diasEntre, anexarPosturais };
