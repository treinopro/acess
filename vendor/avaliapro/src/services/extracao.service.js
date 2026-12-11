'use strict';

const crypto = require('crypto');
const { schemaPara, promptPara, validar } = require('../core/extraction-schema');
const { TIPOS } = require('../core/fields');

// ─────────────────────────────────────────────────────────────────
// Leitura das anotações por foto (item 1 do pedido).
//
// Fluxo: foto da ficha → Gemini com saída estruturada → validação
// contra as faixas de cada campo → PROPOSTA. A proposta nunca vira
// avaliação sozinha: ela vai para a tela de conferência e só grava
// depois que o avaliador confirma.
//
// Isso é deliberado e não é excesso de zelo. O pedido foi "restando
// pra mim apenas conferir ou complementar" — conferir pressupõe ver o
// que foi lido antes de virar registro. Um %G calculado sobre uma
// dobra lida errada não avisa que está errado: ele só sai um pouco
// diferente, e vira histórico.
//
// A tabela `extracoes` guarda o que o modelo propôs E o que o humano
// aceitou. É o que responde "de onde veio esse 12,4?" seis meses
// depois, e o que permite ver se a leitura está piorando.
// ─────────────────────────────────────────────────────────────────

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

// Sem chave o app funciona inteiro, só que a leitura por foto fica
// desligada e o botão aparece explicando o porquê. Nunca falha em
// silêncio nem finge que leu.
function chaveConfigurada() {
  return !!(process.env.GEMINI_API_KEY || '').trim();
}

function modelo() {
  return process.env.GEMINI_MODEL || 'gemini-2.0-flash';
}

