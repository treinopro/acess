'use strict';

// ─────────────────────────────────────────────────────────────────
// Definição declarativa dos campos de cada tipo de avaliação.
//
// No TreinoPro esta informação existe três vezes: no HTML do
// formulário (`avalFields`), na coleta (`avalCollect`) e implícita nas
// fórmulas (`computeForTipo`). Renomear um campo exigia acertar os três
// e torcer.
//
// Aqui existe uma vez só, e é dela que saem:
//   • o formulário na tela
//   • a validação no servidor
//   • o JSON Schema mandado ao Gemini na leitura por foto
//   • os rótulos do PDF e da comparação
//
// Isso importa especialmente para a leitura por foto: o modelo precisa
// saber o nome exato, a unidade e a faixa plausível de cada campo para
// não confundir "coxa 58,0 cm" (perimetria) com "coxa 18,0 mm" (dobra).
// A faixa `min`/`max` não é decoração — é o que rejeita leitura
// absurda antes de chegar na tela de conferência.
// ─────────────────────────────────────────────────────────────────

const RESISTENCIA = require('./resistencia');

const PARQ_QUESTIONS = [
  ['cardiaco', 'Algum médico já disse que você possui um problema cardíaco e recomendou atividade física apenas sob supervisão médica?'],
  ['dorPeitoAtividade', 'Você sente dor no peito ao praticar atividade física?'],
  ['dorPeitoRepouso', 'No último mês, sentiu dor no peito mesmo sem estar praticando atividade física?'],
  ['equilibrio', 'Você perde o equilíbrio por tontura ou já perdeu a consciência?'],
  ['ossosArticulacoes', 'Tem algum problema ósseo ou articular que possa ser agravado por atividade física?'],
  ['medicamento', 'Toma atualmente algum medicamento para pressão arterial ou problema cardíaco?'],
  ['outroMotivo', 'Conhece algum outro motivo pelo qual não deveria praticar atividade física sem orientação médica?'],
];

const POSTURAL_VIEWS = [
  ['frontal', 'Frontal'],
  ['posterior', 'Posterior'],
  ['lateral_dir', 'Perfil Direito'],
  ['lateral_esq', 'Perfil Esquerdo'],
];

// Atalhos para não repetir a mesma definição dezenas de vezes.
const num = (id, label, unit, min, max, extra) =>
  Object.assign({ id, label, tipo: 'numero', unit, min, max, step: 0.1 }, extra || {});

// Dobra cutânea. `fold: true` marca que o campo aceita uma segunda
// medida do mesmo ponto (`<id>_2`) para o cálculo de variação — ver
// core/anthropometry.js.
const fold = (id, label, extra) =>
  Object.assign(num(id, label, 'mm', 1, 80), { fold: true }, extra || {});

const perim = (id, label) => num(id, label, 'cm', 10, 200);

const texto = (id, label, extra) =>
  Object.assign({ id, label, tipo: 'texto', linhas: 2 }, extra || {});

const escolha = (id, label, opcoes, extra) =>
  Object.assign({ id, label, tipo: 'escolha', opcoes }, extra || {});

// Campos comuns a vários tipos, definidos uma vez.
const PESO = num('peso', 'Peso', 'kg', 20, 300);
const ALTURA = num('altura', 'Altura', 'cm', 100, 250);
const SEXO = escolha('sexo', 'Sexo', [['F', 'Feminino'], ['M', 'Masculino']]);
const IDADE = Object.assign(num('idade', 'Idade', 'anos', 5, 100), { step: 1 });

// As dobras dos protocolos de 3 pontos mudam de ponto anatômico
// conforme o sexo (Jackson & Pollock). O rótulo é resolvido em tempo de
// renderização por `rotuloDobra()`, mas o id no banco é sempre o mesmo
// — é o que mantém compatibilidade com os registros vindos do TreinoPro.
const DOBRAS_3 = {
  dobra1: { M: 'Peitoral', F: 'Tríceps' },
  dobra2: { M: 'Abdominal', F: 'Suprailíaca' },
  dobra3: { M: 'Coxa', F: 'Coxa' },
};

function rotuloDobra(id, sexo) {
  const m = DOBRAS_3[id];
  if (!m) return null;
  return `Dobra ${m[sexo === 'M' ? 'M' : 'F']}`;
}

