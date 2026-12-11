'use strict';

const { TIPOS, camposDe, PROTOCOLOS_ADIPOMETRIA, TODAS_AS_DOBRAS } = require('./fields');

// ─────────────────────────────────────────────────────────────────
// Monta, a partir da definição de campos, o JSON Schema que o modelo
// de visão precisa devolver ao ler a foto de uma anotação.
//
// O schema é gerado de `core/fields.js`, não escrito à mão. Se um campo
// novo entrar no formulário, ele entra na leitura por foto no mesmo
// commit — sem isso os dois divergem em silêncio e o modelo passa a
// ignorar um campo que existe na tela.
//
// Cada campo volta como um objeto com três coisas, não só o número:
//
//   valor      o que foi lido, em texto (preserva "12,5" como escrito)
//   confianca  0 a 1 — quanto o modelo confia na própria leitura
//   trecho     o que está literalmente escrito no papel naquele ponto
//
// `trecho` é o que permite ao avaliador conferir sem precisar procurar
// na foto: a tela mostra "leu 12,5 de «Tríceps 12,5»" lado a lado.
// Sem isso, conferir a leitura dá tanto trabalho quanto digitar.
// ─────────────────────────────────────────────────────────────────

// Campo com valor + confiança + trecho de origem.
function campoSchema(descricao) {
  return {
    type: 'object',
    properties: {
      valor: { type: 'string', description: descricao },
      confianca: {
        type: 'number',
        description: 'De 0 a 1. Use abaixo de 0.5 quando o número estiver ' +
          'rasurado, ambíguo, cortado pela borda ou puder ser confundido ' +
          'com outro dígito (1/7, 0/6, 3/8).',
      },
      trecho: {
        type: 'string',
        description: 'O texto exatamente como aparece no papel neste ponto, ' +
          'incluindo o rótulo escrito à mão. Se não houver rótulo, descreva ' +
          'a posição (ex.: "terceira linha da coluna da direita").',
      },
    },
    required: ['valor', 'confianca'],
  };
}

function descricaoDoCampo(campo, tipo) {
  const partes = [campo.label];
  if (campo.unit) partes.push(`em ${campo.unit}`);
  if (campo.tipo === 'numero') {
    partes.push(`número entre ${campo.min} e ${campo.max}`);
    partes.push('use ponto ou vírgula como separador decimal, como estiver escrito');
  }
  if (campo.tipo === 'escolha') {
    partes.push(`um destes valores exatos: ${campo.opcoes.map(([v]) => v).join(', ')}`);
  }
  if (campo.fold) {
    partes.push('dobra cutânea medida com adipômetro');
  }
  if (tipo === 'Perimetria') {
    partes.push('circunferência medida com fita métrica');
  }
  return partes.join('; ');
}

// Constrói o schema completo para um tipo/protocolo.
function schemaPara(tipo, protocolo) {
  const def = TIPOS[tipo];
  if (!def || !def.extraivelPorFoto) return null;

  const campos = camposDe(tipo, protocolo);
  const properties = {};
  const ordem = [];

  for (const c of campos) {
    properties[c.id] = campoSchema(descricaoDoCampo(c, tipo));
    ordem.push(c.id);
    // Segunda medida da mesma dobra. Fichas de avaliação boas trazem as
    // duas leituras lado a lado justamente para conferir a repetição —
    // e é ela que alimenta o cálculo de variação.
    if (c.fold) {
      properties[c.id + '_2'] = campoSchema(
        `Segunda medida da ${c.label}, quando o papel trouxer duas leituras ` +
        'do mesmo ponto. Deixe fora se houver só uma.');
      ordem.push(c.id + '_2');
    }
  }

  return {
    type: 'object',
    properties: {
      campos: {
        type: 'object',
        description: 'Inclua APENAS os campos que estiverem realmente ' +
          'escritos na imagem. Campo em branco no papel deve ficar de fora ' +
          'do resultado — não invente, não estime, não repita valor de ' +
          'outro campo parecido.',
        properties,
        propertyOrdering: ordem,
      },
      data: {
        type: 'string',
        description: 'Data da avaliação no formato AAAA-MM-DD, se estiver ' +
          'escrita na folha. Deixe vazio se não estiver.',
      },
      nome: {
        type: 'string',
        description: 'Nome da pessoa avaliada, se estiver escrito. ' +
          'Serve só para conferir se a ficha é da pessoa certa.',
      },
      observacoes: {
        type: 'string',
        description: 'Anotações em texto livre que não couberem em nenhum ' +
          'campo (ex.: "estava inchada", "pós-treino", "adipômetro novo").',
      },
      legibilidade: {
        type: 'string',
        enum: ['boa', 'regular', 'ruim'],
        description: 'Qualidade geral da imagem e da letra. Use "ruim" ' +
          'quando a foto estiver tremida, escura, cortada ou a letra ' +
          'for difícil o bastante para que a conferência humana seja ' +
          'obrigatória campo a campo.',
      },
      alertas: {
        type: 'array',
        items: { type: 'string' },
        description: 'Problemas que o avaliador precisa saber: parte da ' +
          'ficha fora do enquadramento, rasura sobre um número, duas ' +
          'anotações conflitantes para o mesmo ponto, unidade diferente ' +
          'da esperada.',
      },
    },
    required: ['campos', 'legibilidade'],
    propertyOrdering: ['campos', 'data', 'nome', 'observacoes', 'legibilidade', 'alertas'],
  };
}

