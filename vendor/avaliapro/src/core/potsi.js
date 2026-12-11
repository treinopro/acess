(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = definir();
  else raiz.AvaliaProPotsi = definir();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────────
  // POTSI — Posterior Trunk Symmetry Index (Suzuki et al., 1999).
  //
  // Soma de seis índices medidos na foto de costas, todos em % da
  // altura do tronco (C7 → fenda interglútea):
  //   FAI-C7  desvio lateral de C7 em relação à vertical da fenda glútea
  //   FAI-A   diferença das distâncias das pregas axilares à vertical
  //   FAI-T   diferença das distâncias da cintura (triângulos de Tales)
  //   HDI-S   diferença de altura dos acrômios
  //   HDI-A   diferença de altura das pregas axilares
  //   HDI-T   diferença de altura da cintura
  // 0 = tronco simétrico; quanto maior, maior a assimetria.
  //
  // ATENÇÃO — esta é uma implementação a partir da DEFINIÇÃO publicada
  // (seis índices, soma, % da altura do tronco). A normalização exata e
  // a escolha dos pontos variam entre softwares; por isso o número aqui
  // pode não bater com o de outro aplicativo para a mesma foto. Valide
  // com casos conhecidos antes de comparar com literatura.
  //
  // É índice de triagem de simetria, não diagnóstico, e correlaciona de
  // forma fraca a moderada com o ângulo de Cobb.
  // ─────────────────────────────────────────────────────────────────

  // Limiar de triagem usado na literatura (≈27,5–28,1). Acima disso a
  // tela recomenda avaliação profissional — nunca "tem escoliose".
  var LIMIAR_TRIAGEM = 27.5;

  var PONTOS = ['c7', 'gluteo', 'acromioE', 'acromioD', 'axilaE', 'axilaD', 'cinturaE', 'cinturaD'];

  function arred(n) { return Math.round(n * 10) / 10; }

  function valido(p) {
    return p && isFinite(p.x) && isFinite(p.y);
  }

  // pts: { c7, gluteo, acromioE, acromioD, axilaE, axilaD, cinturaE, cinturaD }
  // cada um { x, y } em qualquer unidade (px ou normalizado), y cresce
  // para baixo, E/D = esquerda/direita DA IMAGEM (a razão não muda).
  // Retorna null se faltar ponto ou a altura do tronco for ~0.
  function calcular(pts) {
    if (!pts) return null;
    for (var i = 0; i < PONTOS.length; i++) if (!valido(pts[PONTOS[i]])) return null;

    var H = Math.abs(pts.gluteo.y - pts.c7.y);
    if (H < 1e-9) return null;
    var xRef = pts.gluteo.x;
    var pct = function (v) { return Math.abs(v) / H * 100; };

    var partes = {
      faiC7: pct(pts.c7.x - xRef),
      faiA: pct(Math.abs(pts.axilaE.x - xRef) - Math.abs(pts.axilaD.x - xRef)),
      faiT: pct(Math.abs(pts.cinturaE.x - xRef) - Math.abs(pts.cinturaD.x - xRef)),
      hdiS: pct(pts.acromioE.y - pts.acromioD.y),
      hdiA: pct(pts.axilaE.y - pts.axilaD.y),
      hdiT: pct(pts.cinturaE.y - pts.cinturaD.y),
    };
    var total = partes.faiC7 + partes.faiA + partes.faiT + partes.hdiS + partes.hdiA + partes.hdiT;

    return {
      total: arred(total),
      partes: {
        faiC7: arred(partes.faiC7), faiA: arred(partes.faiA), faiT: arred(partes.faiT),
        hdiS: arred(partes.hdiS), hdiA: arred(partes.hdiA), hdiT: arred(partes.hdiT),
      },
      alturaTronco: H,
      faixa: classificar(total),
    };
  }

  function classificar(total) {
    if (total <= LIMIAR_TRIAGEM) {
      return {
        codigo: 'dentro',
        texto: 'Dentro da referência de triagem',
        acao: 'Sem sinal de alerta por este índice. Reavaliar no acompanhamento.',
      };
    }
    return {
      codigo: 'encaminhar',
      texto: 'Acima da referência de triagem — recomendar avaliação profissional',
      acao: 'Refazer a foto com alinhamento conferido e, mantendo o valor, ' +
        'encaminhar ao ortopedista/médico, que decide sobre exames.',
    };
  }

  return { calcular: calcular, classificar: classificar, PONTOS: PONTOS, LIMIAR_TRIAGEM: LIMIAR_TRIAGEM };
}));
