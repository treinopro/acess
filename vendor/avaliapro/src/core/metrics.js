'use strict';

// ─────────────────────────────────────────────────────────────────
// Métricas comparáveis por tipo de avaliação.
//
// Equivale ao `compareDefs` do TreinoPro (index.html:4262), mas
// ampliado. Lá cada tipo tem 2 ou 3 métricas e a perimetria — que é
// justamente onde a evolução aparece primeiro — compara só cintura,
// quadril e RCQ, ignorando os outros sete perímetros que o avaliador
// mediu.
//
// Campos de cada métrica:
//   path    caminho em fields.* ou computed.*
//   label   como aparece na tabela e no gráfico
//   unit    sufixo exibido
//   melhor  'menor' | 'maior' | null — direção que conta como progresso.
//           null significa "depende do objetivo" (peso, quadril): a
//           variação é mostrada em cor neutra em vez de verde/vermelho,
//           porque ganhar peso é bom para quem está em hipertrofia e
//           ruim para quem está em emagrecimento. Chutar a direção
//           colore errado metade dos casos.
//   destaque  entra no resumo curto do card
// ─────────────────────────────────────────────────────────────────

const { POSTURAL_VIEWS } = require('./fields');

const m = (path, label, unit, melhor, extra) =>
  Object.assign({ path, label, unit, melhor: melhor || null }, extra || {});

// ── Postural ─────────────────────────────────────────────────────
// Diferente dos outros tipos, os números da postural não estão em
// `fields`/`computed` da avaliação: moram em analises_posturais
// (medidas.vistas[]). O serviço de comparação anexa cada vista em
// `avaliacao.postural.<vista>` antes de ler as séries, e os paths
// abaixo apontam para lá. Todas são desvios em relação ao alinhamento
// de referência, então menor = mais próximo do alinhado ('menor').
// É métrica de TRIAGEM por foto, não laudo — a tela avisa isso.
const POSTURAL_FRONTAIS = [
  ['shoulderTilt', 'Desnível dos ombros', '°'],
  ['hipTilt', 'Desnível da pelve', '°'],
  ['trunkShiftPct', 'Deslocamento lateral do tronco', '%'],
  ['kneeLevel', 'Desnível dos joelhos', '°'],
  ['kneeMedialPct', 'Desvio medial do joelho', '%'],
];
const POSTURAL_LATERAIS = [
  ['forwardHeadPct', 'Cabeça–ombro (anteriorização)', '%'],
  ['cervicothoracicFlexion', 'Flexão cervicotorácica', '°'],
  ['trunkLean', 'Inclinação do tronco', '°'],
  ['kneeFlexion', 'Flexão do joelho', '°'],
  ['hipProjectionPct', 'Projeção lombo-pélvica', '%'],
];
// Poucas métricas viram destaque (cards de evolução e relatório);
// as demais aparecem na comparação completa.
const POSTURAL_DESTAQUE = new Set([
  'frontal.shoulderTilt', 'frontal.hipTilt',
  'lateral_dir.forwardHeadPct', 'lateral_esq.forwardHeadPct',
]);

function metricasPosturais() {
  const out = [];
  for (const [vista, rotulo] of POSTURAL_VIEWS) {
    const lista = vista === 'frontal' || vista === 'posterior'
      ? POSTURAL_FRONTAIS : POSTURAL_LATERAIS;
    for (const [chave, nome, unit] of lista) {
      out.push(m(`postural.${vista}.${chave}`, `${rotulo} · ${nome}`, unit, 'menor', {
        grupo: rotulo,
        destaque: POSTURAL_DESTAQUE.has(`${vista}.${chave}`),
      }));
    }
  }
  return out;
}