// ── protocolos de adipometria ────────────────────────────────────
const PROTOCOLOS_ADIPOMETRIA = {
  '3dobras': {
    label: 'Jackson & Pollock — 3 dobras',
    dobras: ['dobra1', 'dobra2', 'dobra3'],
  },
  '5dobras': {
    label: 'Jackson & Pollock — 5 dobras',
    dobras: ['peitoral', 'abdominal', 'coxa', 'suprailiaca', 'axilar'],
  },
  '7dobras': {
    label: 'Jackson & Pollock — 7 dobras',
    dobras: ['peitoral', 'triceps', 'subescapular', 'suprailiaca', 'abdominal', 'coxa', 'axilar'],
  },
};

const ROTULOS_DOBRA = {
  peitoral: 'Peitoral',
  triceps: 'Tríceps',
  subescapular: 'Subescapular',
  suprailiaca: 'Suprailíaca',
  abdominal: 'Abdominal',
  coxa: 'Coxa',
  axilar: 'Axilar (média axilar)',
};

// Todos os ids de dobra que existem em qualquer protocolo. Usado pela
// coleta e pelas badges de variação.
const TODAS_AS_DOBRAS = [
  'dobra1', 'dobra2', 'dobra3',
  'peitoral', 'abdominal', 'coxa', 'suprailiaca', 'axilar', 'triceps', 'subescapular',
];

// ── definição por tipo ───────────────────────────────────────────
const TIPOS = {
  Antropometria: {
    label: 'Antropometria',
    icone: '⚖️',
    descricao: 'Peso e altura, com IMC calculado.',
    extraivelPorFoto: true,
    campos: () => [PESO, ALTURA],
  },

  Adipometria: {
    label: 'Adipometria',
    icone: '📏',
    descricao: 'Dobras cutâneas (Jackson & Pollock) com percentual de gordura por Siri.',
    extraivelPorFoto: true,
    protocolos: PROTOCOLOS_ADIPOMETRIA,
    protocoloPadrao: '7dobras',
    campos: (protocolo, sexo) => {
      const proto = PROTOCOLOS_ADIPOMETRIA[protocolo] || PROTOCOLOS_ADIPOMETRIA['7dobras'];
      return [SEXO, IDADE, PESO, ALTURA].concat(
        proto.dobras.map((id) => fold(id, rotuloDobra(id, sexo) || ROTULOS_DOBRA[id] || id))
      );
    },
  },

  Perimetria: {
    label: 'Perimetria',
    icone: '📐',
    descricao: 'Circunferências corporais, com relação cintura-quadril.',
    extraivelPorFoto: true,
    campos: () => [
      perim('cintura', 'Cintura'),
      perim('quadril', 'Quadril'),
      perim('pescoco', 'Pescoço'),
      perim('braco_d', 'Braço D'),
      perim('braco_e', 'Braço E'),
      perim('antebraco', 'Antebraço'),
      perim('torax', 'Tórax'),
      perim('coxa_d', 'Coxa D'),
      perim('coxa_e', 'Coxa E'),
      perim('panturrilha', 'Panturrilha'),
    ],
  },

  'Bioimpedância': {
    label: 'Bioimpedância',
    icone: '⚡',
    descricao: 'Percentual de gordura lido direto do aparelho.',
    extraivelPorFoto: true,
    campos: () => [PESO, num('gordura', '% Gordura (do aparelho)', '%', 1, 70)],
  },

  'Autoavaliação': {
    label: 'Autoavaliação',
    icone: '📝',
    descricao: 'Medidas informadas pelo próprio avaliado.',
    extraivelPorFoto: true,
    campos: () => [
      PESO,
      perim('cintura', 'Cintura'),
      perim('quadril', 'Quadril'),
      Object.assign(num('bem', 'Bem-estar', '/10', 0, 10), { step: 1 }),
    ],
  },

  'Par-Q': {
    label: 'Par-Q',
    icone: '🩺',
    descricao: 'Questionário de prontidão para atividade física (7 perguntas).',
    extraivelPorFoto: true,
    campos: () =>
      PARQ_QUESTIONS.map(([id, pergunta]) =>
        escolha(id, pergunta, [['nao', 'Não'], ['sim', 'Sim']], { padrao: 'nao' })
      ).concat([texto('observacoes', 'Observações (opcional)', { linhas: 3 })]),
  },

  Anamnese: {
    label: 'Anamnese',
    icone: '📋',
    descricao: 'Histórico de saúde, hábitos e restrições.',
    extraivelPorFoto: true,
    campos: () => [
      texto('historico', 'Histórico de doenças (diabetes, hipertensão, cardiopatia, asma, etc.)'),
      texto('cirurgias', 'Cirurgias anteriores'),
      texto('medicamentos', 'Medicamentos em uso'),
      texto('lesoes', 'Lesões / dores articulares atuais'),
      escolha('atividadeAtual', 'Nível de atividade atual',
        ['Sedentário', 'Levemente ativo', 'Moderadamente ativo', 'Muito ativo'].map((o) => [o, o])),
      escolha('fumante', 'Fumante?', [['Não', 'Não'], ['Sim', 'Sim']], { padrao: 'Não' }),
      escolha('alcool', 'Consumo de álcool',
        ['Nunca', 'Socialmente', 'Frequentemente'].map((o) => [o, o])),
      escolha('sono', 'Qualidade do sono', ['Boa', 'Regular', 'Ruim'].map((o) => [o, o])),
      texto('observacoes', 'Observações gerais', { linhas: 3 }),
    ],
  },

  Postural: {
    label: 'Postural',
    icone: '🧍',
    descricao: 'Quatro vistas fotográficas com análise de alinhamento.',
    // Postural não sai de foto de anotação — sai de foto do avaliado,
    // que é outro fluxo inteiro (MediaPipe). Marcar como false evita
    // oferecer o botão de leitura onde ele não faz sentido.
    extraivelPorFoto: false,
    vistas: POSTURAL_VIEWS,
    campos: () => [texto('observacoes', 'Observações posturais (desvios, assimetrias, encurtamentos)', { linhas: 4 })],
  },

  Funcional: {
    label: 'Funcional',
    icone: '🎥',
    descricao: 'Seis testes de movimento em vídeo, analisados quadro a quadro.',
    extraivelPorFoto: false,
    campos: () => [texto('observacoes', 'Observações do avaliador', { linhas: 4 })],
  },

  // Bateria de McGill: tempo de sustentação em segundos, com cronômetro
  // no formulário. Ver core/resistencia.js para as razões calculadas.
  'Resistência do tronco': {
    label: 'Resistência do tronco',
    icone: '⏱️',
    descricao: 'Prancha frontal, pranchas laterais, Sorensen e flexão de tronco, em segundos.',
    extraivelPorFoto: false,
    protocoloVersao: RESISTENCIA.PROTOCOLO,
    campos: () => RESISTENCIA.TESTES.flatMap((t) => [
      num(t.id, t.label, 's', 1, 900, { step: 1, cronometro: true, ajuda: t.instrucao }),
      escolha(t.id + '_motivo', 'Motivo da parada — ' + t.label, RESISTENCIA.MOTIVOS),
    ]).concat([texto('observacoes', 'Observações do avaliador', { linhas: 3 })]),
  },
};

