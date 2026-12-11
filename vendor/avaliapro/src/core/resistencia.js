(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = definir();
  else raiz.AvaliaProResistencia = definir();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────────
  // Resistência isométrica do tronco — bateria de McGill.
  //
  // Cinco tempos de sustentação, em segundos, e as razões entre eles.
  // As razões importam mais que os tempos: o tempo absoluto depende de
  // idade, sexo e treino, mas o EQUILÍBRIO entre lados e entre flexores e
  // extensores é o que McGill et al. (1999) associam a menor risco de
  // dor lombar. Os limites abaixo são os de triagem sugeridos por ele
  // para adultos jovens saudáveis — referência, não diagnóstico.
  //
  // Mesmo arquivo no Node (cálculo gravado em `computed`) e no navegador
  // (prévia enquanto o avaliador digita).
  // ─────────────────────────────────────────────────────────────────

  var PROTOCOLO = 'AP-TRONCO-1.0';

  var TESTES = [
    { id: 'prancha_frontal', label: 'Prancha frontal',
      instrucao: 'Apoio nos antebraços e pontas dos pés, corpo alinhado de cabeça a calcanhar. Para quando o quadril cai ou sobe.' },
    { id: 'prancha_lateral_d', label: 'Prancha lateral direita',
      instrucao: 'Deitado sobre o lado direito, apoio no antebraço direito e nos pés sobrepostos, quadril elevado e alinhado. Para quando o quadril cai.' },
    { id: 'prancha_lateral_e', label: 'Prancha lateral esquerda',
      instrucao: 'Mesmo teste apoiado no lado esquerdo.' },
    { id: 'sorensen', label: 'Sorensen (extensores)',
      instrucao: 'Em decúbito ventral, quadril na borda da maca e pernas fixadas; tronco suspenso na horizontal, braços cruzados no peito. Para quando o tronco sai da horizontal.' },
    { id: 'flexao_tronco', label: 'Flexão de tronco (flexores)',
      instrucao: 'Sentado, joelhos e quadril a 90°, tronco apoiado a 60° do chão, braços cruzados; o apoio é afastado ~10 cm e o tronco sustenta a posição. Para quando encosta ou perde o ângulo.' },
  ];

  var MOTIVOS = [
    ['tecnica', 'Perdeu a posição'],
    ['fadiga', 'Fadiga / não sustentou'],
    ['dor', 'Dor ou desconforto'],
    ['limite', 'Atingiu o tempo-limite'],
  ];

  // Limites de triagem (McGill et al., 1999).
  var LIMITES = {
    lateralDE: 0.05,     // |D/E − 1| acima disso = assimetria entre os lados
    flexExt: 1.0,        // flexores/extensores acima disso
    lateralExt: 0.75,    // prancha lateral/extensores acima disso
  };

  var REFERENCIA = 'McGill SM, Childs A, Liebenson C. Endurance times for low back ' +
    'stabilization exercises: clinical targets for testing and training from a normal ' +
    'database. Arch Phys Med Rehabil. 1999;80(8):941-944.';

  function n(v) {
    if (v === null || v === undefined || v === '') return null;
    var x = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(x) && x > 0 ? x : null;
  }
  function r2(x) { return Math.round(x * 100) / 100; }
  function razao(a, b) { return a != null && b != null ? r2(a / b) : null; }

  // f: campos da avaliação. Devolve só o que dá para calcular.
  function calcular(f) {
    f = f || {};
    var pf = n(f.prancha_frontal), ld = n(f.prancha_lateral_d), le = n(f.prancha_lateral_e);
    var ext = n(f.sorensen), flex = n(f.flexao_tronco);
    var out = {};

    var tempos = [pf, ld, le, ext, flex].filter(function (x) { return x != null; });
    if (tempos.length) out.somaTempos = Math.round(tempos.reduce(function (a, b) { return a + b; }, 0));

    out.razaoLateralDE = razao(ld, le);
    out.razaoFlexExt = razao(flex, ext);
    out.razaoLateralDExt = razao(ld, ext);
    out.razaoLateralEExt = razao(le, ext);
    Object.keys(out).forEach(function (k) { if (out[k] == null) delete out[k]; });

    var alertas = [];
    if (out.razaoLateralDE != null && Math.abs(out.razaoLateralDE - 1) > LIMITES.lateralDE) {
      alertas.push('Assimetria entre as pranchas laterais (D/E ' + fmt(out.razaoLateralDE) +
        '; referência entre 0,95 e 1,05) — lado ' + (ld > le ? 'esquerdo' : 'direito') + ' mais fraco.');
    }
    if (out.razaoFlexExt != null && out.razaoFlexExt > LIMITES.flexExt) {
      alertas.push('Flexores sustentam mais que os extensores (flexão/Sorensen ' +
        fmt(out.razaoFlexExt) + '; referência abaixo de 1,0).');
    }
    ['D', 'E'].forEach(function (lado) {
      var v = out['razaoLateral' + lado + 'Ext'];
      if (v != null && v > LIMITES.lateralExt) {
        alertas.push('Prancha lateral ' + (lado === 'D' ? 'direita' : 'esquerda') +
          ' alta em relação aos extensores (' + fmt(v) + '; referência abaixo de 0,75).');
      }
    });
    if (TESTES.some(function (t) { return f[t.id + '_motivo'] === 'dor'; })) {
      alertas.push('Algum teste foi interrompido por dor: registre o local e considere avaliação profissional antes de progredir a carga.');
    }
    if (alertas.length) out.alertas = alertas;
    return out;
  }

  function fmt(x) { return String(x).replace('.', ','); }

  return {
    PROTOCOLO: PROTOCOLO, TESTES: TESTES, MOTIVOS: MOTIVOS, LIMITES: LIMITES,
    REFERENCIA: REFERENCIA, calcular: calcular,
  };
}));