// Instrução enviada junto com a imagem.
function promptPara(tipo, protocolo, contexto = {}) {
  const def = TIPOS[tipo];
  const campos = camposDe(tipo, protocolo);

  const listaCampos = campos.map((c) => {
    const faixa = c.tipo === 'numero' ? ` (${c.unit}, entre ${c.min} e ${c.max})` : '';
    const opcoes = c.tipo === 'escolha'
      ? ` (valores aceitos: ${c.opcoes.map(([v]) => v).join(' | ')})`
      : '';
    return `- ${c.id}: ${c.label}${faixa}${opcoes}${c.fold ? ' [dobra cutânea, em mm]' : ''}`;
  }).join('\n');

  const linhas = [
    'Você está lendo a foto de uma ficha de avaliação física preenchida à ' +
    'mão por um profissional de educação física, em português do Brasil.',
    '',
    `Tipo da avaliação: ${def.label}.`,
  ];

  if (tipo === 'Adipometria' && protocolo) {
    const p = PROTOCOLOS_ADIPOMETRIA[protocolo];
    if (p) linhas.push(`Protocolo: ${p.label}. Pontos esperados: ${p.dobras.join(', ')}.`);
  }

  linhas.push(
    '',
    'Campos a extrair:',
    listaCampos,
    '',
    'Regras:',
    '1. Só devolva campo que esteja REALMENTE escrito na imagem. Campo em ' +
    'branco fica de fora. Nunca preencha por dedução, por média ou por ' +
    'semelhança com outro campo.',
    '2. Preserve o número como escrito, inclusive a vírgula decimal. ' +
    '"12,5" volta como "12,5", não como "12.5" nem como "125".',
    '3. Atenção à unidade. Dobra cutânea é em MILÍMETROS e fica tipicamente ' +
    'entre 3 e 40. Perímetro é em CENTÍMETROS e fica tipicamente entre 20 ' +
    'e 130. Se um número estiver fora da faixa do campo, devolva mesmo ' +
    'assim, mas com confiança baixa e um alerta.',
    '4. Cuidado com pontos que têm nome parecido: "coxa" pode ser dobra ' +
    '(mm) ou perímetro (cm) dependendo do tipo da avaliação. Use o tipo ' +
    'informado acima para decidir.',
    '5. Se o mesmo ponto tiver duas leituras (comum: o avaliador mede duas ' +
    'vezes para conferir), a primeira vai no campo e a segunda no campo ' +
    'com sufixo _2.',
    '6. Número rasurado, corrigido por cima ou ambíguo entre dois dígitos ' +
    'recebe confiança abaixo de 0.5 e entra em "alertas".',
    '7. Se a imagem não for uma ficha de avaliação física, devolva "campos" ' +
    'vazio, legibilidade "ruim" e explique em "alertas".',
  );

  if (contexto.nomeEsperado) {
    linhas.push(
      '',
      `Contexto: esta ficha deveria ser de "${contexto.nomeEsperado}". Se ` +
      'houver um nome escrito e ele for claramente de outra pessoa, ' +
      'registre isso em "alertas".');
  }
  if (contexto.sexo) {
    linhas.push(
      `Contexto: o avaliado é do sexo ${contexto.sexo === 'M' ? 'masculino' : 'feminino'}.`);
  }

  return linhas.join('\n');
}

// Valida o que voltou do modelo contra as faixas declaradas em
// core/fields.js. Um "peso: 850" que o modelo leu com confiança 0.9
// continua sendo absurdo, e é aqui que isso é pego — antes de a tela
// sugerir o valor ao avaliador.
function validar(tipo, protocolo, campos) {
  const defs = new Map();
  for (const c of camposDe(tipo, protocolo)) {
    defs.set(c.id, c);
    if (c.fold) defs.set(c.id + '_2', c);
  }

  const resultado = {};
  const problemas = [];

  for (const [id, bruto] of Object.entries(campos || {})) {
    const def = defs.get(id);
    if (!def) continue; // campo que não existe para este tipo é descartado

    const valorTexto = String(bruto?.valor ?? '').trim();
    if (!valorTexto) continue;

    const item = {
      valor: valorTexto,
      confianca: Number(bruto?.confianca ?? 0),
      trecho: bruto?.trecho || '',
      forcaConferencia: false,
      motivo: null,
    };

    if (def.tipo === 'numero') {
      const n = parseFloat(valorTexto.replace(',', '.'));
      if (!Number.isFinite(n)) {
        problemas.push(`${def.label}: "${valorTexto}" não é um número — descartado.`);
        continue;
      }
      item.numero = n;
      if (n < def.min || n > def.max) {
        item.forcaConferencia = true;
        item.motivo = `fora da faixa esperada (${def.min}–${def.max} ${def.unit})`;
        problemas.push(
          `${def.label}: ${valorTexto} ${def.unit} está fora da faixa ` +
          `${def.min}–${def.max}. Confira antes de aceitar.`);
      }
    } else if (def.tipo === 'escolha') {
      const aceitos = def.opcoes.map(([v]) => v);
      if (!aceitos.includes(valorTexto)) {
        // Tenta casar pelo rótulo ("Sim" → "sim") antes de descartar.
        const porRotulo = def.opcoes.find(
          ([, label]) => label.toLowerCase() === valorTexto.toLowerCase());
        if (porRotulo) {
          item.valor = porRotulo[0];
        } else {
          problemas.push(`${def.label}: "${valorTexto}" não é uma opção válida — descartado.`);
          continue;
        }
      }
    }

    // Confiança baixa sempre força conferência explícita na tela, mesmo
    // com o valor dentro da faixa.
    if (item.confianca < 0.6) {
      item.forcaConferencia = true;
      item.motivo = item.motivo || 'leitura com baixa confiança';
    }

    resultado[id] = item;
  }

  return { campos: resultado, problemas };
}

module.exports = {
  schemaPara, promptPara, validar, campoSchema,
  // reexportado por conveniência de quem monta a tela de conferência
  TODAS_AS_DOBRAS,
};