const METRICAS = {
  Antropometria: [
    m('fields.peso', 'Peso', ' kg', null, { destaque: true }),
    m('computed.imc', 'IMC', '', null, { destaque: true }),
  ],

  Adipometria: [
    m('computed.bf', '% Gordura', '%', 'menor', { destaque: true }),
    m('computed.massaGorda', 'Massa gorda', ' kg', 'menor', { destaque: true }),
    m('computed.massaMagra', 'Massa magra', ' kg', 'maior', { destaque: true }),
    m('fields.peso', 'Peso', ' kg', null),
    m('computed.imc', 'IMC', '', null),
    m('computed.somaDobras', 'Soma das dobras', ' mm', 'menor'),
    // Dobras individuais: é onde se vê que a gordura saiu do abdômen e
    // não da coxa, informação que a soma esconde.
    m('fields.peitoral', 'Dobra peitoral', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.triceps', 'Dobra tríceps', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.subescapular', 'Dobra subescapular', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.suprailiaca', 'Dobra suprailíaca', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.abdominal', 'Dobra abdominal', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.coxa', 'Dobra coxa', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.axilar', 'Dobra axilar', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.dobra1', 'Dobra 1', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.dobra2', 'Dobra 2', ' mm', 'menor', { grupo: 'Dobras' }),
    m('fields.dobra3', 'Dobra 3', ' mm', 'menor', { grupo: 'Dobras' }),
  ],

  Perimetria: [
    m('fields.cintura', 'Cintura', ' cm', 'menor', { destaque: true }),
    m('computed.rcq', 'RCQ', '', 'menor', { destaque: true }),
    m('fields.quadril', 'Quadril', ' cm', null),
    m('fields.torax', 'Tórax', ' cm', null),
    m('fields.pescoco', 'Pescoço', ' cm', null),
    m('fields.braco_d', 'Braço D', ' cm', null),
    m('fields.braco_e', 'Braço E', ' cm', null),
    m('fields.antebraco', 'Antebraço', ' cm', null),
    m('fields.coxa_d', 'Coxa D', ' cm', null),
    m('fields.coxa_e', 'Coxa E', ' cm', null),
    m('fields.panturrilha', 'Panturrilha', ' cm', null),
  ],

  'Bioimpedância': [
    m('computed.bf', '% Gordura', '%', 'menor', { destaque: true }),
    m('fields.peso', 'Peso', ' kg', null, { destaque: true }),
    m('computed.massaGorda', 'Massa gorda', ' kg', 'menor'),
    m('computed.massaMagra', 'Massa magra', ' kg', 'maior'),
  ],

  'Autoavaliação': [
    m('fields.peso', 'Peso', ' kg', null, { destaque: true }),
    m('fields.cintura', 'Cintura', ' cm', 'menor', { destaque: true }),
    m('fields.quadril', 'Quadril', ' cm', null),
    m('computed.rcq', 'RCQ', '', 'menor'),
    m('fields.bem', 'Bem-estar', '/10', 'maior', { destaque: true }),
  ],

  // Postural: ângulos e deslocamentos por vista (ver metricasPosturais).
  Postural: metricasPosturais(),

  // Par-Q, Anamnese e Funcional não têm métrica numérica contínua
  // comparável nesta tela.
  'Par-Q': [],
  Anamnese: [],
  Funcional: [],

  // Tempo de sustentação: mais é melhor. As razões têm alvo (≈1 entre
  // os lados, <1 flexão/extensão), então não têm direção fixa.
  'Resistência do tronco': [
    m('fields.prancha_frontal', 'Prancha frontal', ' s', 'maior', { destaque: true }),
    m('fields.prancha_lateral_d', 'Prancha lateral D', ' s', 'maior', { destaque: true }),
    m('fields.prancha_lateral_e', 'Prancha lateral E', ' s', 'maior', { destaque: true }),
    m('fields.sorensen', 'Sorensen (extensores)', ' s', 'maior', { destaque: true }),
    m('fields.flexao_tronco', 'Flexão de tronco (flexores)', ' s', 'maior', { destaque: true }),
    m('computed.somaTempos', 'Soma dos tempos', ' s', 'maior'),
    m('computed.razaoLateralDE', 'Razão prancha lateral D/E', '', null, { grupo: 'Razões' }),
    m('computed.razaoFlexExt', 'Razão flexores/extensores', '', null, { grupo: 'Razões' }),
    m('computed.razaoLateralDExt', 'Razão lateral D/extensores', '', null, { grupo: 'Razões' }),
    m('computed.razaoLateralEExt', 'Razão lateral E/extensores', '', null, { grupo: 'Razões' }),
  ],
};

// Assimetrias entre lado direito e esquerdo. Não existem no TreinoPro,
// que mede braço D e E mas nunca os confronta — e a diferença entre os
// lados é justamente o que motiva ajuste de treino.
const PARES_LATERAIS = {
  Perimetria: [
    { d: 'fields.braco_d', e: 'fields.braco_e', label: 'Braços', unit: ' cm' },
    { d: 'fields.coxa_d', e: 'fields.coxa_e', label: 'Coxas', unit: ' cm' },
  ],
  'Resistência do tronco': [
    { d: 'fields.prancha_lateral_d', e: 'fields.prancha_lateral_e', label: 'Pranchas laterais', unit: ' s' },
  ],
};

// Lê `fields.peso` / `computed.imc` de uma avaliação. Devolve null
// quando o campo não existe — diferente do TreinoPro, que devolve 0
// (index.html:4270) e por isso desenha uma queda de 82 kg para 0 no
// gráfico quando uma avaliação não tem o campo preenchido.
function valorEm(avaliacao, path) {
  const partes = path.split('.');
  let atual = avaliacao;
  for (const p of partes) {
    if (atual == null || typeof atual !== 'object') return null;
    atual = atual[p];
  }
  if (atual === '' || atual === null || atual === undefined) return null;
  const n = typeof atual === 'number' ? atual : parseFloat(String(atual).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function metricasDe(tipo) {
  return METRICAS[tipo] || [];
}

// Classifica uma variação como progresso, regressão ou neutra.
function direcao(delta, melhor) {
  if (!melhor || delta === 0 || delta == null) return 'neutro';
  if (melhor === 'menor') return delta < 0 ? 'bom' : 'ruim';
  return delta > 0 ? 'bom' : 'ruim';
}

module.exports = { METRICAS, PARES_LATERAIS, metricasDe, valorEm, direcao };
