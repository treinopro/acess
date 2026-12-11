(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = definir();
  else raiz.AvaliaProProtocoloFotos = definir();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────────
  // Protocolo de captura das fotos posturais.
  //
  // Perspectiva, rotação do corpo e câmera inclinada mudam os ângulos
  // mais do que a maioria dos desvios que se quer medir. Por isso o
  // protocolo é texto versionado (VERSAO vai para o relatório) e é o
  // mesmo arquivo no navegador e nos testes do Node.
  // ─────────────────────────────────────────────────────────────────

  var VERSAO = 'AP-FOTOS-1.0';

  // Ordem de captura: o avaliado gira 90° de cada vez sobre a mesma
  // marca no chão, sem mexer na câmera.
  var ORDEM = ['frontal', 'lateral_dir', 'posterior', 'lateral_esq'];

  var PREPARO = [
    {
      titulo: 'Local',
      itens: [
        'Fundo liso e claro, sem objetos, portas ou quadros atrás do avaliado.',
        'Piso plano. Marque no chão (fita) onde ficam os pés e onde fica a câmera.',
        'Luz uniforme vinda da frente ou do teto. Sem janela ou lâmpada forte atrás do avaliado (contraluz).',
      ],
    },
    {
      titulo: 'Câmera',
      itens: [
        'Tripé ou apoio fixo; não fotografe segurando o celular na mão.',
        'Distância de 2,5 a 3 m entre a lente e o avaliado.',
        'Lente na altura do quadril do avaliado (mais ou menos metade da altura dele).',
        'Câmera aprumada: sem inclinar para cima, para baixo ou para os lados (use o nível da tela).',
        'Celular na vertical, sem zoom. Corpo inteiro no quadro, com folga acima da cabeça e abaixo dos pés.',
        'Mesma distância, altura e enquadramento nas quatro vistas e nas reavaliações.',
      ],
    },
    {
      titulo: 'Avaliado',
      itens: [
        'Roupa justa e curta (top e short, ou sunga/biquíni). Ombros, quadril, joelhos e tornozelos à mostra.',
        'Descalço. Cabelo preso, com orelhas e nuca visíveis. Sem relógio, boné ou acessórios.',
        'Pés paralelos sobre a marca, na mesma abertura em todas as vistas, com o peso igual nas duas pernas.',
        'Braços relaxados ao lado do corpo, olhar ao horizonte, respiração normal.',
        'Postura habitual: não peça para "ficar reto" nem corrija a posição antes da foto.',
      ],
    },
  ];

  var VISTAS = {
    frontal: {
      titulo: 'Frontal',
      instrucao: 'Vista frontal — de frente para a câmera, pés paralelos sobre a marca, braços relaxados ao lado do corpo, olhar ao horizonte.',
      conferir: 'Nariz, umbigo e o meio entre os pés alinhados com o centro da foto; os dois ombros e os dois pés aparecem por inteiro.',
    },
    lateral_dir: {
      titulo: 'Perfil direito',
      instrucao: 'Perfil direito — gire 90° sobre a marca, com o lado direito voltado para a câmera; braços relaxados, olhar ao horizonte.',
      conferir: 'Corpo de lado de verdade: o ombro de trás fica escondido atrás do da frente e os pés não aparecem um à frente do outro.',
    },
    posterior: {
      titulo: 'Posterior',
      instrucao: 'Vista posterior — de costas para a câmera, pés paralelos sobre a marca, braços relaxados, cabelo preso.',
      conferir: 'Coluna e nuca visíveis do pescoço à cintura; a vertical da foto passa no meio entre os calcanhares.',
    },
    lateral_esq: {
      titulo: 'Perfil esquerdo',
      instrucao: 'Perfil esquerdo — gire mais 180°, com o lado esquerdo voltado para a câmera; braços relaxados, olhar ao horizonte.',
      conferir: 'Mesmos cuidados do perfil direito: só um ombro visível e pés lado a lado.',
    },
  };

  // O que torna a foto imprópria para medir. Melhor refazer do que
  // medir: o número sai com cara de precisão mesmo quando não tem.
  var INVALIDA = [
    'Corpo cortado (cabeça, mãos ou pés fora do quadro).',
    'Câmera inclinada ou em altura diferente da combinada.',
    'Avaliado fora da marca, girado ou apoiado em uma perna só.',
    'Roupa larga cobrindo quadril, joelhos ou ombros.',
    'Contraluz, sombra forte ou foto escura.',
    'Foto tremida ou avaliado se mexendo.',
    'Zoom, distância ou enquadramento diferente entre as vistas.',
    'Foto de tela (print) ou foto já editada/recortada.',
  ];

  function instrucaoDaVista(chave) {
    return VISTAS[chave] ? VISTAS[chave].instrucao : '';
  }

  function conferirDaVista(chave) {
    return VISTAS[chave] ? VISTAS[chave].conferir : '';
  }

  // Resumo de uma linha, para o relatório.
  function resumo() {
    return 'Fotos pelo protocolo ' + VERSAO + ': câmera fixa e aprumada a 2,5–3 m, ' +
      'lente na altura do quadril, sem zoom, fundo liso, roupa justa, descalço, ' +
      'pés paralelos sobre a mesma marca, postura habitual; vistas na ordem ' +
      ORDEM.map(function (k) { return VISTAS[k].titulo.toLowerCase(); }).join(', ') + '.';
  }

  return {
    VERSAO: VERSAO, ORDEM: ORDEM, PREPARO: PREPARO, VISTAS: VISTAS, INVALIDA: INVALIDA,
    instrucaoDaVista: instrucaoDaVista, conferirDaVista: conferirDaVista, resumo: resumo,
  };
}));
