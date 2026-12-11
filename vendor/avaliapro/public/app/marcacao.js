'use strict';

// ─────────────────────────────────────────────────────────────────
// Marcação manual do tronco (vista posterior) + índice POTSI.
// 8 marcadores arrastáveis sobre a foto; o índice recalcula ao vivo.
// O cálculo é o de core/potsi.js (mesmo arquivo dos testes do Node).
// É TRIAGEM de simetria, não diagnóstico.
// ─────────────────────────────────────────────────────────────────

var Marcacao = (function () {
  var esc = UI.esc;

  // [chave, rótulo, x0, y0] — posição inicial em fração da imagem
  var DEFS = [
    ['c7', 'C7', 0.50, 0.20],
    ['acromioE', 'Acrômio E', 0.30, 0.22], ['acromioD', 'Acrômio D', 0.70, 0.22],
    ['axilaE', 'Axila E', 0.34, 0.33], ['axilaD', 'Axila D', 0.66, 0.33],
    ['cinturaE', 'Cintura E', 0.37, 0.48], ['cinturaD', 'Cintura D', 0.63, 0.48],
    ['gluteo', 'Fenda glútea', 0.50, 0.62],
  ];
  var COR = '#3fbf7f';

// ── Guia visual: desenho humanoide (vista posterior) com o local de cada ponto ──
// Coordenadas no viewBox 0 0 200 250: [x, y, rótulo curto, título, como achar]
var __GUIA = {
  c7:       [100, 63,  'C7',     'C7 — vértebra proeminente', 'O osso que mais “sobressai” na base do pescoço, na linha do meio das costas. Incline a cabeça para a frente para senti-lo.'],
  acromioE: [58,  76,  'Acr. E', 'Acrômio esquerdo (da imagem)', 'A ponta alta e lateral do ombro, onde o osso do ombro forma uma “quina”.'],
  acromioD: [142, 76,  'Acr. D', 'Acrômio direito (da imagem)', 'A ponta alta e lateral do ombro, onde o osso do ombro forma uma “quina”.'],
  axilaE:   [69,  114, 'Axila E', 'Prega da axila esquerda (da imagem)', 'Onde a dobra do braço encontra as costas, vista por trás, na altura da axila.'],
  axilaD:   [131, 114, 'Axila D', 'Prega da axila direita (da imagem)', 'Onde a dobra do braço encontra as costas, vista por trás, na altura da axila.'],
  cinturaE: [76,  172, 'Cint. E', 'Cintura esquerda (da imagem)', 'Ponto mais estreito do contorno lateral do tronco (o “vão” entre costelas e quadril).'],
  cinturaD: [124, 172, 'Cint. D', 'Cintura direita (da imagem)', 'Ponto mais estreito do contorno lateral do tronco (o “vão” entre costelas e quadril).'],
  gluteo:   [100, 226, 'Fenda',  'Fenda glútea', 'Início (parte de cima) da dobra entre os glúteos, na linha do meio.']
};
function __guiaHtml(sel, compacta, esc) {
  var corpo = 'rgba(150,165,185,.28)', traco = '#8a97a8', C = '#3fbf7f', S = '#ffd23f';
  var svg = '<svg viewBox="0 0 200 250" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;max-height:' + (compacta ? '190' : '330') + 'px;display:block">' +
    '<g fill="' + corpo + '" stroke="' + traco + '" stroke-width="1.2" stroke-linejoin="round">' +
    '<ellipse cx="100" cy="30" rx="17" ry="21"/><rect x="92" y="48" width="16" height="16" rx="6"/>' +
    '<path d="M62 72 Q80 60 100 62 Q120 60 138 72 L134 128 Q128 150 124 172 Q126 195 136 214 Q120 240 100 240 Q80 240 64 214 Q74 195 76 172 Q72 150 66 128 Z"/>' +
    '<path d="M62 72 Q46 80 42 120 L36 190 L48 192 L56 130 Q60 100 66 90 Z"/>' +
    '<path d="M138 72 Q154 80 158 120 L164 190 L152 192 L144 130 Q140 100 134 90 Z"/></g>' +
    '<g stroke="' + C + '" stroke-width="1" stroke-dasharray="3 3" fill="none" opacity=".8">' +
    '<line x1="100" y1="63" x2="100" y2="226"/><line x1="58" y1="76" x2="142" y2="76"/>' +
    '<line x1="69" y1="114" x2="131" y2="114"/><line x1="76" y1="172" x2="124" y2="172"/></g>';
  Object.keys(__GUIA).forEach(function (k) {
    var g = __GUIA[k], on = k === sel, esq = g[0] < 100, meio = g[0] === 100;
    svg += '<g data-k="' + k + '" style="cursor:pointer">' +
      '<circle cx="' + g[0] + '" cy="' + g[1] + '" r="14" fill="transparent"/>' +
      (on ? '<circle cx="' + g[0] + '" cy="' + g[1] + '" r="10" fill="none" stroke="' + S + '" stroke-width="2"/>' : '') +
      '<circle cx="' + g[0] + '" cy="' + g[1] + '" r="' + (on ? 5 : 3.6) + '" fill="' + (on ? S : C) + '"/>' +
      '<text x="' + (meio ? g[0] + 9 : (esq ? g[0] - 9 : g[0] + 9)) + '" y="' + (g[1] + 3) + '" font-size="8.5" font-weight="' + (on ? 700 : 500) + '" ' +
      'text-anchor="' + (meio ? 'start' : (esq ? 'end' : 'start')) + '" fill="' + (on ? S : '#c3ccd8') + '" font-family="sans-serif">' + esc(g[2]) + '</text></g>';
  });
  svg += '<text x="6" y="246" font-size="8" fill="#9aa4b2" font-family="sans-serif">E = esquerda da imagem</text>' +
    '<text x="194" y="246" font-size="8" fill="#9aa4b2" text-anchor="end" font-family="sans-serif">D = direita</text></svg>';
  var g = __GUIA[sel];
  var txt = '<div style="font-size:11px;line-height:1.35"><div style="font-weight:700;color:' + S + ';font-size:12px;margin-bottom:3px">' + esc(g[3]) + '</div>' +
    '<div style="opacity:.85">' + esc(g[4]) + '</div>' +
    '<div style="opacity:.6;margin-top:6px">Visto de COSTAS: o lado esquerdo da foto é o esquerdo da imagem.</div></div>';
  return compacta
    ? '<div style="display:flex;gap:10px;align-items:center"><div style="flex:0 0 38%">' + svg + '</div><div style="flex:1">' + txt + '</div></div>'
    : '<div>' + svg + '</div><div style="margin-top:8px">' + txt + '</div>';
}

  // img: HTMLImageElement já carregado (ex.: MP.imagem(API.midia(id)))
  // opcoes: { avaliacaoId, aoSalvar(potsi), aoRemover() } — com avaliacaoId a
  // marcação é carregada/gravada na avaliação (rota /avaliacoes/:id/potsi).
  async function abrir(img, titulo, opcoes) {
    opcoes = opcoes || {};
    var W = img.naturalWidth, H = img.naturalHeight;
    var pts = {};
    DEFS.forEach(function (d) { pts[d[0]] = { x: d[2] * W, y: d[3] * H }; });
    var salvo = null;
    if (opcoes.avaliacaoId) {
      try {
        salvo = (await API.get('/avaliacoes/' + opcoes.avaliacaoId + '/potsi')).potsi;
        DEFS.forEach(function (d) {
          var q = salvo.pontos[d[0]];
          if (q) pts[d[0]] = { x: q.x * W, y: q.y * H };
        });
      } catch (e) { salvo = null; /* 404 = ainda não há marcação */ }
    }

    var c = UI.abrirModal(
      '<h3>' + esc(titulo || 'Marcação do tronco — vista posterior') + '</h3>' +
      '<p class="nota">Escolha o ponto nos botões ou no <b>desenho</b> (ele mostra onde marcar) e arraste ' +
      '<b>em qualquer lugar</b> da foto: o ponto acompanha o dedo sem ficar embaixo dele, e a lupa mostra o local exato.</p>' +
      '<div id="mrcLayout" style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
      '<div id="mrcMain" style="flex:2 1 340px;min-width:0">' +
      '<div id="mrcChips" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div>' +
      '<canvas id="mrcCv" style="width:100%;max-height:70vh;touch-action:none;' +
      'object-fit:contain;background:#000;border-radius:8px"></canvas>' +
      '<div style="display:flex;gap:6px;align-items:center;margin-top:8px">' +
      '<span class="nota" style="flex:1">Ajuste fino do ponto selecionado</span>' +
      '<button type="button" class="btn contorno pequeno" data-aj="-1,0">◀</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="0,-1">▲</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="0,1">▼</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="1,0">▶</button></div>' +
      '</div><div id="mrcGuia" style="flex:1 1 190px;min-width:170px;background:rgba(255,255,255,.04);' +
      'border-radius:10px;padding:10px"></div></div>' +
      '<div id="mrcRes" style="margin-top:10px"></div>' +
      '<div class="acoes" style="margin-top:10px">' +
      (opcoes.avaliacaoId
        ? '<button class="btn verde" id="mrcGravar">Salvar na avaliação</button>' +
          (salvo ? '<button class="btn perigo pequeno" id="mrcRemover">Remover marcação</button>' : '')
        : '') +
      '<button class="btn contorno" id="mrcSalvar">Salvar imagem marcada</button>' +
      '<button class="btn" data-fechar-modal>Fechar</button></div>',
      { largo: true });

    var cv = c.querySelector('#mrcCv');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    var sel = DEFS[0][0], ativo = false, ancora = null, base = null;
    var COR_SEL = '#ffd23f';

    // escala imagem→tela: marcadores e traços têm tamanho fixo NA TELA
    // (≈11 px de raio), senão numa foto grande no celular viram pontinhos.
    function escala() {
      var b = cv.getBoundingClientRect();
      return Math.min(b.width / W, b.height / H) || 1;
    }
    function limitar(p) { return { x: Math.max(0, Math.min(W, p.x)), y: Math.max(0, Math.min(H, p.y)) }; }

    function linha(x1, y1, x2, y2) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    function chips() {
      var el = c.querySelector('#mrcChips');
      el.innerHTML = DEFS.map(function (d) {
        var on = d[0] === sel;
        return '<button type="button" data-k="' + d[0] + '" style="padding:6px 10px;border-radius:999px;' +
          'font-size:12px;cursor:pointer;border:1px solid ' + (on ? COR_SEL : COR) + ';' +
          'background:' + (on ? COR_SEL : 'transparent') + ';color:' + (on ? '#1a1400' : 'inherit') + '">' +
          esc(d[1]) + '</button>';
      }).join('');
      el.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () { sel = b.dataset.k; chips(); desenhar(); };
      });
      guia();
    }

    var estreito = window.innerWidth < 640;
    c.querySelector('#mrcGuia').style.order = estreito ? '-1' : '0';
    function guia() {
      c.querySelector('#mrcGuia').innerHTML = __guiaHtml(sel, estreito, esc);
    }
    c.querySelector('#mrcGuia').onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('[data-k]') : null;
      if (t) { sel = t.getAttribute('data-k'); chips(); desenhar(); }
    };

    // Lupa: círculo ampliado (3x) do ponto em arraste, no canto oposto, para
    // ver o local exato mesmo com o dedo em cima. Só aparece durante o arraste
    // (a imagem exportada nunca a inclui).
    function lupa() {
      var px = 1 / escala(), D = 120 * px, Z = 3, m = 8 * px, p = pts[sel];
      var lx = p.x < W / 2 ? W - D - m : m, ly = m, sw = D / Z;
      ctx.save();
      ctx.beginPath(); ctx.arc(lx + D / 2, ly + D / 2, D / 2, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#000'; ctx.fillRect(lx, ly, D, D);
      ctx.drawImage(img, p.x - sw / 2, p.y - sw / 2, sw, sw, lx, ly, D, D);
      ctx.restore();
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#fff';
      ctx.beginPath(); ctx.arc(lx + D / 2, ly + D / 2, D / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = COR_SEL; ctx.lineWidth = 1.5 * px;
      linha(lx + D / 2 - 14 * px, ly + D / 2, lx + D / 2 + 14 * px, ly + D / 2);
      linha(lx + D / 2, ly + D / 2 - 14 * px, lx + D / 2, ly + D / 2 + 14 * px);
    }

    function desenhar() {
      var px = 1 / escala(), r = 11 * px;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H);
      ctx.lineWidth = 2 * px;
      ctx.strokeStyle = COR; ctx.fillStyle = COR;
      ctx.font = 'bold ' + Math.round(12 * px) + 'px sans-serif';

      var g = pts.gluteo;
      linha(g.x, pts.c7.y - r * 2, g.x, g.y + r * 2);                 // vertical de referência
      [['acromioE', 'acromioD'], ['axilaE', 'axilaD'], ['cinturaE', 'cinturaD']]
        .forEach(function (par) { linha(pts[par[0]].x, pts[par[0]].y, pts[par[1]].x, pts[par[1]].y); });

      DEFS.forEach(function (d) {
        var p = pts[d[0]], on = d[0] === sel;
        ctx.strokeStyle = on ? COR_SEL : COR; ctx.fillStyle = on ? COR_SEL : COR;
        ctx.lineWidth = (on ? 3 : 2) * px;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, 2 * px, 0, Math.PI * 2); ctx.fill();
        ctx.fillText(d[1], p.x + r + 4 * px, p.y - r / 2);
      });
      if (ativo) lupa();
      resultado();
    }

    c.querySelectorAll('[data-aj]').forEach(function (b) {
      b.onclick = function () {
        var d = b.dataset.aj.split(',').map(Number), passo = Math.max(0.5, 1 / escala());
        pts[sel] = limitar({ x: pts[sel].x + d[0] * passo, y: pts[sel].y + d[1] * passo });
        desenhar();
      };
    });

    function resultado() {
      var r = AvaliaProPotsi.calcular(pts);
      var el = c.querySelector('#mrcRes');
      if (!r) { el.innerHTML = '<span class="nota">Posicione os 8 pontos.</span>'; return; }
      var cor = r.faixa.codigo === 'dentro' ? 'var(--verde)' : 'var(--amarelo)';
      var p = r.partes;
      el.innerHTML =
        '<div style="font-size:22px;font-weight:700">POTSI = ' + r.total.toFixed(1) + '</div>' +
        '<div style="color:' + cor + ';font-weight:600">' + esc(r.faixa.texto) + '</div>' +
        '<div class="nota">C7 ' + p.faiC7 + ' · axila ' + p.faiA + ' · cintura ' + p.faiT +
        ' · altura ombro ' + p.hdiS + ' · axila ' + p.hdiA + ' · cintura ' + p.hdiT + '</div>' +
        '<div class="nota">' + esc(r.faixa.acao) + ' Índice de triagem de simetria; ' +
        'não é diagnóstico. Referência de triagem: ≤ ' + AvaliaProPotsi.LIMIAR_TRIAGEM + '.</div>';
    }

    function pos(ev) {
      var b = cv.getBoundingClientRect();
      // object-fit: contain pode deixar margem; usa a escala real do canvas
      var s = Math.min(b.width / W, b.height / H);
      var ox = (b.width - W * s) / 2, oy = (b.height - H * s) / 2;
      return { x: (ev.clientX - b.left - ox) / s, y: (ev.clientY - b.top - oy) / s };
    }
    function maisPerto(p) {
      var melhor = null, dm = Infinity, lim = 11 / escala() * 2.2;   // ≈ 24 px na tela
      DEFS.forEach(function (d) {
        var q = pts[d[0]], dist = Math.hypot(q.x - p.x, q.y - p.y);
        if (dist < dm) { dm = dist; melhor = d[0]; }
      });
      return dm <= lim ? melhor : null;
    }
    // Arraste relativo: guarda onde o dedo tocou e onde o ponto estava; ao mover,
    // o ponto anda a MESMA distância do dedo. Dá pra tocar longe do ponto (e vê-lo)
    // e arrastar. Tocar perto de outro ponto seleciona aquele.
    cv.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      var p = pos(ev), q = maisPerto(p);
      if (q && q !== sel) { sel = q; chips(); }
      ativo = true; ancora = p; base = { x: pts[sel].x, y: pts[sel].y };
      cv.setPointerCapture(ev.pointerId);
      desenhar();
    });
    cv.addEventListener('pointermove', function (ev) {
      if (!ativo) return;
      ev.preventDefault();
      var p = pos(ev);
      pts[sel] = limitar({ x: base.x + p.x - ancora.x, y: base.y + p.y - ancora.y });
      desenhar();
    });
    function soltar() { if (!ativo) return; ativo = false; desenhar(); }
    cv.addEventListener('pointerup', soltar);
    cv.addEventListener('pointercancel', soltar);

    c.querySelector('#mrcSalvar').onclick = function () {
      cv.toBlob(function (b) { if (b) UI.baixar(b, 'postura-posterior-potsi.png'); }, 'image/png');
    };

    var bGravar = c.querySelector('#mrcGravar');
    if (bGravar) bGravar.onclick = async function () {
      var norm = {};
      DEFS.forEach(function (d) { norm[d[0]] = { x: pts[d[0]].x / W, y: pts[d[0]].y / H }; });
      try {
        var r = await API.put('/avaliacoes/' + opcoes.avaliacaoId + '/potsi', { pontos: norm });
        UI.toast('POTSI ' + r.potsi.total.toFixed(1) + ' salvo na avaliação.');
        UI.fecharModal();
        if (opcoes.aoSalvar) opcoes.aoSalvar(r.potsi);
      } catch (e) { UI.erro(e); }
    };
    var bRem = c.querySelector('#mrcRemover');
    if (bRem) bRem.onclick = async function () {
      if (!await UI.confirmar('Remover a marcação POTSI desta avaliação?', 'Remover')) return;
      try {
        await API.del('/avaliacoes/' + opcoes.avaliacaoId + '/potsi');
        UI.fecharModal();
        if (opcoes.aoRemover) opcoes.aoRemover();
      } catch (e) { UI.erro(e); }
    };

    chips();
    desenhar();
  }

  return { abrir: abrir };
}());
