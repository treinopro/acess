'use strict';

// ─────────────────────────────────────────────────────────────────
// Gráficos de evolução (item 2 do pedido).
//
// SVG gerado à mão, sem biblioteca: o app roda offline no notebook e
// carregar um bundle de gráficos só para desenhar uma linha com 3 a 10
// pontos custaria mais que o app inteiro.
//
// Duas decisões que mudam a leitura, e que o gráfico do TreinoPro não
// toma:
//
//  • O eixo X é TEMPO REAL, não a posição na lista. Avaliações não
//    acontecem em intervalo regular — uma em fevereiro, outra em maio
//    e outra na semana seguinte. Espaçar os três pontos igualmente
//    desenharia uma queda constante onde houve uma queda em três
//    meses e depois estabilidade em sete dias. A inclinação da linha
//    tem de significar velocidade de mudança.
//
//  • O eixo Y não começa em zero, mas também não é colado nos dados:
//    usa uma folga de 8% e escala mínima, senão uma oscilação de 200 g
//    no peso vira um despenhadeiro. Zero forçado teria o problema
//    oposto — achataria toda variação de %G numa linha reta.
// ─────────────────────────────────────────────────────────────────

var Graficos = (function () {
  // Cores das marcas. Fixas em hex e não herdadas do tema da interface
  // porque foram validadas como paleta de dados (banda de luminosidade,
  // contraste com a superfície e separação para daltonismo) — o azul da
  // interface não passa nesses testes.
  var CORES = {
    claro: { s1: '#2a78d6', s2: '#eb6834', grade: '#d7dde7', texto: '#5d6b7d', superficie: '#ffffff' },
    escuro: { s1: '#3987e5', s2: '#d95926', grade: '#2a323d', texto: '#93a1b3', superficie: '#1e242c' },
  };

  function tema() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? CORES.escuro : CORES.claro;
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function dias(iso) {
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    return isNaN(d.getTime()) ? 0 : d.getTime() / 86400000;
  }

  // Marcas de eixo em números redondos. "12,5 / 15 / 17,5" lê melhor
  // que "12,37 / 15,02 / 17,68".
  function passoBonito(bruto) {
    var exp = Math.floor(Math.log10(bruto));
    var base = Math.pow(10, exp);
    var n = bruto / base;
    var passo = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return passo * base;
  }

  function marcasY(min, max, alvo) {
    var span = max - min;
    if (span <= 0) return [min];
    var passo = passoBonito(span / (alvo || 4));
    var inicio = Math.ceil(min / passo) * passo;
    var out = [];
    for (var v = inicio; v <= max + passo * 0.001 && out.length < 12; v += passo) {
      out.push(Math.round(v * 1000) / 1000);
    }
    return out;
  }

  function fmt(v, casas) {
    if (v == null) return '—';
    var n = Number(v);
    if (!isFinite(n)) return String(v);
    var c = casas != null ? casas
      : Math.abs(n) >= 100 ? 0 : Math.abs(n) < 1 ? 2 : 1;
    return n.toFixed(c).replace('.', ',');
  }

  function dataCurta(iso) {
    var p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : iso;
  }

  // ── linha de evolução ────────────────────────────────────────
  // `serie`: [{ data, valor }] — pontos com valor null são pulados,
  // e a linha se conecta por cima do buraco em vez de mergulhar a zero.
  function linha(serie, opcoes) {
    opcoes = opcoes || {};
    var c = tema();
    var pontos = (serie || []).filter(function (p) { return p.valor != null; });
    if (pontos.length < 2) {
      return '<div class="vazio" style="padding:16px;">' +
        (pontos.length ? 'Só uma medida — o gráfico aparece a partir de duas.'
          : 'Sem medidas para desenhar.') + '</div>';
    }

    var L = 44, R = 52, T = 14, B = 26;   // margens
    var W = 340, H = 130;
    var iw = W - L - R;
    var ih = H - T - B;

    var xs = pontos.map(function (p) { return dias(p.data); });
    var ys = pontos.map(function (p) { return Number(p.valor); });
    var x0 = Math.min.apply(null, xs);
    var x1 = Math.max.apply(null, xs);
    if (x1 === x0) x1 = x0 + 1;

    var yMin = Math.min.apply(null, ys);
    var yMax = Math.max.apply(null, ys);
    var span = yMax - yMin;
    // Escala mínima: sem ela, três medidas de 82,1 / 82,0 / 82,2 kg
    // desenhariam um zigue-zague dramático de variação irrelevante.
    var minSpan = Math.max(Math.abs(yMax) * 0.02, opcoes.escalaMinima || 0.5);
    if (span < minSpan) {
      var meio = (yMax + yMin) / 2;
      yMin = meio - minSpan / 2;
      yMax = meio + minSpan / 2;
      span = minSpan;
    }
    var folga = span * 0.08;
    yMin -= folga; yMax += folga;

    var px = function (v) { return L + (v - x0) / (x1 - x0) * iw; };
    var py = function (v) { return T + ih - (v - yMin) / (yMax - yMin) * ih; };

    var coords = pontos.map(function (p, i) {
      return { x: px(xs[i]), y: py(ys[i]), valor: ys[i], data: p.data };
    });

    var d = coords.map(function (p, i) {
      return (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1);
    }).join(' ');

    var area = d + ' L' + coords[coords.length - 1].x.toFixed(1) + ' ' + (T + ih) +
      ' L' + coords[0].x.toFixed(1) + ' ' + (T + ih) + ' Z';

    var cor = opcoes.cor || c.s1;
    var svg = [];
    svg.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' +
      esc(opcoes.titulo || 'Evolução') + '">');

    // Grade: hairline sólida, recuada. Nunca tracejada.
    marcasY(yMin + folga, yMax - folga, 3).forEach(function (v) {
      var y = py(v).toFixed(1);
      svg.push('<line x1="' + L + '" y1="' + y + '" x2="' + (L + iw) + '" y2="' + y +
        '" stroke="' + c.grade + '" stroke-width="1"/>');
      svg.push('<text x="' + (L - 6) + '" y="' + (Number(y) + 3.5) +
        '" text-anchor="end" font-size="9" fill="' + c.texto + '">' + esc(fmt(v)) + '</text>');
    });

    // Área: lavagem a 10%, nunca bloco saturado.
    svg.push('<path d="' + area + '" fill="' + cor + '" fill-opacity="0.10"/>');
    svg.push('<path d="' + d + '" fill="none" stroke="' + cor +
      '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');

    // Marcadores com anel na cor da superfície, para continuarem
    // legíveis onde a linha passa por baixo.
    coords.forEach(function (p) {
      svg.push('<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) +
        '" r="4" fill="' + cor + '" stroke="' + c.superficie + '" stroke-width="2"/>');
    });

    // Rótulo só na ponta — valor em cima de cada ponto viraria ruído.
    // Texto usa cor de texto, não a cor da série.
    var ult = coords[coords.length - 1];
    svg.push('<text x="' + (ult.x + 8) + '" y="' + (ult.y + 3.5) +
      '" font-size="11" font-weight="600" fill="' + c.texto + '">' +
      esc(fmt(ult.valor) + (opcoes.unidade || '')) + '</text>');

    // Datas das pontas no eixo X. Intermediárias ficam no tooltip.
    svg.push('<text x="' + L + '" y="' + (H - 8) + '" font-size="9" fill="' + c.texto + '">' +
      esc(dataCurta(pontos[0].data)) + '</text>');
    svg.push('<text x="' + (L + iw) + '" y="' + (H - 8) +
      '" text-anchor="end" font-size="9" fill="' + c.texto + '">' +
      esc(dataCurta(pontos[pontos.length - 1].data)) + '</text>');

    // Camada de interação: um alvo por ponto, bem maior que o
    // marcador, para o tooltip nativo aparecer sem exigir mira.
    coords.forEach(function (p) {
      svg.push('<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) +
        '" r="11" fill="transparent"><title>' +
        esc(dataCurta(p.data) + ' — ' + fmt(p.valor) + (opcoes.unidade || '')) +
        '</title></circle>');
    });

    svg.push('</svg>');
    return svg.join('');
  }

  // ── duas séries (assimetria direito × esquerdo) ──────────────
  function duasLinhas(serie, opcoes) {
    opcoes = opcoes || {};
    var c = tema();
    var pts = (serie || []).filter(function (p) {
      return p.direito != null && p.esquerdo != null;
    });
    if (pts.length < 2) {
      return '<div class="vazio" style="padding:16px;">Sem medidas suficientes.</div>';
    }

    var L = 44, R = 58, T = 14, B = 26, W = 340, H = 130;
    var iw = W - L - R, ih = H - T - B;

    var xs = pts.map(function (p) { return dias(p.data); });
    var todos = pts.map(function (p) { return p.direito; })
      .concat(pts.map(function (p) { return p.esquerdo; }));
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    if (x1 === x0) x1 = x0 + 1;
    var yMin = Math.min.apply(null, todos), yMax = Math.max.apply(null, todos);
    var span = Math.max(yMax - yMin, 1);
    yMin -= span * 0.12; yMax += span * 0.12;

    var px = function (v) { return L + (v - x0) / (x1 - x0) * iw; };
    var py = function (v) { return T + ih - (v - yMin) / (yMax - yMin) * ih; };

    function caminho(chave) {
      return pts.map(function (p, i) {
        return (i ? 'L' : 'M') + px(xs[i]).toFixed(1) + ' ' + py(p[chave]).toFixed(1);
      }).join(' ');
    }

    var svg = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' +
      esc(opcoes.titulo || 'Assimetria') + '">'];

    marcasY(yMin, yMax, 3).forEach(function (v) {
      var y = py(v).toFixed(1);
      svg.push('<line x1="' + L + '" y1="' + y + '" x2="' + (L + iw) + '" y2="' + y +
        '" stroke="' + c.grade + '" stroke-width="1"/>');
      svg.push('<text x="' + (L - 6) + '" y="' + (Number(y) + 3.5) +
        '" text-anchor="end" font-size="9" fill="' + c.texto + '">' + esc(fmt(v)) + '</text>');
    });

    [['direito', c.s1, 'D'], ['esquerdo', c.s2, 'E']].forEach(function (s) {
      svg.push('<path d="' + caminho(s[0]) + '" fill="none" stroke="' + s[1] +
        '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
      pts.forEach(function (p, i) {
        svg.push('<circle cx="' + px(xs[i]).toFixed(1) + '" cy="' + py(p[s[0]]).toFixed(1) +
          '" r="4" fill="' + s[1] + '" stroke="' + c.superficie + '" stroke-width="2">' +
          '<title>' + esc(s[2] + ' · ' + dataCurta(p.data) + ' — ' + fmt(p[s[0]]) +
            (opcoes.unidade || '')) + '</title></circle>');
      });
      // Rótulo direto na ponta: com duas séries a identidade não pode
      // depender só da cor.
      var ultimo = pts[pts.length - 1];
      svg.push('<text x="' + (L + iw + 7) + '" y="' + (py(ultimo[s[0]]) + 3.5) +
        '" font-size="10" font-weight="600" fill="' + c.texto + '">' +
        esc(s[2] + ' ' + fmt(ultimo[s[0]])) + '</text>');
    });

    svg.push('<text x="' + L + '" y="' + (H - 8) + '" font-size="9" fill="' + c.texto + '">' +
      esc(dataCurta(pts[0].data)) + '</text>');
    svg.push('<text x="' + (L + iw) + '" y="' + (H - 8) +
      '" text-anchor="end" font-size="9" fill="' + c.texto + '">' +
      esc(dataCurta(pts[pts.length - 1].data)) + '</text>');
    svg.push('</svg>');

    // Legenda: obrigatória com duas séries. A cor fica no ponto ao
    // lado do texto, nunca no texto.
    var legenda = '<div style="display:flex;gap:14px;font-size:11.5px;color:var(--suave);margin-top:4px;">' +
      '<span><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' +
      c.s1 + ';margin-right:5px;"></span>Direito</span>' +
      '<span><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' +
      c.s2 + ';margin-right:5px;"></span>Esquerdo</span></div>';

    return svg.join('') + legenda;
  }

  // ── série temporal de um teste funcional ─────────────────────
  // Ângulo articular ao longo do vídeo, com o instante de pico
  // marcado. Aqui o X é o tempo do vídeo em segundos.
  function serieTemporal(serie, chave, opcoes) {
    opcoes = opcoes || {};
    var c = tema();
    var pts = (serie || []).filter(function (f) { return Number.isFinite(f[chave]); });
    if (pts.length < 3) return '<div class="vazio" style="padding:14px;">Série muito curta.</div>';

    var L = 40, R = 12, T = 12, B = 22, W = 340, H = 120;
    var iw = W - L - R, ih = H - T - B;

    var t0 = pts[0].t, t1 = pts[pts.length - 1].t || (t0 + 1);
    var vals = pts.map(function (f) { return f[chave]; });
    var yMin = Math.min.apply(null, vals), yMax = Math.max.apply(null, vals);
    var span = Math.max(yMax - yMin, 2);
    yMin -= span * 0.08; yMax += span * 0.08;

    var px = function (t) { return L + (t - t0) / (t1 - t0 || 1) * iw; };
    var py = function (v) { return T + ih - (v - yMin) / (yMax - yMin) * ih; };

    var d = pts.map(function (f, i) {
      return (i ? 'L' : 'M') + px(f.t).toFixed(1) + ' ' + py(f[chave]).toFixed(1);
    }).join(' ');

    var svg = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' +
      esc(opcoes.titulo || 'Série') + '">'];

    marcasY(yMin, yMax, 3).forEach(function (v) {
      var y = py(v).toFixed(1);
      svg.push('<line x1="' + L + '" y1="' + y + '" x2="' + (L + iw) + '" y2="' + y +
        '" stroke="' + c.grade + '" stroke-width="1"/>');
      svg.push('<text x="' + (L - 5) + '" y="' + (Number(y) + 3.5) +
        '" text-anchor="end" font-size="9" fill="' + c.texto + '">' + esc(fmt(v, 0)) + '</text>');
    });

    svg.push('<path d="' + d + '" fill="none" stroke="' + (opcoes.cor || c.s1) +
      '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');

    // Instante de maior exigência do movimento — é o quadro de onde
    // saem as medidas do teste, então precisa ser localizável no
    // gráfico.
    if (opcoes.pico != null) {
      var x = px(opcoes.pico).toFixed(1);
      svg.push('<line x1="' + x + '" y1="' + T + '" x2="' + x + '" y2="' + (T + ih) +
        '" stroke="' + c.texto + '" stroke-width="1" stroke-opacity="0.5"/>');
      svg.push('<text x="' + x + '" y="' + (T - 2) + '" text-anchor="middle" font-size="9" fill="' +
        c.texto + '">pico</text>');
    }

    svg.push('<text x="' + L + '" y="' + (H - 6) + '" font-size="9" fill="' + c.texto + '">0s</text>');
    svg.push('<text x="' + (L + iw) + '" y="' + (H - 6) +
      '" text-anchor="end" font-size="9" fill="' + c.texto + '">' +
      esc(fmt(t1, 1)) + 's</text>');
    svg.push('</svg>');
    return svg.join('');
  }

  return { linha: linha, duasLinhas: duasLinhas, serieTemporal: serieTemporal, fmt: fmt };
}());
