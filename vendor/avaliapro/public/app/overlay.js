'use strict';

// Desenho do esqueleto sobre a foto ou o quadro do vídeo.
//
// Fica separado de core/posture.js de propósito: aquele arquivo é
// cálculo puro e roda no Node, nos testes. Este é canvas, e só faz
// sentido no navegador. No TreinoPro os dois moram no mesmo escopo, o
// que impede testar a conta sem carregar a tela.

var Overlay = (function () {
  // Pares de pontos que formam o esqueleto desenhado.
  var LIGACOES = [
    [11, 12], [11, 23], [12, 24], [23, 24],
    [11, 13], [13, 15], [12, 14], [14, 16],
    [23, 25], [25, 27], [24, 26], [26, 28],
    [27, 29], [27, 31], [28, 30], [28, 32],
    [0, 11], [0, 12],
  ];

  // Pontos exibidos. O rosto inteiro (1–6, 9, 10) fica de fora: são
  // 8 pontos que poluem a imagem e não entram em nenhuma métrica.
  var VISIVEIS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];

  // Articulações destacadas em laranja conforme o achado. Verde =
  // captado e dentro do limite; laranja = ponto a revisar. Duas cores
  // só, porque o desenho é um mapa de "onde olhar", não um segundo
  // relatório.
  var JUNTAS_POR_ACHADO = {
    shoulder_tilt: [11, 12],
    hip_tilt: [23, 24],
    knee_level: [25, 26],
    knee_medial: [25, 26],
    trunk_shift: [11, 12, 23, 24],
    head_offset: [0, 7, 8],
    cervicothoracic_proxy: [0, 7, 8, 11, 12],
    trunk_lean: [11, 12, 23, 24],
    knee_flexion: [25, 26, 27, 28],
    lumbopelvic_projection: [23, 24],
    // funcional
    left_knee_excursion: [25], right_knee_excursion: [26],
    knee_excursion: [25, 26], knee_asymmetry: [25, 26],
    pelvic_motion: [23, 24], pelvic_drop: [23, 24],
    trunk_sway: [11, 12], trunk_compensation: [11, 12, 23, 24],
    limited_depth: [25, 26], depth_asymmetry: [25, 26],
    left_shoulder_range: [11, 13], right_shoulder_range: [12, 14],
    shoulder_asymmetry: [11, 12, 13, 14],
  };

  function juntasEmAlerta(codigos) {
    var set = {};
    (codigos || []).forEach(function (c) {
      (JUNTAS_POR_ACHADO[c] || []).forEach(function (i) { set[i] = true; });
    });
    return set;
  }

  // `pose` é o formato compacto de core/posture.js: [[x, y, vis%], …].
  function desenhar(ctx, pose, largura, altura, codigos, comGuias, preservarFundo) {
    if (!pose || !pose.length) return;
    if (!preservarFundo) {
      ctx.clearRect(0, 0, largura, altura);
    }
    var alerta = juntasEmAlerta(codigos);
    var px = function (p) { return { x: p[0] * largura, y: p[1] * altura }; };

    // Linha de prumo e horizontais de referência. Ajudam a ler o
    // desnível a olho, que é o que o profissional faz depois de
    // desconfiar do número.
    if (comGuias) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = Math.max(1, largura / 600);
      ctx.setLineDash([6, 6]);
      var meioX = (pose[23][0] + pose[24][0]) / 2 * largura;
      ctx.beginPath();
      ctx.moveTo(meioX, 0);
      ctx.lineTo(meioX, altura);
      ctx.stroke();
      [[11, 12], [23, 24], [25, 26]].forEach(function (par) {
        var y = (pose[par[0]][1] + pose[par[1]][1]) / 2 * altura;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(largura, y);
        ctx.stroke();
      });
      ctx.restore();
    }

    // Ossos.
    ctx.save();
    ctx.lineWidth = Math.max(2, largura / 280);
    ctx.lineCap = 'round';
    LIGACOES.forEach(function (l) {
      var a = pose[l[0]];
      var b = pose[l[1]];
      if (!a || !b) return;
      var pa = px(a);
      var pb = px(b);
      ctx.strokeStyle = (alerta[l[0]] || alerta[l[1]])
        ? 'rgba(255,168,46,0.95)' : 'rgba(63,191,127,0.85)';
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    });

    // Articulações, com anel escuro para não sumirem sobre pele clara.
    var raio = Math.max(3, largura / 170);
    VISIVEIS.forEach(function (i) {
      var p = pose[i];
      if (!p) return;
      var q = px(p);
      // Visibilidade baixa é desenhada esmaecida: o ponto existe, mas
      // o modelo não o viu bem, e a medida que depende dele vale menos.
      var vis = p[2] == null ? 100 : p[2];
      ctx.globalAlpha = vis < 45 ? 0.35 : 1;
      ctx.fillStyle = alerta[i] ? '#ffa82e' : '#3fbf7f';
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = Math.max(1, largura / 500);
      ctx.beginPath();
      ctx.arc(q.x, q.y, raio, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // ── linha de prumo lateral, ajustável à mão (2026-09-15) ────────
  // Pedido do dono: o MediaPipe não tem ponto sobre as vértebras
  // torácicas, então não existe como medir hipercifose de verdade — o
  // que dá pra oferecer é o prumo CLÍNICO clássico (uma vertical
  // ancorada no calcanhar/entre os pés, contra a qual cabeça/ombro/
  // quadril são lidos a olho), ajustável à mão porque a estimativa do
  // MediaPipe pro tornozelo nem sempre cai exatamente no calcanhar.
  // Só faz sentido na vista LATERAL (frontal/posterior já têm a própria
  // linha de prumo vertical em desenhar() acima, ancorada no quadril,
  // servindo outro propósito — ler desnível de ombro/quadril/joelho).
  //
  // As distâncias mostradas (ver distanciasDoPrumoLateral) são a
  // distância horizontal crua até a linha, em % da LARGURA DA IMAGEM —
  // de propósito uma conta mais simples que os percentuais oficiais de
  // core/posture.js (que são relativos ao tronco, não à imagem, e usam
  // coordenadas corrigidas por aspect ratio). Não são a mesma régua, e
  // por isso NUNCA usam a cor verde/laranja de rotulosMedidas — não
  // existe limiar operacional validado pra "distância até um prumo
  // ajustado à mão", só um número de referência visual. Cor neutra
  // (azul), sempre.
  var COR_PRUMO = 'rgba(56,189,248,0.95)';

  function indiceTornozelo(view) { return view === 'lateral_dir' ? 28 : 27; }

  // Âncora padrão (antes de qualquer ajuste manual): a estimativa do
  // MediaPipe pro tornozelo do lado que a vista mostra.
  function prumoXPadrao(pose, view) {
    var p = pose[indiceTornozelo(view)];
    return p ? p[0] : 0.5;
  }

  function desenharLinhaPrumoLateral(ctx, xNorm, pose, view, largura, altura) {
    var x = xNorm * largura;
    ctx.save();
    ctx.strokeStyle = COR_PRUMO;
    ctx.lineWidth = Math.max(2, largura / 400);
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, altura);
    ctx.stroke();
    ctx.restore();

    // Alça na altura do tornozelo — indica onde "pegar" pra arrastar.
    var pTornozelo = pose[indiceTornozelo(view)];
    var yAlca = pTornozelo ? pTornozelo[1] * altura : altura * 0.92;
    ctx.save();
    ctx.fillStyle = COR_PRUMO;
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, yAlca, Math.max(7, largura / 60), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    desenharDistanciasDoPrumoLateral(ctx, xNorm, pose, view, largura, altura);
  }

  var PONTOS_DISTANCIA_PRUMO = [
    { indices: { lateral_dir: 8, lateral_esq: 7 }, rotulo: 'cabeça' },
    { indices: { lateral_dir: 12, lateral_esq: 11 }, rotulo: 'ombro' },
    { indices: { lateral_dir: 24, lateral_esq: 23 }, rotulo: 'quadril' },
  ];

  function desenharDistanciasDoPrumoLateral(ctx, xNorm, pose, view, largura, altura) {
    var fonte = Math.max(11, Math.round(largura / 38));
    ctx.save();
    ctx.font = '600 ' + fonte + 'px system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    PONTOS_DISTANCIA_PRUMO.forEach(function (item) {
      var idx = item.indices[view];
      var p = pose[idx];
      if (!p) return;
      var distNorm = p[0] - xNorm; // positivo = ponto à frente do prumo (direita na imagem)
      var distPct = Math.abs(distNorm) * 100;
      var texto = item.rotulo + ' ' + (distNorm >= 0 ? '→' : '←') + ' ' + distPct.toFixed(1) + '%';

      var px = p[0] * largura;
      var py = p[1] * altura;
      var ladoTexto = xNorm > 0.5 ? -1 : 1; // afasta o texto do prumo, tenta não cobrir o corpo
      var xTexto = px + ladoTexto * (fonte * 0.6);
      ctx.textAlign = ladoTexto > 0 ? 'left' : 'right';

      var largTexto = ctx.measureText(texto).width;
      var padX = fonte * 0.35, padY = fonte * 0.25;
      var xCaixa = ladoTexto > 0 ? xTexto - padX : xTexto - largTexto - padX;
      ctx.fillStyle = 'rgba(15,23,42,0.72)';
      retanguloArredondado(ctx, xCaixa, py - fonte / 2 - padY, largTexto + padX * 2, fonte + padY * 2, fonte * 0.3);
      ctx.fill();

      ctx.fillStyle = COR_PRUMO;
      ctx.fillText(texto, xTexto, py);
    });
    ctx.restore();
  }

  // ── rótulos de medida NO PONTO avaliado (2026-09-14) ────────────
  // Pedido do dono: a tabela "Medidas" já mostra os números, mas fica
  // longe da foto — quer o grau/percentual junto do ponto do corpo que
  // gerou aquele número, com cor indicando se está dentro do limite
  // operacional (mesmo LIMITES de core/posture.js, a mesma régua que já
  // decide os achados) ou fora dele. Cores só duas, de propósito — verde
  // e laranja já são a linguagem visual do esqueleto acima; um terceiro
  // esquema de cor só pro rótulo confundiria mais do que ajudaria.
  function ponto(pose, i) {
    var p = pose[i];
    return p ? { x: p[0], y: p[1] } : null;
  }
  function meio(pose, a, b) {
    var pa = ponto(pose, a), pb = ponto(pose, b);
    if (!pa || !pb) return null;
    return { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
  }
  function meioDeMeios(pose, par1, par2) {
    var m1 = meio(pose, par1[0], par1[1]);
    var m2 = meio(pose, par2[0], par2[1]);
    if (!m1 || !m2) return null;
    return { x: (m1.x + m2.x) / 2, y: (m1.y + m2.y) / 2 };
  }

  // `dx`/`dy` são deslocamento do rótulo em relação à âncora, como
  // fração da LARGURA da imagem (os dois, mesmo dy) — assim o
  // afastamento escala igual em foto larga ou estreita, em vez de ficar
  // desproporcional numa vista vertical (lateral) vs horizontal.
  var METRICA_INFO = {
    shoulderTilt: { unidade: '°', dy: -0.06, ancora: function (p) { return meio(p, 11, 12); } },
    hipTilt: { unidade: '°', dx: 0.1, ancora: function (p) { return meio(p, 23, 24); } },
    kneeLevel: { unidade: '°', dx: -0.1, ancora: function (p) { return meio(p, 25, 26); } },
    trunkShiftPct: { unidade: '%', dx: 0.12, ancora: function (p) { return meioDeMeios(p, [11, 12], [23, 24]); } },
    kneeMedialPct: {
      unidade: '%', dx: 0.1, dy: 0.045,
      ancora: function (p, v) {
        var lado = (v.rightKneeMedialPct || 0) >= (v.leftKneeMedialPct || 0) ? 26 : 25;
        return ponto(p, lado);
      },
    },
    forwardHeadPct: {
      unidade: '%', dy: -0.055,
      ancora: function (p, v) { return ponto(p, v.view === 'lateral_dir' ? 8 : 7); },
    },
    cervicothoracicFlexion: {
      unidade: '°', dx: 0.08, dy: -0.02,
      ancora: function (p, v) { return ponto(p, v.view === 'lateral_dir' ? 12 : 11); },
    },
    trunkLean: {
      unidade: '°', dx: 0.09,
      ancora: function (p, v) {
        return meio(p, v.view === 'lateral_dir' ? 12 : 11, v.view === 'lateral_dir' ? 24 : 23);
      },
    },
    kneeFlexion: {
      unidade: '°', dx: 0.09,
      ancora: function (p, v) { return ponto(p, v.view === 'lateral_dir' ? 26 : 25); },
    },
    hipProjectionPct: {
      unidade: '%', dx: -0.09,
      ancora: function (p, v) { return ponto(p, v.view === 'lateral_dir' ? 24 : 23); },
    },
  };

  function retanguloArredondado(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // `v` é o objeto de medidas de UMA vista (o mesmo formato de
  // core/posture.js `metrics()`/`medianMetrics()` — tem `.view`, `.pose`
  // e as métricas daquela vista). Chamado depois de `desenhar()`, sobre
  // o mesmo canvas (preserva o esqueleto já pintado).
  function rotulosMedidas(ctx, v, largura, altura) {
    if (!v || !v.pose) return;
    var lateral = v.view === 'lateral_dir' || v.view === 'lateral_esq';
    var chaves = lateral
      ? ['forwardHeadPct', 'cervicothoracicFlexion', 'trunkLean', 'kneeFlexion', 'hipProjectionPct']
      : ['shoulderTilt', 'hipTilt', 'kneeLevel', 'trunkShiftPct', 'kneeMedialPct'];
    var limites = (typeof AvaliaProPostura !== 'undefined' && AvaliaProPostura.LIMITES) || {};

    ctx.save();
    var fonte = Math.max(12, Math.round(largura / 32));
    ctx.font = '700 ' + fonte + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    chaves.forEach(function (chave) {
      var valor = v[chave];
      if (valor == null) return;
      var info = METRICA_INFO[chave];
      var ancora = info.ancora(v.pose, v);
      if (!ancora) return;

      var dentro = limites[chave] == null || valor <= limites[chave];
      var x = ancora.x * largura + (info.dx || 0) * largura;
      var y = ancora.y * altura + (info.dy || 0) * largura;

      var texto = UI.num(valor) + info.unidade;
      var largTexto = ctx.measureText(texto).width;
      var padX = fonte * 0.42, padY = fonte * 0.3;

      ctx.fillStyle = dentro ? 'rgba(47,158,68,0.94)' : 'rgba(224,90,42,0.96)';
      retanguloArredondado(ctx, x - largTexto / 2 - padX, y - fonte / 2 - padY,
        largTexto + padX * 2, fonte + padY * 2, fonte * 0.35);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#fff';
      ctx.fillText(texto, x, y + 1);
    });
    ctx.restore();
  }

  // Rótulos de medida sobre o quadro do vídeo funcional.
  function rotulos(ctx, linhas, largura, altura) {
    if (!linhas || !linhas.length) return;
    ctx.save();
    var fonte = Math.max(11, Math.round(largura / 42));
    ctx.font = '600 ' + fonte + 'px system-ui, sans-serif';
    var alturaLinha = fonte * 1.45;
    var maior = Math.max.apply(null, linhas.map(function (t) { return ctx.measureText(t).width; }));
    var pad = fonte * 0.6;
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(pad, pad, maior + pad * 2, alturaLinha * linhas.length + pad);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top';
    linhas.forEach(function (t, i) {
      ctx.fillText(t, pad * 2, pad * 1.5 + i * alturaLinha);
    });
    ctx.restore();
  }

  return {
    desenhar: desenhar,
    rotulos: rotulos,
    rotulosMedidas: rotulosMedidas,
    linhaPrumoLateral: desenharLinhaPrumoLateral,
    prumoXPadrao: prumoXPadrao,
    LIGACOES: LIGACOES,
    VISIVEIS: VISIVEIS,
    juntasEmAlerta: juntasEmAlerta,
  };
}());