const TIPOS_LISTA = Object.keys(TIPOS);

// Tipos cujos dados podem ser lidos de uma foto de anotação.
const TIPOS_EXTRAIVEIS = TIPOS_LISTA.filter((t) => TIPOS[t].extraivelPorFoto);

// Resolve a lista de campos de um tipo, já considerando protocolo e
// sexo (que mudam quais dobras aparecem e como se chamam).
function camposDe(tipo, protocolo, sexo) {
  const def = TIPOS[tipo];
  if (!def) return [];
  return def.campos(protocolo, sexo);
}

// Todos os ids aceitos para um tipo, incluindo as segundas medidas das
// dobras. É o filtro que o servidor aplica antes de gravar: campo que
// não está aqui não entra no banco.
function idsAceitos(tipo, protocolo) {
  const def = TIPOS[tipo];
  if (!def) return [];
  // Para adipometria aceitamos os ids de TODOS os protocolos: trocar de
  // 7 para 3 dobras não deve apagar o que já foi medido, e registros
  // importados do TreinoPro podem trazer dobras de outro protocolo.
  if (tipo === 'Adipometria') {
    return ['sexo', 'idade', 'peso', 'altura']
      .concat(TODAS_AS_DOBRAS)
      .concat(TODAS_AS_DOBRAS.map((id) => id + '_2'));
  }
  return def.campos(protocolo).map((c) => c.id);
}

module.exports = {
  TIPOS,
  TIPOS_LISTA,
  TIPOS_EXTRAIVEIS,
  PARQ_QUESTIONS,
  POSTURAL_VIEWS,
  PROTOCOLOS_ADIPOMETRIA,
  TODAS_AS_DOBRAS,
  ROTULOS_DOBRA,
  DOBRAS_3,
  rotuloDobra,
  camposDe,
  idsAceitos,
};
