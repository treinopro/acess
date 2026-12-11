(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = definir(require('./posture'));
  } else {
    raiz.AvaliaProFuncional = definir(raiz.AvaliaProPostura);
  }
}(typeof self !== 'undefined' ? self : this, function (postura) {
  'use strict';

  // ─────────────────────────────────────────────────────────────────
  // Núcleo da avaliação funcional de movimento — protocolo TP-FUNC-1.3.
  //
  // Portado de treinopro/public/index.html (FUNCTIONAL_TESTS,
  // functionalFrameMetrics, functionalAnalyzeFrames e as condutas por
  // achado). Reaproveita a geometria de core/posture.js — no TreinoPro
  // as duas avaliações já compartilham `postureJointAngle` e
  // `postureHorizontalDeviation`, e separar isso agora criaria duas
  // cópias da mesma trigonometria para divergirem depois.
  //
  // Diferença de fundo em relação ao TreinoPro: lá o vídeo é
  // processado e DESCARTADO — o protocolo diz textualmente que ele
  // "não é enviado nem armazenado", e ficam só as medidas, uma série
  // reduzida e uma miniatura. Fechou a aba, o vídeo sumiu. Aqui o
  // original fica guardado em disco (services/midia.service.js), com
  // política de retenção. Isso muda o que dá para fazer depois:
  // reanalisar com um protocolo novo, rever o movimento em câmera
  // lenta, ou mostrar o antes e depois lado a lado.
  // ─────────────────────────────────────────────────────────────────

  var round = postura.round;
  var jointAngle = postura.jointAngle;
  var horizontalDeviation = postura.horizontalDeviation;
  var verticalDeviation = postura.verticalDeviation;
  var compactPose = postura.compactPose;
  var LM = postura.LM;

  var PROTOCOL_VERSION = 'TP-FUNC-1.3';

  var FUNCTIONAL_TESTS = [
    { chave: 'squat_front', label: 'Agachamento bilateral', vista: 'Vista frontal', duracao: 12,
      instrucao: 'Faça 3 repetições, pés visíveis e câmera na altura do quadril.' },
    { chave: 'squat_side', label: 'Agachamento bilateral', vista: 'Vista lateral', duracao: 12,
      instrucao: 'Faça 3 repetições de perfil, mostrando cabeça, quadril e pés.' },
    { chave: 'single_leg_left', label: 'Agachamento unilateral esquerdo', vista: 'Vista frontal', duracao: 12,
      instrucao: 'Faça 3 repetições apoiado na perna esquerda.' },
    { chave: 'single_leg_right', label: 'Agachamento unilateral direito', vista: 'Vista frontal', duracao: 12,
      instrucao: 'Faça 3 repetições apoiado na perna direita.' },
    { chave: 'lunge_side', label: 'Avanço', vista: 'Vista lateral', duracao: 12,
      instrucao: 'Faça 3 repetições com a mesma perna à frente.' },
    { chave: 'shoulder_flexion', label: 'Elevação dos braços', vista: 'Vista lateral', duracao: 10,
      instrucao: 'Eleve os dois braços acima da cabeça 3 vezes, sem dobrar os cotovelos.' },
  ];

  function testeDe(chave) {
    return FUNCTIONAL_TESTS.filter(function (t) { return t.chave === chave; })[0] || null;
  }

  function ponto(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  function media(values) {
    var validos = values.filter(function (v) { return Number.isFinite(v); });
    return validos.length
      ? validos.reduce(function (a, b) { return a + b; }, 0) / validos.length
      : 0;
  }

  // ── métricas de um quadro ──────────────────────────────────────
  // Mesma correção de aspecto de core/posture.js, e pela mesma razão.
  function frameMetrics(lm, time, aspectRatio) {
    var aspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
    var p = lm.map(function (q) {
      return { x: q.x * aspect, y: q.y, z: q.z, visibility: q.visibility };
    });
    var shoulderMid = ponto(p[LM.ombroE], p[LM.ombroD]);
    var hipMid = ponto(p[LM.quadrilE], p[LM.quadrilD]);
    var visiveis = [7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map(function (i) {
      return lm[i].visibility == null ? 1 : lm[i].visibility;
    });

    return {
      t: round(time),
      pose: compactPose(lm),
      visibility: round(media(visiveis) * 100),
      leftKnee: round(jointAngle(p[LM.quadrilE], p[LM.joelhoE], p[LM.tornozeloE])),
      rightKnee: round(jointAngle(p[LM.quadrilD], p[LM.joelhoD], p[LM.tornozeloD])),
      leftHip: round(jointAngle(p[LM.ombroE], p[LM.quadrilE], p[LM.joelhoE])),
      rightHip: round(jointAngle(p[LM.ombroD], p[LM.quadrilD], p[LM.joelhoD])),
      pelvicTilt: round(horizontalDeviation(p[LM.quadrilE], p[LM.quadrilD])),
      shoulderTilt: round(horizontalDeviation(p[LM.ombroE], p[LM.ombroD])),
      trunkLateral: round(verticalDeviation(hipMid, shoulderMid)),
      leftShoulder: round(jointAngle(p[LM.quadrilE], p[LM.ombroE], p[LM.cotoveloE])),
      rightShoulder: round(jointAngle(p[LM.quadrilD], p[LM.ombroD], p[LM.cotoveloD])),
      leftElbow: round(jointAngle(p[LM.ombroE], p[LM.cotoveloE], p[LM.punhoE])),
      rightElbow: round(jointAngle(p[LM.ombroD], p[LM.cotoveloD], p[LM.punhoD])),
    };
  }

  // Baseline = posição de partida, tirada dos primeiros ~12% dos
  // quadros. Todo achado é medido como VARIAÇÃO em relação a ela, e não
  // em valor absoluto: o que interessa é quanto o joelho se deslocou
  // durante o movimento, não onde ele estava parado.
  function averageFrames(frames, count) {
    var slice = frames.slice(0, Math.max(3, count || Math.round(frames.length * 0.12)));
    var keys = Object.keys(frames[0] || {});
    var out = {};
    keys.forEach(function (k) {
      if (k !== 't' && k !== 'pose') {
        out[k] = media(slice.map(function (f) { return f[k]; }));
      }
    });
    return out;
  }

  // Quadro de maior exigência do movimento (fundo do agachamento,
  // topo da elevação). Cada teste tem seu critério.
  function peakFrame(frames, testKey) {
    var score;
    if (testKey === 'single_leg_left') score = function (f) { return f.leftKnee; };
    else if (testKey === 'single_leg_right') score = function (f) { return f.rightKnee; };
    else if (testKey === 'shoulder_flexion') score = function (f) { return -(f.leftShoulder + f.rightShoulder) / 2; };
    else score = function (f) { return Math.min(f.leftKnee, f.rightKnee); };
    return frames.reduce(function (best, f) {
      return score(f) < score(best) ? f : best;
    }, frames[0]);
  }

  // Conta repetições por mínimos locais abaixo de um limiar relativo à
  // baseline, com intervalo mínimo entre picos para não contar tremor
  // como repetição.
  function repetitions(frames, testKey, baseline) {
    var key = testKey === 'single_leg_left' ? 'leftKnee'
      : testKey === 'single_leg_right' ? 'rightKnee' : null;

    var values = frames.map(function (f) {
      return key ? f[key] : (f.leftKnee + f.rightKnee) / 2;
    });
    if (testKey === 'shoulder_flexion') {
      values = frames.map(function (f) {
        return 180 - (f.leftShoulder + f.rightShoulder) / 2;
      });
    }

    var base = testKey === 'shoulder_flexion'
      ? 180 - (baseline.leftShoulder + baseline.rightShoulder) / 2
      : (key ? baseline[key] : (baseline.leftKnee + baseline.rightKnee) / 2);

    var threshold = testKey === 'shoulder_flexion' ? base - 35 : base - 22;
    var count = 0;
    var last = -999;
    var minGap = Math.max(5, Math.round(frames.length * 0.12));

    for (var i = 1; i < values.length - 1; i++) {
      if (values[i] < threshold && values[i] <= values[i - 1] &&
          values[i] < values[i + 1] && i - last >= minGap) {
        count++;
        last = i;
      }
    }
    return count;
  }

  // ── análise por teste ──────────────────────────────────────────
  function analyzeFrames(testKey, frames, quality) {
    if (!frames || !frames.length) {
      return { measurements: { summary: [], repetitions: 0, series: [] }, findings: [] };
    }
    quality = quality || {};

    var baseline = averageFrames(frames);
    var peak = peakFrame(frames, testKey);
    var findings = [];
    var summary = [];

    function item(label, value, unit) {
      summary.push({ label: label, value: round(value), unit: unit || '°' });
    }
    function warn(code, label, value, unit, limit, severity) {
      findings.push({
        code: code, label: label, value: round(value), unit: unit || '°',
        reference: limit, severity: severity || 'attention',
      });
    }

    var reps = repetitions(frames, testKey, baseline);

    if (testKey === 'squat_front') {
      var lv = Math.abs(peak.leftKnee - baseline.leftKnee);
      var rv = Math.abs(peak.rightKnee - baseline.rightKnee);
      var pelvis = Math.abs(peak.pelvicTilt - baseline.pelvicTilt);
      var trunk = Math.abs(peak.trunkLateral - baseline.trunkLateral);

      item('Variação do ângulo do joelho esquerdo', lv);
      item('Variação do ângulo do joelho direito', rv);
      item('Assimetria entre joelhos', Math.abs(lv - rv));
      item('Inclinação pélvica dinâmica', pelvis);
      item('Desvio lateral do tronco', trunk);

      if (lv > 10) warn('left_knee_excursion', 'Joelho esquerdo: variação frontal aumentada', lv, '°', 'atenção acima de 10°');
      if (rv > 10) warn('right_knee_excursion', 'Joelho direito: variação frontal aumentada', rv, '°', 'atenção acima de 10°');
      if (Math.abs(lv - rv) > 8) warn('knee_asymmetry', 'Assimetria entre os joelhos', Math.abs(lv - rv), '°', 'atenção acima de 8°');
      if (pelvis > 5) warn('pelvic_motion', 'Inclinação pélvica durante o movimento', pelvis, '°', 'atenção acima de 5°');
      if (trunk > 10) warn('trunk_sway', 'Deslocamento lateral do tronco', trunk, '°', 'atenção acima de 10°');

    } else if (testKey === 'single_leg_left' || testKey === 'single_leg_right') {
      var side = testKey === 'single_leg_left' ? 'left' : 'right';
      var kneeKey = side + 'Knee';
      var excursion = Math.abs(peak[kneeKey] - baseline[kneeKey]);
      var pelvic = Math.abs(peak.pelvicTilt - baseline.pelvicTilt);
      var sway = Math.abs(peak.trunkLateral - baseline.trunkLateral);

      item('Variação frontal do ângulo do joelho', excursion);
      item('Inclinação pélvica dinâmica', pelvic);
      item('Inclinação lateral do tronco', sway);
      item('Flexão máxima do joelho', 180 - peak[kneeKey]);

      if (excursion > 10) warn('knee_excursion', 'Variação frontal do joelho de apoio', excursion, '°', 'atenção acima de 10°');
      if (pelvic > 5) warn('pelvic_drop', 'Queda/inclinação pélvica dinâmica', pelvic, '°', 'atenção acima de 5°');
      if (sway > 10) warn('trunk_sway', 'Compensação lateral do tronco', sway, '°', 'atenção acima de 10°');

    } else if (testKey === 'shoulder_flexion') {
      var maxL = Math.max.apply(null, frames.map(function (f) { return f.leftShoulder; }));
      var maxR = Math.max.apply(null, frames.map(function (f) { return f.rightShoulder; }));
      var trunkComp = Math.max.apply(null, frames.map(function (f) {
        return Math.abs(f.trunkLateral - baseline.trunkLateral);
      }));

      item('Elevação máxima esquerda', maxL);
      item('Elevação máxima direita', maxR);
      item('Assimetria dos ombros', Math.abs(maxL - maxR));
      item('Compensação do tronco', trunkComp);

      if (maxL < 150) warn('left_shoulder_range', 'Amplitude reduzida no ombro esquerdo', maxL, '°', 'atenção abaixo de 150°');
      if (maxR < 150) warn('right_shoulder_range', 'Amplitude reduzida no ombro direito', maxR, '°', 'atenção abaixo de 150°');
      if (Math.abs(maxL - maxR) > 10) warn('shoulder_asymmetry', 'Assimetria de elevação dos braços', Math.abs(maxL - maxR), '°', 'atenção acima de 10°');
      if (trunkComp > 10) warn('trunk_compensation', 'Compensação do tronco na elevação', trunkComp, '°', 'atenção acima de 10°');

    } else {
      // squat_side e lunge_side: vista lateral, avaliada por
      // profundidade e compensação de tronco.
      var kneeFlexL = 180 - peak.leftKnee;
      var kneeFlexR = 180 - peak.rightKnee;
      var hipFlex = Math.max(180 - peak.leftHip, 180 - peak.rightHip);
      var trunkLean = Math.abs(peak.trunkLateral - baseline.trunkLateral);

      item('Flexão máxima joelho esquerdo', kneeFlexL);
      item('Flexão máxima joelho direito', kneeFlexR);
      item('Assimetria de profundidade', Math.abs(kneeFlexL - kneeFlexR));
      item('Flexão máxima do quadril', hipFlex);
      item('Compensação do tronco', trunkLean);

      if (Math.max(kneeFlexL, kneeFlexR) < 70) warn('limited_depth', 'Amplitude do movimento abaixo do protocolo', Math.max(kneeFlexL, kneeFlexR), '°', 'esperado ao menos 70° para esta triagem');
      if (Math.abs(kneeFlexL - kneeFlexR) > 12) warn('depth_asymmetry', 'Assimetria entre os lados', Math.abs(kneeFlexL - kneeFlexR), '°', 'atenção acima de 12°');
      if (trunkLean > 15) warn('trunk_compensation', 'Compensação do tronco', trunkLean, '°', 'atenção acima de 15°');
    }

    // ── limite conhecido da vista frontal ────────────────────────
    // Nos testes de vista FRONTAL, o ângulo quadril–joelho–tornozelo é
    // medido na projeção 2D. Enquanto o quadril está acima da altura
    // do joelho, ele fica estável perto de 180° e qualquer queda
    // significa que o joelho se deslocou lateralmente — que é o que o
    // teste quer medir.
    //
    // Só que num agachamento profundo o quadril DESCE ABAIXO do
    // joelho, o vetor joelho→quadril inverte de sentido e o ângulo
    // desaba para perto de 0° por geometria, sem que o joelho tenha
    // se movido um milímetro para o lado. A partir daí a "variação
    // frontal do joelho" vira um número sem significado clínico — e,
    // como ela é comparada com um limite de 10°, sai como achado
    // positivo em toda descida profunda.
    //
    // Isto é herdado do protocolo do TreinoPro e NÃO foi alterado: os
    // valores continuam idênticos, para que as avaliações importadas
    // de lá permaneçam comparáveis. O que se acrescenta é este aviso,
    // para que ninguém trate um artefato de projeção como achado de
    // movimento. A correção de verdade é avaliar profundidade pela
    // vista lateral, que é para isso que ela existe no protocolo.
    if (testKey === 'squat_front' || testKey === 'single_leg_left' ||
        testKey === 'single_leg_right') {
      var degenerados = frames.filter(function (f) {
        return f.leftKnee < 90 || f.rightKnee < 90;
      }).length;
      if (degenerados > Math.max(2, frames.length * 0.05)) {
        warn('frontal_angle_degenerate',
          'Profundidade além do que a vista frontal mede',
          round(degenerados / frames.length * 100), '%',
          'em parte do movimento o quadril desceu abaixo do joelho — nesses ' +
          'quadros o ângulo frontal do joelho não reflete deslocamento lateral. ' +
          'Avalie a profundidade pela vista lateral.',
          'quality');
      }
    }

    // Achados de QUALIDADE DA CAPTURA, não do movimento. Marcados com
    // severidade própria para que a tela não misture "o aluno tem uma
    // assimetria" com "a filmagem não presta".
    if (reps < 2) {
      warn('few_repetitions', 'Poucas repetições completas detectadas', reps, '', 'grave pelo menos 3 repetições', 'quality');
    }
    if (quality.detectionRate < 75 || quality.averageVisibility < 70) {
      warn('capture_quality', 'Qualidade de captura insuficiente',
        Math.min(quality.detectionRate || 0, quality.averageVisibility || 0), '%',
        'repita com corpo inteiro, luz e fundo melhores', 'quality');
    }

    // Série reduzida a ~100 pontos: é o que basta para redesenhar o
    // gráfico e sincronizar a sobreposição, sem gravar 600 quadros.
    var reduced = frames.filter(function (f, i) {
      return i % Math.max(1, Math.ceil(frames.length / 100)) === 0;
    });

    return {
      measurements: {
        summary: summary,
        peakTime: peak.t,
        repetitions: reps,
        series: reduced,
        baseline: baseline,
      },
      findings: findings,
    };
  }

  // ── condutas por achado ────────────────────────────────────────
  // O que fazer diante de cada achado. Sem isto o relatório informa e
  // não orienta — e um alerta sem conduta vira ruído depois da
  // terceira avaliação.
  var CONDUTAS = {
    left_knee_excursion: { fraco: { label: 'Abdutores e rotadores externos do quadril', grupos: ['Pernas', 'Glúteos'] } },
    right_knee_excursion: { fraco: { label: 'Abdutores e rotadores externos do quadril', grupos: ['Pernas', 'Glúteos'] } },
    knee_excursion: { fraco: { label: 'Abdutores e rotadores externos do quadril', grupos: ['Pernas', 'Glúteos'] } },
    knee_asymmetry: { fraco: { label: 'Lado com menor controle — trabalhar unilateral', grupos: ['Pernas'] } },
    pelvic_motion: { fraco: { label: 'Glúteo médio e estabilizadores do quadril', grupos: ['Glúteos'] } },
    pelvic_drop: { fraco: { label: 'Glúteo médio (Trendelenburg dinâmico)', grupos: ['Glúteos'] } },
    trunk_sway: { fraco: { label: 'Core anti-lateral (prancha lateral, carregamento unilateral)', grupos: ['Abdômen'] } },
    trunk_compensation: { fraco: { label: 'Core e extensores do tronco', grupos: ['Abdômen', 'Costas'] } },
    limited_depth: {
      fraco: { label: 'Quadríceps e panturrilha (dorsiflexão de tornozelo)', grupos: ['Pernas', 'Panturrilhas'] },
      encurtado: { label: 'Panturrilha e isquiotibiais' },
    },
    depth_asymmetry: { fraco: { label: 'Lado com menor profundidade — trabalhar unilateral', grupos: ['Pernas'] } },
    left_shoulder_range: {
      fraco: { label: 'Estabilizadores escapulares', grupos: ['Ombros', 'Costas'] },
      encurtado: { label: 'Peitoral e grande dorsal' },
    },
    right_shoulder_range: {
      fraco: { label: 'Estabilizadores escapulares', grupos: ['Ombros', 'Costas'] },
      encurtado: { label: 'Peitoral e grande dorsal' },
    },
    shoulder_asymmetry: { fraco: { label: 'Ombro com menor amplitude — trabalhar unilateral', grupos: ['Ombros'] } },
  };

  function condutaPara(finding) {
    if (!finding) return null;
    // Achado de qualidade de captura não gera conduta de treino: o que
    // ele pede é refilmar, não prescrever exercício.
    if (finding.severity === 'quality') {
      return { refazer: true, texto: finding.reference || 'Repita a captura.' };
    }
    return CONDUTAS[finding.code] || null;
  }

  // Qualidade da captura de um vídeo inteiro.
  function captureQuality(totalFrames, detectedFrames, frames) {
    var visib = frames && frames.length
      ? media(frames.map(function (f) { return f.visibility; })) : 0;
    return {
      totalFrames: totalFrames,
      detectedFrames: detectedFrames,
      detectionRate: totalFrames ? round(detectedFrames / totalFrames * 100) : 0,
      averageVisibility: round(visib),
    };
  }

  // Interpolação da série no tempo `time`, para sincronizar a
  // sobreposição de esqueleto com o vídeo em reprodução.
  function frameAtTime(series, time) {
    if (!series || !series.length) return null;
    if (time <= (series[0].t || 0)) return series[0];
    for (var i = 1; i < series.length; i++) {
      var depois = series[i];
      var antes = series[i - 1];
      if (time <= (depois.t || 0)) {
        var span = (depois.t || 0) - (antes.t || 0);
        var ratio = span > 0 ? (time - (antes.t || 0)) / span : 0;
        var out = { t: time };
        Object.keys(antes).forEach(function (k) {
          if (k === 't' || k === 'pose') return;
          out[k] = Number.isFinite(antes[k]) && Number.isFinite(depois[k])
            ? antes[k] + (depois[k] - antes[k]) * ratio
            : antes[k];
        });
        if (antes.pose && depois.pose) {
          out.pose = antes.pose.map(function (p, index) {
            var q = depois.pose[index] || p;
            return [
              p[0] + (q[0] - p[0]) * ratio,
              p[1] + (q[1] - p[1]) * ratio,
              p[2] + (q[2] - p[2]) * ratio,
            ];
          });
        }
        return out;
      }
    }
    return series[series.length - 1];
  }

  return {
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    FUNCTIONAL_TESTS: FUNCTIONAL_TESTS,
    CONDUTAS: CONDUTAS,
    testeDe: testeDe,
    frameMetrics: frameMetrics,
    averageFrames: averageFrames,
    peakFrame: peakFrame,
    repetitions: repetitions,
    analyzeFrames: analyzeFrames,
    condutaPara: condutaPara,
    captureQuality: captureQuality,
    frameAtTime: frameAtTime,
    media: media,
  };
}));