async function chamarGemini({ imagens, prompt, schema, timeoutMs = 60000 }) {
  const chave = (process.env.GEMINI_API_KEY || '').trim();
  const url = `${ENDPOINT}/${modelo()}:generateContent?key=${encodeURIComponent(chave)}`;

  const parts = [{ text: prompt }];
  for (const img of imagens) {
    parts.push({ inline_data: { mime_type: img.mime, data: img.base64 } });
  }

  const corpo = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      // Temperatura zero: transcrever número de ficha não é tarefa
      // criativa, e variar a saída entre duas leituras da mesma foto
      // destruiria a confiança no recurso.
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
    // A ficha pode conter relato de saúde ("hipertensão", "cirurgia no
    // joelho"). Os filtros padrão às vezes barram conteúdo médico, e
    // uma leitura bloqueada por isso seria um erro sem explicação.
    safetySettings: [
      'HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH',
      'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT',
    ].map((category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' })),
  };

  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: controlador.signal,
    });

    if (!resp.ok) {
      const texto = await resp.text().catch(() => '');
      let detalhe = texto.slice(0, 400);
      try {
        const j = JSON.parse(texto);
        if (j?.error?.message) detalhe = j.error.message;
      } catch { /* mantém o texto cru */ }
      const e = new Error(`Gemini respondeu ${resp.status}: ${detalhe}`);
      e.status = resp.status === 429 ? 429 : 502;
      throw e;
    }

    const json = await resp.json();
    const candidato = json?.candidates?.[0];
    if (!candidato) {
      const bloqueio = json?.promptFeedback?.blockReason;
      const e = new Error(bloqueio
        ? `A imagem foi bloqueada pelo filtro do modelo (${bloqueio}).`
        : 'O modelo não devolveu resultado.');
      e.status = 502;
      throw e;
    }
    if (candidato.finishReason && candidato.finishReason !== 'STOP') {
      const e = new Error(
        `Leitura interrompida pelo modelo (${candidato.finishReason}). ` +
        'Tente uma foto com menos texto ou recorte só a parte da ficha.');
      e.status = 502;
      throw e;
    }

    const texto = (candidato.content?.parts || [])
      .map((p) => p.text || '').join('').trim();
    if (!texto) {
      const e = new Error('O modelo devolveu resposta vazia.');
      e.status = 502;
      throw e;
    }
    try {
      return JSON.parse(texto);
    } catch {
      const e = new Error('O modelo devolveu um JSON inválido.');
      e.status = 502;
      throw e;
    }
  } catch (e) {
    if (e.name === 'AbortError') {
      const err = new Error(
        `A leitura passou de ${Math.round(timeoutMs / 1000)}s e foi cancelada. ` +
        'Verifique a conexão e tente de novo.');
      err.status = 504;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function criarServico({ dbGet, dbAll, dbRun, midia }) {
  return {
    disponivel: chaveConfigurada,
    modelo,

    // Motivo legível para a tela quando o recurso está desligado.
    indisponivelPorque() {
      if (chaveConfigurada()) return null;
      return 'A leitura por foto precisa de uma chave do Google AI Studio. ' +
        'Pegue uma gratuita em aistudio.google.com/apikey e coloque em ' +
        'GEMINI_API_KEY no arquivo .env, depois reinicie o app.';
    },

    // `imagens`: [{ mime, dados(Buffer) }]. Devolve a PROPOSTA, sem
    // gravar avaliação nenhuma.
    async extrair({ tipo, protocolo, imagens, contexto = {}, avaliacaoId = null }) {
      if (!chaveConfigurada()) {
        const e = new Error(this.indisponivelPorque());
        e.status = 503;
        throw e;
      }
      const def = TIPOS[tipo];
      if (!def || !def.extraivelPorFoto) {
        const e = new Error(`${tipo} não é lido a partir de foto de anotação.`);
        e.status = 400;
        throw e;
      }
      if (!imagens || !imagens.length) {
        const e = new Error('Nenhuma imagem enviada.');
        e.status = 400;
        throw e;
      }

      const proto = tipo === 'Adipometria'
        ? (protocolo || TIPOS.Adipometria.protocoloPadrao) : null;
      const schema = schemaPara(tipo, proto);
      const prompt = promptPara(tipo, proto, contexto);

      const id = crypto.randomUUID();
      const inicio = Date.now();

      let bruto;
      try {
        bruto = await chamarGemini({
          imagens: imagens.map((i) => ({
            mime: i.mime,
            base64: i.dados.toString('base64'),
          })),
          prompt,
          schema,
        });
      } catch (e) {
        // A falha também é registrada: sem isso não há como saber
        // depois que a leitura andou falhando.
        await dbRun(
          `INSERT INTO extracoes (id, avaliacao_id, tipo, protocolo, modelo,
             status, campos_json, erro, ms)
           VALUES (?,?,?,?,?,'erro','{}',?,?)`,
          id, avaliacaoId, tipo, proto, modelo(), e.message, Date.now() - inicio);
        throw e;
      }

      const { campos, problemas } = validar(tipo, proto, bruto.campos);
      const alertas = []
        .concat(Array.isArray(bruto.alertas) ? bruto.alertas : [])
        .concat(problemas);

      // Legibilidade ruim manda conferir tudo, independentemente da
      // confiança que o modelo declarou campo a campo — quando a foto
      // está ruim, a autoavaliação do modelo também fica menos confiável.
      if (bruto.legibilidade === 'ruim') {
        for (const c of Object.values(campos)) {
          c.forcaConferencia = true;
          c.motivo = c.motivo || 'imagem de leitura difícil';
        }
      }

      const proposta = {
        id,
        tipo,
        protocolo: proto,
        modelo: modelo(),
        campos,
        data: (bruto.data || '').trim() || null,
        nome: (bruto.nome || '').trim() || null,
        observacoes: (bruto.observacoes || '').trim() || null,
        legibilidade: bruto.legibilidade || 'regular',
        alertas,
        totalLidos: Object.keys(campos).length,
        precisamConferencia: Object.values(campos).filter((c) => c.forcaConferencia).length,
        ms: Date.now() - inicio,
      };

      await dbRun(
        `INSERT INTO extracoes (id, avaliacao_id, tipo, protocolo, modelo,
           status, campos_json, ms)
         VALUES (?,?,?,?,?,'proposto',?,?)`,
        id, avaliacaoId, tipo, proto, modelo(),
        JSON.stringify(proposta), proposta.ms);

      return proposta;
    },

    // Registra o desfecho da conferência humana. `aceitos` são os
    // valores que ficaram de fato — que podem ser diferentes do que o
    // modelo propôs, e é essa diferença que interessa medir.
    async registrarDecisao(extracaoId, { status, aceitos, avaliacaoId, midiaId }) {
      await dbRun(
        `UPDATE extracoes SET status=?, aceito_json=?, avaliacao_id=COALESCE(?,avaliacao_id),
           midia_id=COALESCE(?,midia_id), decidido_em=datetime('now') WHERE id=?`,
        status, aceitos ? JSON.stringify(aceitos) : null,
        avaliacaoId || null, midiaId || null, extracaoId);
    },

    async buscar(id) {
      const row = await dbGet('SELECT * FROM extracoes WHERE id=?', id);
      if (!row) return null;
      return {
        ...row,
        campos: JSON.parse(row.campos_json || '{}'),
        aceito: row.aceito_json ? JSON.parse(row.aceito_json) : null,
      };
    },

    // Taxa de aproveitamento da leitura — quanto do que o modelo propôs
    // sobreviveu à conferência. Serve para responder com dado, e não
    // com impressão, se o recurso está ajudando.
    async estatisticas() {
      const linhas = await dbAll(
        `SELECT status, COUNT(*) AS n, AVG(ms) AS ms_medio
         FROM extracoes GROUP BY status`);
      const porStatus = {};
      for (const l of linhas) {
        porStatus[l.status] = { total: Number(l.n), msMedio: Math.round(Number(l.ms_medio) || 0) };
      }

      const aceitas = await dbAll(
        `SELECT campos_json, aceito_json FROM extracoes
         WHERE status='aceito' AND aceito_json IS NOT NULL
         ORDER BY decidido_em DESC LIMIT 200`);
      let propostos = 0;
      let mantidos = 0;
      let corrigidos = 0;
      for (const a of aceitas) {
        const p = JSON.parse(a.campos_json || '{}').campos || {};
        const f = JSON.parse(a.aceito_json || '{}');
        for (const [id, item] of Object.entries(p)) {
          propostos++;
          const final = f[id];
          if (final === undefined) continue;      // avaliador removeu
          if (String(final) === String(item.valor)) mantidos++;
          else corrigidos++;
        }
      }
      return {
        porStatus,
        campos: {
          propostos, mantidos, corrigidos,
          descartados: propostos - mantidos - corrigidos,
          aproveitamento: propostos ? Math.round((mantidos / propostos) * 1000) / 10 : null,
        },
      };
    },
  };
}

module.exports = { criarServico, chaveConfigurada, chamarGemini };
