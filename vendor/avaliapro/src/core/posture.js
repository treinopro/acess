(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = definir();
  else raiz.AvaliaProPostura = definir();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────────
  // Núcleo da avaliação postural — protocolo TP-POSTURE-3.1.
  //
  // Portado de treinopro/public/index.html (postureLineAngle,
  // postureMetrics, postureFindings, postureInterpretations e
  // POSTURE_EVIDENCE). A matemática é a mesma, dígito por dígito, para
  // que uma avaliação feita no TreinoPro e outra feita aqui possam ser
  // comparadas na mesma linha do tempo — é isso que o carimbo de
  // versão de protocolo promete.
  //
  // Duas diferenças de forma, nenhuma de conta:
  //
  //  • Aqui é módulo puro, sem DOM. Roda no Node (e por isso pode ser
  //    testado com número, não com `html.includes(...)`) e no
  //    navegador pelo mesmo arquivo. No TreinoPro, cálculo e desenho
  //    moram no mesmo escopo e não há como testar um sem o outro.
  //
  //  • O desenho do esqueleto (drawPoseOverlay) ficou em
  //    public/app/overlay.js, que é onde ele pertence — é canvas, não
  //    é cálculo.
  //
  // Sobre os limites operacionais: são de triagem, não de diagnóstico,
  // e essa distinção é preservada integralmente do TreinoPro. Cada
  // achado carrega o limite que o disparou e cada hipótese carrega
  // confiança declarada, ação sugerida, critério de encaminhamento e
  // referência científica. É o que separa ferramenta profissional de
  // brinquedo, e não é ornamento jurídico.
  // ─────────────────────────────────────────────────────────────────

  // Índices dos landmarks do MediaPipe Pose usados aqui.
  var LM = {
    nariz: 0, orelhaE: 7, orelhaD: 8,
    ombroE: 11, ombroD: 12,
    cotoveloE: 13, cotoveloD: 14,
    punhoE: 15, punhoD: 16,
    quadrilE: 23, quadrilD: 24,
    joelhoE: 25, joelhoD: 26,
    tornozeloE: 27, tornozeloD: 28,
  };

  // ── geometria ──────────────────────────────────────────────────
  function round(n) { return Math.round(n * 10) / 10; }
  function round4(n) { return Math.round(n * 10000) / 10000; }

  function lineAngle(a, b) {
    return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
  }

  // Quanto a reta a–b se afasta da horizontal, sempre entre 0° e 90°.
  function horizontalDeviation(a, b) {
    var angle = Math.abs(lineAngle(a, b));
    return Math.min(angle, Math.abs(180 - angle));
  }

  function verticalDeviation(a, b) {
    return Math.abs(90 - Math.abs(lineAngle(a, b)));
  }

  // Ângulo em b, formado por a–b–c.
  function jointAngle(a, b, c) {
    var u = { x: a.x - b.x, y: a.y - b.y };
    var v = { x: c.x - b.x, y: c.y - b.y };
    var d = u.x * v.x + u.y * v.y;
    var n = Math.sqrt((u.x * u.x + u.y * u.y) * (v.x * v.x + v.y * v.y));
    return n ? Math.acos(Math.max(-1, Math.min(1, d / n))) * 180 / Math.PI : 0;
  }

  // x da reta a–b na altura y, com o parâmetro preso ao segmento.
  function lineXAtY(a, b, y) {
    var dy = b.y - a.y;
    if (Math.abs(dy) < 0.0001) return (a.x + b.x) / 2;
    var ratio = Math.max(0, Math.min(1, (y - a.y) / dy));
    return a.x + (b.x - a.x) * ratio;
  }

  // Quanto o joelho está medializado em relação ao eixo quadril–tornozelo,
  // como percentual do comprimento da perna. Só conta o desvio em
  // direção ao centro do corpo: desvio para fora não é valgo.
  function kneeMedialPct(hip, knee, ankle, bodyCenterX) {
    var expected = lineXAtY(hip, ankle, knee.y);
    var towardCenter = Math.sign(bodyCenterX - expected) || 1;
    var leg = Math.hypot(hip.x - ankle.x, hip.y - ankle.y) || 0.01;
    return round(Math.max(0, (knee.x - expected) * towardCenter / leg * 100));
  }

  // Compacta a pose para gravar: 4 casas em x/y e visibilidade em %.
  // Guardar 33 pontos com precisão total multiplicaria o tamanho da
  // linha sem mudar nada visível no desenho.
  function compactPose(lm) {
    return lm.map(function (p) {
      return [round4(p.x), round4(p.y), round(p.visibility == null ? 100 : p.visibility * 100)];
    });
  }

  // ── métricas por vista ─────────────────────────────────────────
  // `aspectRatio` corrige a distorção: os landmarks vêm normalizados de
  // 0 a 1 em cada eixo, então numa foto 3:2 um deslocamento horizontal
  // de 0,1 vale 1,5× mais em pixels que o mesmo 0,1 vertical. Sem essa
  // correção todo ângulo sai errado, e o erro muda com o formato da
  // foto — que é exatamente o que não pode variar entre avaliações.
  function metrics(viewKey, lm, aspectRatio) {
    var aspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
    var points = lm.map(function (p) {
      return { x: p.x * aspect, y: p.y, z: p.z, visibility: p.visibility };
    });

    var visibility = [7, 8, 11, 12, 23, 24, 25, 26, 27, 28].map(function (i) {
      return lm[i].visibility == null ? 1 : lm[i].visibility;
    });
    var quality = visibility.reduce(function (a, b) { return a + b; }, 0) / visibility.length;

    var out = { view: viewKey, quality: round(quality * 100), pose: compactPose(lm) };

    if (viewKey === 'frontal' || viewKey === 'posterior') {
      out.shoulderTilt = round(horizontalDeviation(points[LM.ombroE], points[LM.ombroD]));
      out.hipTilt = round(horizontalDeviation(points[LM.quadrilE], points[LM.quadrilD]));

      var shoulderMid = (points[LM.ombroE].x + points[LM.ombroD].x) / 2;
      var hipMid = (points[LM.quadrilE].x + points[LM.quadrilD].x) / 2;
      var shoulderWidth = Math.abs(points[LM.ombroD].x - points[LM.ombroE].x) || 0.01;

      out.trunkShiftPct = round(Math.abs(shoulderMid - hipMid) / shoulderWidth * 100);
      out.kneeLevel = round(horizontalDeviation(points[LM.joelhoE], points[LM.joelhoD]));
      out.leftKneeMedialPct = kneeMedialPct(points[LM.quadrilE], points[LM.joelhoE], points[LM.tornozeloE], hipMid);
      out.rightKneeMedialPct = kneeMedialPct(points[LM.quadrilD], points[LM.joelhoD], points[LM.tornozeloD], hipMid);
      out.kneeMedialPct = Math.max(out.leftKneeMedialPct, out.rightKneeMedialPct);

      // "Aparentemente" não é hesitação de escrita: numa vista
      // posterior a esquerda da imagem é o lado direito da pessoa, e o
      // texto precisa dizer o que a IMAGEM mostra, deixando a
      // conferência do lado para quem está na sala.
      out.shoulderDetail = lm[LM.ombroE].y < lm[LM.ombroD].y
        ? 'Ombro esquerdo aparentemente mais alto' : 'Ombro direito aparentemente mais alto';
      out.hipDetail = lm[LM.quadrilE].y < lm[LM.quadrilD].y
        ? 'Pelve esquerda aparentemente mais alta' : 'Pelve direita aparentemente mais alta';
      out.kneeDetail = lm[LM.joelhoE].y < lm[LM.joelhoD].y
        ? 'Joelho esquerdo aparentemente mais alto' : 'Joelho direito aparentemente mais alto';
      out.trunkDetail = shoulderMid < hipMid
        ? 'Eixo dos ombros deslocado para a esquerda na imagem'
        : 'Eixo dos ombros deslocado para a direita na imagem';

    } else {
      var right = viewKey === 'lateral_dir';
      var ear = points[right ? LM.orelhaD : LM.orelhaE];
      var shoulder = points[right ? LM.ombroD : LM.ombroE];
      var hip = points[right ? LM.quadrilD : LM.quadrilE];
      var knee = points[right ? LM.joelhoD : LM.joelhoE];
      var ankle = points[right ? LM.tornozeloD : LM.tornozeloE];

      var torso = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y) || 0.01;

      out.forwardHeadPct = round(Math.abs(ear.x - shoulder.x) / torso * 100);
      out.cervicothoracicFlexion = round(Math.max(0, 180 - jointAngle(ear, shoulder, hip)));
      out.trunkLean = round(verticalDeviation(shoulder, hip));
      out.kneeFlexion = round(Math.max(0, 180 - jointAngle(hip, knee, ankle)));
      out.hipProjectionPct = round(Math.abs(hip.x - lineXAtY(shoulder, ankle, hip.y)) / torso * 100);
    }
    return out;
  }

  // ── correção manual dos pontos ─────────────────────────────────
  var ESPELHO = { 7: 8, 8: 7, 11: 12, 12: 11, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27, 29: 30, 30: 29, 31: 32, 32: 31 };
  var PES = { 27: [29, 31], 28: [30, 32] };

  // Pontos que entram nas medidas de cada vista: [índice, nome].
  function pontosEditaveis(view) {
    if (view === 'lateral_dir' || view === 'lateral_esq') {
      var d = view === 'lateral_dir';
      return [[d ? 8 : 7, 'Orelha'], [d ? 12 : 11, 'Ombro'], [d ? 24 : 23, 'Quadril'],
        [d ? 26 : 25, 'Joelho'], [d ? 28 : 27, 'Tornozelo']];
    }
    return [[11, 'Ombro'], [12, 'Ombro'], [23, 'Quadril'], [24, 'Quadril'],
      [25, 'Joelho'], [26, 'Joelho'], [27, 'Tornozelo'], [28, 'Tornozelo']];
  }

  // movidos: {índice: [x, y]} em fração da imagem. Recalcula a vista com
  // os pontos corrigidos e guarda a leitura automática em .auto, para o
  // profissional poder voltar a ela. Não altera o objeto recebido.
  function ajustarPontos(m, movidos, aspectRatio) {
    var pose = m.pose.map(function (p) { return p.slice(); });
    var lateral = m.view === 'lateral_dir' || m.view === 'lateral_esq';
    Object.keys(movidos).forEach(function (chave) {
      var i = Number(chave), x = movidos[chave][0], y = movidos[chave][1];
      var dx = x - pose[i][0], dy = y - pose[i][1];
      pose[i] = [x, y, 100];
      (PES[i] || []).forEach(function (f) { pose[f] = [pose[f][0] + dx, pose[f][1] + dy, pose[f][2]]; });
      // No perfil o lado oculto não entra em medida nenhuma: acompanha.
      if (lateral) [i].concat(PES[i] || []).forEach(function (n) { pose[ESPELHO[n]] = pose[n].slice(); });
    });
    var out = metrics(m.view, pose.map(function (p) {
      return { x: p[0], y: p[1], visibility: p[2] / 100 };
    }), aspectRatio);
    var auto = m.auto;
    if (!auto && !m.semAutomatico) { auto = Object.assign({}, m); delete auto.prumoX; }
    out.manual = true;
    if (auto) { out.auto = auto; out.quality = auto.quality; }
    else { out.semAutomatico = true; out.quality = null; }
    if (m.prumoX != null) out.prumoX = m.prumoX;
    if (m.fotoId) out.fotoId = m.fotoId;
    return out;
  }

  // ── marcação à mão sem análise automática ──────────────────────
  // Posições de partida (fração da imagem) de uma pessoa em pé, bem
  // enquadrada, para o profissional arrastar até os pontos reais. Os
  // números do modelo não são medida de ninguém: a vista só vale depois
  // de cada ponto editável ser colocado no lugar.
  var MODELO_Y = {
    0: 0.10, 1: 0.09, 2: 0.09, 3: 0.09, 4: 0.09, 5: 0.09, 6: 0.09, 7: 0.10, 8: 0.10,
    9: 0.12, 10: 0.12, 11: 0.24, 12: 0.24, 13: 0.38, 14: 0.38, 15: 0.50, 16: 0.50,
    17: 0.52, 18: 0.52, 19: 0.52, 20: 0.52, 21: 0.51, 22: 0.51, 23: 0.52, 24: 0.52,
    25: 0.71, 26: 0.71, 27: 0.89, 28: 0.89, 29: 0.91, 30: 0.91, 31: 0.92, 32: 0.92,
  };
  // Meia-largura a partir do centro, para o lado ESQUERDO da pessoa.
  var MODELO_DX = {
    0: 0, 1: 0.01, 2: -0.01, 3: 0.02, 4: -0.02, 5: 0.015, 6: -0.015, 7: 0.035, 8: -0.035,
    9: 0.01, 10: -0.01, 11: 0.11, 12: -0.11, 13: 0.13, 14: -0.13, 15: 0.14, 16: -0.14,
    17: 0.145, 18: -0.145, 19: 0.14, 20: -0.14, 21: 0.135, 22: -0.135, 23: 0.06, 24: -0.06,
    25: 0.055, 26: -0.055, 27: 0.05, 28: -0.05, 29: 0.05, 30: -0.05, 31: 0.055, 32: -0.055,
  };

  function poseModelo(view) {
    var lateral = view === 'lateral_dir' || view === 'lateral_esq';
    // De frente, o lado esquerdo da pessoa fica à direita da imagem; de
    // costas, à esquerda. No perfil, os dois lados se sobrepõem.
    var sinal = view === 'posterior' ? -1 : 1;
    var pose = [];
    for (var i = 0; i < 33; i++) {
      var x = 0.5 + (lateral ? 0 : sinal * MODELO_DX[i]);
      // perfil: nariz à frente da orelha, pés apontando para a frente
      if (lateral) {
        var frente = view === 'lateral_dir' ? -1 : 1;
        if (i <= 6 || i === 9 || i === 10) x += frente * 0.03;
        if (i === 31 || i === 32) x += frente * 0.04;
        if (i === 29 || i === 30) x -= frente * 0.015;
      }
      pose.push([round4(x), MODELO_Y[i], 100]);
    }
    return pose;
  }

  // Vista inicial para marcar à mão: medidas do modelo, sem `.auto` e
  // sem margem de erro. `semAutomatico` acompanha a vista até uma
  // análise automática da mesma foto existir.
  function vistaModelo(view, aspectRatio) {
    var out = metrics(view, poseModelo(view).map(function (p) {
      return { x: p[0], y: p[1], visibility: 1 };
    }), aspectRatio);
    out.manual = true;
    out.semAutomatico = true;
    out.quality = null;
    return out;
  }

  // ── mediana de múltiplos quadros ───────────────────────────────
  var METRIC_KEYS = [
    'shoulderTilt', 'hipTilt', 'trunkShiftPct', 'kneeLevel',
    'leftKneeMedialPct', 'rightKneeMedialPct', 'kneeMedialPct',
    'forwardHeadPct', 'cervicothoracicFlexion', 'trunkLean',
    'kneeFlexion', 'hipProjectionPct', 'quality',
  ];

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    var n = s.length;
    if (!n) return 0;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  function stdev(values, mean) {
    if (values.length < 2) return 0;
    var avg = mean != null ? mean
      : values.reduce(function (a, b) { return a + b; }, 0) / values.length;
    var variancia = values.reduce(function (a, v) {
      return a + (v - avg) * (v - avg);
    }, 0) / values.length;
    return round(Math.sqrt(variancia));
  }

  // Combina N leituras da MESMA vista (uma por quadro de uma rajada)
  // numa leitura só, por mediana. É o ganho de precisão de melhor
  // custo/benefício do protocolo: a matemática não muda uma linha, ela
  // só passa a receber pontos estáveis em vez do ruído de detecção de
  // um instante. De quebra, o desvio-padrão sai de graça e vira a
  // margem de erro declarada ("4,2° ± 0,6°") — uma foto isolada não
  // tem como saber o quanto aquele número oscilaria se repetida.
  function medianMetrics(list) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    var base = Object.assign({}, list[Math.floor(list.length / 2)]);
    METRIC_KEYS.forEach(function (key) {
      var values = list.map(function (m) { return m[key]; })
        .filter(function (v) { return typeof v === 'number'; });
      if (!values.length) return;
      var med = median(values);
      base[key] = round(med);
      base[key + 'Stdev'] = stdev(values, med);
    });
    base.sampleCount = list.length;
    return base;
  }

  // Valor com a margem de erro, quando houver múltiplos quadros.
  function comStdev(m, key, unit) {
    var v = m[key];
    var sd = m[key + 'Stdev'];
    return v + unit + (sd ? (' ± ' + sd + unit) : '');
  }

  // ── achados ────────────────────────────────────────────────────
  // Limites operacionais de TRIAGEM. Cada achado carrega o limite que
  // o disparou — quem lê o relatório precisa saber por que aquilo
  // apareceu, e um número sem critério não é auditável.
  var LIMITES = {
    shoulderTilt: 3, hipTilt: 3, kneeLevel: 3, kneeMedialPct: 5,
    trunkShiftPct: 8, forwardHeadPct: 18, cervicothoracicFlexion: 18,
    trunkLean: 6, kneeFlexion: 10, hipProjectionPct: 14,
    captureStability: 2.5,
  };

  function findings(metricsList) {
    var out = [];
    (metricsList || []).forEach(function (m) {
      function add(teste, code, label, value, limit, suggestion) {
        if (teste) {
          out.push({
            view: m.view, code: code, label: label, value: value,
            reference: 'limite operacional: ' + limit, suggestion: suggestion,
          });
        }
      }

      add(m.shoulderTilt > LIMITES.shoulderTilt, 'shoulder_tilt',
        'Desnível dos ombros', comStdev(m, 'shoulderTilt', '°'), 'acima de 3°',
        m.shoulderDetail || 'Observe qual ombro aparece mais alto e confirme se o aluno estava relaxado.');

      add(m.hipTilt > LIMITES.hipTilt, 'hip_tilt',
        'Desnível da pelve', comStdev(m, 'hipTilt', '°'), 'acima de 3°',
        m.hipDetail || 'Observe qual lado da pelve aparece mais alto e confirme o apoio dos pés.');

      add(m.kneeLevel > LIMITES.kneeLevel, 'knee_level',
        'Desnível entre os joelhos', comStdev(m, 'kneeLevel', '°'), 'acima de 3°',
        m.kneeDetail || 'Observe diferença de altura entre os joelhos e confirme a posição dos pés.');

      add(m.kneeMedialPct > LIMITES.kneeMedialPct, 'knee_medial',
        'Deslocamento medial aparente do joelho', comStdev(m, 'kneeMedialPct', '%'),
        'acima de 5% da perna',
        'Pode sugerir alinhamento em valgo. Confirme com agachamento, step-down e ' +
        'controle do pé; uma foto isolada não determina deformidade.');

      add(m.trunkShiftPct > LIMITES.trunkShiftPct, 'trunk_shift',
        'Deslocamento lateral do tronco', comStdev(m, 'trunkShiftPct', '%'), 'acima de 8%',
        m.trunkDetail || 'Observe se o eixo dos ombros está deslocado em relação ao centro da pelve.');

      add(m.forwardHeadPct > LIMITES.forwardHeadPct, 'head_offset',
        'Deslocamento horizontal cabeça–ombro', comStdev(m, 'forwardHeadPct', '%'),
        'acima de 18%',
        'Pode ser compatível com anteriorização da cabeça; confirme a orientação ' +
        'da foto e a posição natural do aluno.');

      add(m.cervicothoracicFlexion > LIMITES.cervicothoracicFlexion, 'cervicothoracic_proxy',
        'Flexão cervicotorácica aparente', comStdev(m, 'cervicothoracicFlexion', '°'),
        'acima de 18°',
        'É um indicador indireto entre orelha, ombro e quadril. Não mede a curva ' +
        'torácica nem confirma hipercifose.');

      add(m.trunkLean > LIMITES.trunkLean, 'trunk_lean',
        'Inclinação aparente do tronco', comStdev(m, 'trunkLean', '°'), 'acima de 6°',
        'Observe compensação anterior ou posterior do tronco na vista lateral.');

      add(m.kneeFlexion > LIMITES.kneeFlexion, 'knee_flexion',
        'Flexão aparente do joelho', comStdev(m, 'kneeFlexion', '°'), 'acima de 10°',
        'O joelho não aparece completamente estendido; confirme postura e conforto do aluno.');

      add(m.hipProjectionPct > LIMITES.hipProjectionPct, 'lumbopelvic_projection',
        'Projeção lombo-pélvica a investigar', comStdev(m, 'hipProjectionPct', '%'),
        'acima de 14% do tronco',
        'Pode acompanhar alteração do controle pélvico, mas não confirma ' +
        'hiperlordose sem avaliação específica da pelve e da curva lombar.');

      // Captura instável: os quadros da rajada divergiram demais entre
      // si para confiar no resultado — em geral a pessoa ou a câmera se
      // moveram. Só existe quando há amostras múltiplas. Avisar que a
      // medida não é confiável vale mais que entregar um número ruim
      // com cara de número bom.
      if (m.sampleCount) {
        var chaves = METRIC_KEYS.filter(function (k) {
          return typeof m[k + 'Stdev'] === 'number';
        });
        var maxStdev = chaves.reduce(function (mx, k) {
          return Math.max(mx, m[k + 'Stdev']);
        }, 0);
        add(maxStdev > LIMITES.captureStability, 'capture_stability',
          'Captura instável nesta vista',
          maxStdev + '°/% de variação entre quadros', 'atenção acima de 2,5',
          'O aluno ou a câmera podem ter se movido durante a captura. ' +
          'Repita mantendo a pessoa parada por 1-2 segundos.');
      }
    });
    return out;
  }

  // ── referências científicas ────────────────────────────────────
  var EVIDENCE = {
    scoliosis: { label: 'Diretriz SOSORT 2016 - exercícios específicos para escoliose', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5795289/' },
    scoliosisScreen: { label: 'Scoliosis Research Society - exame físico, teste de Adams e confirmação pelo ângulo de Cobb', url: 'https://www.srs.org/Patients/Diagnosis-And-Treatment/Diagnosing-Scoliosis' },
    adamsAccuracy: { label: 'Côté et al. 1998 - validade do teste de Adams e do escoliômetro', url: 'https://pubmed.ncbi.nlm.nih.gov/9563110/' },
    kyphosis: { label: 'Katzman et al. 2017 - fortalecimento da coluna e treino postural', url: 'https://pubmed.ncbi.nlm.nih.gov/28689306/' },
    kyphosisMeasurement: { label: 'Manns et al. 2020 - limitações de medidas não radiográficas da cifose', url: 'https://pubmed.ncbi.nlm.nih.gov/33015581/' },
    forwardHead: { label: 'Abdel-Aziem et al. 2022 - estabilização escapular e correção postural', url: 'https://pubmed.ncbi.nlm.nih.gov/35673945/' },
    lordosis: { label: 'Pourahmadi et al. 2024 - estabilidade do core e lordose lombar', url: 'https://pubmed.ncbi.nlm.nih.gov/38654368/' },
    kneeValgus: { label: 'Rostami et al. 2024 - treino neuromuscular STOP-X e valgo dinâmico', url: 'https://pubmed.ncbi.nlm.nih.gov/38383435/' },
  };

  // ── hipóteses ──────────────────────────────────────────────────
  // Escritas como POSSIBILIDADE, com confiança declarada e critério de
  // encaminhamento. Nenhuma afirma diagnóstico, e isso não é excesso de
  // cautela: foto 2D não mede ângulo de Cobb nem curva torácica, e
  // dizer o contrário seria falso.
  function interpretations(metricsList, clinicalScreen) {
    var out = [];
    var front = (metricsList || []).filter(function (m) {
      return m.view === 'frontal' || m.view === 'posterior';
    });
    var side = (metricsList || []).filter(function (m) {
      return m.view === 'lateral_dir' || m.view === 'lateral_esq';
    });
    clinicalScreen = clinicalScreen || {};

    function max(list, key) {
      return list.reduce(function (valor, item) {
        return Math.max(valor, Number(item[key]) || 0);
      }, 0);
    }
    function add(teste, item) { if (teste) out.push(item); }

    var shoulder = max(front, 'shoulderTilt');
    var hip = max(front, 'hipTilt');
    var shift = max(front, 'trunkShiftPct');

    var scoliosisSignals = (shoulder > 3 ? 1 : 0) + (hip > 3 ? 1 : 0) + (shift > 5 ? 1 : 0);
    var autoScoliosis = front.length &&
      (scoliosisSignals >= 2 || shoulder > 6 || hip > 6 || shift > 10);

    var temAtr = clinicalScreen.atrDegrees != null && clinicalScreen.atrDegrees !== '';
    var atr = temAtr ? Number(clinicalScreen.atrDegrees) : null;
    var manualScoliosis = clinicalScreen.adams === 'positive' ||
      (Number.isFinite(atr) && atr >= 5);

    var detalhesManuais = [];
    if (clinicalScreen.adams === 'positive') detalhesManuais.push('teste de Adams positivo');
    if (Number.isFinite(atr)) detalhesManuais.push('rotação do tronco (ATR) de ' + atr + '°');

    add(autoScoliosis || manualScoliosis, {
      code: 'possible_scoliotic_pattern',
      title: 'Triagem positiva para assimetria compatível com padrão escoliótico',
      confidence: manualScoliosis ? 'moderada — exige confirmação clínica' : 'baixa a moderada',
      rationale: (manualScoliosis ? 'A triagem clínica registrou ' + detalhesManuais.join(' e ') + '. ' : '') +
        'A triagem automática encontrou ' + scoliosisSignals + ' de 3 sinais visuais ' +
        '(ombros, pelve e deslocamento do tronco). Esses sinais aumentam a ' +
        'sensibilidade, mas também podem ocorrer por posicionamento ou atitude ' +
        'funcional. Foto 2D e teste de Adams não medem ângulo de Cobb e não fecham diagnóstico.',
      actions: [
        'Repetir as fotos com pés e câmera nivelados.',
        'Realizar avaliação clínica e teste de flexão anterior de Adams por profissional habilitado.',
        'Se houver confirmação clínica, considerar exercícios específicos para escoliose com autocorreção 3D, integração às atividades diárias, estabilização e educação, de forma individualizada.',
      ],
      refer: 'Encaminhar para fisioterapeuta ou médico quando a assimetria persistir, ' +
        'houver gibosidade, progressão, dor importante, sintomas neurológicos ou ' +
        'avaliação de criança/adolescente em crescimento.',
      evidence: [EVIDENCE.scoliosisScreen, EVIDENCE.adamsAccuracy, EVIDENCE.scoliosis],
    });

    var forward = max(side, 'forwardHeadPct');
    var cervicothoracic = max(side, 'cervicothoracicFlexion');

    add(side.length && forward > 18, {
      code: 'forward_head_pattern',
      title: 'Cabeça anteriorizada e complexo cervicoescapular',
      confidence: 'moderada para o padrão visual',
      rationale: 'O deslocamento cabeça-ombro acima do limite operacional sugere cabeça ' +
        'anteriorizada. Pode coexistir com aumento da cifose torácica, mas a foto não ' +
        'confirma hipercifose estrutural.',
      actions: [
        'Avaliar mobilidade cervical e torácica, sintomas e ergonomia.',
        'Priorizar endurance dos flexores cervicais profundos, estabilização escapular, mobilidade torácica e reaprendizado postural, com progressão por tolerância.',
        'Evitar prescrever somente alongamentos sem identificar quais movimentos estão limitados.',
      ],
      refer: 'Encaminhar quando houver dor irradiada, formigamento, perda de força, ' +
        'tontura, trauma ou piora progressiva.',
      evidence: [EVIDENCE.forwardHead],
    });

    add(side.length && (forward > 14 || cervicothoracic > 18), {
      code: 'cervicothoracic_screen_required',
      title: 'Padrão cervicotorácico aparente — medir cifose',
      confidence: 'baixa',
      rationale: 'O modelo identifica orelha, ombro e quadril, mas não possui pontos ' +
        'sobre as vértebras torácicas. O padrão visual pode acompanhar aumento da ' +
        'cifose, porém não permite afirmar hipercifose. Registre uma medida clínica ' +
        'específica antes de concluir.',
      actions: [
        'Medir a curva torácica com método clínico apropriado, como inclinômetro ou flexicurva, e registrar o método.',
        'Avaliar extensão torácica, força dos extensores da coluna, mobilidade dos ombros e capacidade respiratória.',
        'Em idosos, investigar fratura vertebral, osteoporose e perda recente de estatura antes de cargas elevadas.',
      ],
      refer: 'Encaminhar diante de dor súbita, perda de estatura, suspeita de fratura, ' +
        'osteoporose não acompanhada ou deformidade rígida/progressiva.',
      evidence: [EVIDENCE.kyphosisMeasurement],
    });

    add(clinicalScreen.kyphosis === 'positive', {
      code: 'possible_hyperkyphosis_pattern',
      title: 'Triagem clínica positiva para possível hipercifose',
      confidence: 'moderada — exige confirmação clínica',
      rationale: 'O profissional registrou uma triagem clínica positiva' +
        (clinicalScreen.kyphosisMethod ? ' pelo método ' + clinicalScreen.kyphosisMethod : '') +
        (clinicalScreen.kyphosisDegrees != null && clinicalScreen.kyphosisDegrees !== '' &&
          Number.isFinite(Number(clinicalScreen.kyphosisDegrees))
          ? ' com ' + Number(clinicalScreen.kyphosisDegrees) + '°' : '') +
        '. O resultado depende do método, idade e protocolo usados; não equivale ao ' +
        'diagnóstico radiográfico.',
      actions: [
        'Avaliar extensão torácica, força dos extensores da coluna, mobilidade dos ombros e capacidade respiratória.',
        'Quando apropriado, usar fortalecimento progressivo dos extensores da coluna e treino postural supervisionado.',
        'Em idosos, investigar fratura vertebral, osteoporose e perda recente de estatura antes de cargas elevadas.',
      ],
      refer: 'Encaminhar diante de dor súbita, perda de estatura, suspeita de fratura, ' +
        'osteoporose não acompanhada ou deformidade rígida/progressiva.',
      evidence: [EVIDENCE.kyphosisMeasurement, EVIDENCE.kyphosis],
    });

    var hipProjection = max(side, 'hipProjectionPct');
    add(side.length && hipProjection > 14, {
      code: 'possible_hyperlordosis_pattern',
      title: 'Padrão lombo-pélvico - hiperlordose a confirmar',
      confidence: 'baixa',
      rationale: 'A projeção do quadril em relação ao eixo ombro-tornozelo sugere ' +
        'alteração lombo-pélvica, mas os pontos do MediaPipe não identificam as ' +
        'espinhas ilíacas nem medem diretamente a curva lombar.',
      actions: [
        'Confirmar inclinação pélvica, curva lombar, mobilidade de quadril, controle do tronco e presença de dor.',
        'Se confirmado e tolerado, considerar exercícios de estabilidade do core e controle pélvico; associar força de glúteos ou mobilidade de flexores do quadril somente quando a avaliação indicar.',
        'Reavaliar o padrão, sintomas e função em vez de buscar apenas uma postura estética.',
      ],
      refer: 'Encaminhar quando houver dor persistente ou noturna, irradiação, alteração ' +
        'de força/sensibilidade, trauma ou disfunção urinária/intestinal.',
      evidence: [EVIDENCE.lordosis],
    });

    var kneeMedial = max(front, 'kneeMedialPct');
    add(front.length && kneeMedial > 5, {
      code: 'possible_knee_valgus_pattern',
      title: 'Alinhamento medial do joelho - valgo a confirmar',
      confidence: 'moderada para triagem 2D',
      rationale: 'O joelho aparece medializado em relação ao eixo quadril-tornozelo. ' +
        'Isso pode refletir valgo estrutural, posição dos pés ou controle neuromuscular ' +
        'e deve ser confirmado em movimento.',
      actions: [
        'Confirmar em agachamento, step-down, apoio unipodal e aterrissagem, observando também pé e tornozelo.',
        'Aplicar treino progressivo de força de quadril e membros inferiores, equilíbrio, controle neuromuscular e feedback de alinhamento durante tarefas específicas.',
        'Ajustar amplitude, carga e velocidade para manter execução controlada e sem dor.',
      ],
      refer: 'Encaminhar quando houver dor, edema, instabilidade, trauma recente ou ' +
        'assimetria estrutural acentuada.',
      evidence: [EVIDENCE.kneeValgus],
    });

    return out;
  }

  // Resumo de qualidade da captura, gravado junto da análise.
  function quality(metricsList) {
    var lista = metricsList || [];
    if (!lista.length) return { vistas: 0, visibilidadeMedia: 0 };
    // Vista marcada só à mão não tem visibilidade de detector: fica
    // fora da média, em vez de puxá-la para zero.
    var detectadas = lista.filter(function (m) { return !m.semAutomatico; });
    var soma = detectadas.reduce(function (a, m) { return a + (m.quality || 0); }, 0);
    var comAmostras = lista.filter(function (m) { return m.sampleCount; });
    return {
      vistas: lista.length,
      visibilidadeMedia: detectadas.length ? round(soma / detectadas.length) : null,
      vistasManuais: lista.length - detectadas.length,
      quadrosPorVista: comAmostras.length
        ? round(comAmostras.reduce(function (a, m) { return a + m.sampleCount; }, 0) / comAmostras.length)
        : 1,
      // Quantas vistas trouxeram margem de erro. Uma análise em que
      // nenhuma vista teve rajada é menos confiável, e o relatório
      // precisa dizer isso.
      vistasComMargem: comAmostras.length,
    };
  }

  // Rótulos legíveis das vistas, usados no relatório.
  function viewLabel(view) {
    return ({
      frontal: 'Frontal', posterior: 'Posterior',
      lateral_dir: 'Perfil direito', lateral_esq: 'Perfil esquerdo',
    })[view] || view;
  }

  return {
    LM: LM, LIMITES: LIMITES, METRIC_KEYS: METRIC_KEYS, EVIDENCE: EVIDENCE,
    round: round, round4: round4,
    lineAngle: lineAngle, horizontalDeviation: horizontalDeviation,
    verticalDeviation: verticalDeviation, jointAngle: jointAngle,
    lineXAtY: lineXAtY, kneeMedialPct: kneeMedialPct, compactPose: compactPose,
    ESPELHO: ESPELHO, pontosEditaveis: pontosEditaveis, ajustarPontos: ajustarPontos,
    poseModelo: poseModelo, vistaModelo: vistaModelo,
    metrics: metrics, median: median, stdev: stdev, medianMetrics: medianMetrics,
    findings: findings, interpretations: interpretations, quality: quality,
    viewLabel: viewLabel,
  };
}));
