'use strict';

// ─────────────────────────────────────────────────────────────────
// Edição manual dos pontos gerados automaticamente. Mesmo jeito de
// marcar do POTSI (marcacao.js): escolher o ponto, arrastar em qualquer
// lugar da foto, lupa e ajuste fino. O recálculo é o de
// core/posture.js (ajustarPontos), o mesmo dos testes do Node.
// ─────────────────────────────────────────────────────────────────

var EditorPontos = (function () {
  var esc = UI.esc;
  var COR = '#3fbf7f';
  var COR_SEL = '#ffd23f';

  // img: HTMLImageElement já carregado; original: medidas de UMA vista
  // (com .pose); aoSalvar(medidasNovas) grava e pode lançar erro.
  function abrir(img, original, aoSalvar) {
    var view = original.view;
    var lateral = view === 'lateral_dir' || view === 'lateral_esq';
    var W = img.naturalWidth, H = img.naturalHeight, aspecto = W / H;
    var pontos = AvaliaProPostura.pontosEditaveis(view);
    var limites = AvaliaProPostura.LIMITES;
    var base = original, movidos = {};
    var sel = pontos[0][0], ativo = false, ancora = null, inicio = null;
    var historico = [];   // estados de `movidos` para Desfazer
    var dedo = null, moveu = false, antes = null;   // um dedo por vez

    function atual() {
      return Object.keys(movidos).length
        ? AvaliaProPostura.ajustarPontos(base, movidos, aspecto) : base;
    }
    function xy(i) {
      var p = movidos[i] || base.pose[i];
      return { x: p[0] * W, y: p[1] * H };
    }
    // lado como aparece NA IMAGEM, igual ao POTSI
    function nome(p) {
      if (lateral) return p[1];
      return p[1] + (xy(p[0]).x < xy(AvaliaProPostura.ESPELHO[p[0]]).x ? ' E' : ' D');
    }

    var c = UI.abrirModal(
      '<h3>' + (original.novo ? 'Marcar pontos à mão — ' : 'Editar pontos — ') +
      esc(AvaliaProPostura.viewLabel(view)) + '</h3>' +
      (original.novo
        ? '<p class="nota"><b>Os pontos começam num modelo-padrão.</b> Arraste cada um ' +
          '(use os botões acima da foto) até o local anatômico real antes de salvar.</p>' : '') +
      '<p class="nota">Escolha o ponto (ou toque perto dele) e arraste <b>em qualquer lugar</b> da foto: ' +
      'o ponto acompanha o dedo sem ficar embaixo dele, e a lupa mostra o local exato. ' +
      'Salvar recalcula as medidas e pede nova assinatura.</p>' +
      '<div id="edpChips" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div>' +
      '<canvas id="edpCv" style="width:100%;max-height:60vh;touch-action:none;object-fit:contain;' +
      'background:#000;border-radius:8px"></canvas>' +
      '<div style="display:flex;gap:6px;align-items:center;margin-top:8px">' +
      '<span class="nota" style="flex:1">Ajuste fino do ponto selecionado</span>' +
      '<button type="button" class="btn contorno pequeno" id="edpDesfazer">↶ Desfazer</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="-1,0">◀</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="0,-1">▲</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="0,1">▼</button>' +
      '<button type="button" class="btn contorno pequeno" data-aj="1,0">▶</button></div>' +
      '<div id="edpMedidas" class="nota" style="margin-top:8px"></div>' +
      '<div class="acoes" style="margin-top:10px">' +
      '<button class="btn verde" id="edpSalvar">Salvar</button>' +
      (original.semAutomatico ? ''
        : '<button class="btn contorno" id="edpAuto">Voltar ao automático</button>') +
      '<button class="btn" data-fechar-modal>Cancelar</button></div>',
      { largo: true });

    // Celular: sem seleção de texto/foto ao segurar, sem menu de imagem e
    // sem zoom por pinça ou toque duplo enquanto o editor está aberto.
    c.style.webkitUserSelect = c.style.userSelect = 'none';
    c.style.webkitTouchCallout = 'none';
    c.style.touchAction = 'manipulation';
    ['gesturestart', 'gesturechange', 'contextmenu', 'selectstart'].forEach(function (nomeEv) {
      c.addEventListener(nomeEv, function (ev) { ev.preventDefault(); });
    });

    var cv = c.querySelector('#edpCv');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');

    function escala() {
      var b = cv.getBoundingClientRect();
      return Math.min(b.width / W, b.height / H) || 1;
    }
    function linha(x1, y1, x2, y2) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    function chips() {
      var el = c.querySelector('#edpChips');
      el.innerHTML = pontos.map(function (p) {
        var on = p[0] === sel;
        return '<button type="button" data-k="' + p[0] + '" style="padding:6px 10px;border-radius:999px;' +
          'font-size:12px;cursor:pointer;border:1px solid ' + (on ? COR_SEL : COR) + ';' +
          'background:' + (on ? COR_SEL : 'transparent') + ';color:' + (on ? '#1a1400' : 'inherit') + '">' +
          esc(nome(p)) + '</button>';
      }).join('');
      el.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () { sel = Number(b.dataset.k); chips(); desenhar(); };
      });
    }

    function lupa() {
      var px = 1 / escala(), D = 120 * px, m = 8 * px, p = xy(sel);
      var lx = p.x < W / 2 ? W - D - m : m, sw = D / 3;
      ctx.save();
      ctx.beginPath(); ctx.arc(lx + D / 2, m + D / 2, D / 2, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = '#000'; ctx.fillRect(lx, m, D, D);
      ctx.drawImage(img, p.x - sw / 2, p.y - sw / 2, sw, sw, lx, m, D, D);
      ctx.restore();
      ctx.lineWidth = 2 * px; ctx.strokeStyle = '#fff';
      ctx.beginPath(); ctx.arc(lx + D / 2, m + D / 2, D / 2, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = COR_SEL; ctx.lineWidth = 1.5 * px;
      linha(lx + D / 2 - 14 * px, m + D / 2, lx + D / 2 + 14 * px, m + D / 2);
      linha(lx + D / 2, m + D / 2 - 14 * px, lx + D / 2, m + D / 2 + 14 * px);
    }

    function desenhar() {
      var px = 1 / escala(), r = 10 * px;
      ctx.drawImage(img, 0, 0, W, H);
      ctx.lineWidth = 2 * px; ctx.strokeStyle = COR;
      var ligacoes = lateral
        ? pontos.slice(1).map(function (p, n) { return [pontos[n][0], p[0]]; })
        : [[11, 12], [23, 24], [25, 26], [27, 28], [11, 23], [12, 24], [23, 25], [24, 26], [25, 27], [26, 28]];
      ligacoes.forEach(function (l) {
        var a = xy(l[0]), b = xy(l[1]);
        linha(a.x, a.y, b.x, b.y);
      });
      ctx.font = 'bold ' + Math.round(12 * px) + 'px sans-serif';
      pontos.forEach(function (ponto) {
        var p = xy(ponto[0]), on = ponto[0] === sel;
        ctx.strokeStyle = ctx.fillStyle = on ? COR_SEL : COR;
        ctx.lineWidth = (on ? 3 : 2) * px;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, 2 * px, 0, Math.PI * 2); ctx.fill();
        if (on) ctx.fillText(nome(ponto), p.x + r + 4 * px, p.y - r / 2);
      });
      if (ativo) lupa();

      var m = atual();
      var rotulos = lateral
        ? { forwardHeadPct: ['Cabeça–ombro', '%'], cervicothoracicFlexion: ['Flexão cervicotorácica', '°'],
          trunkLean: ['Inclinação do tronco', '°'], kneeFlexion: ['Flexão do joelho', '°'],
          hipProjectionPct: ['Projeção lombo-pélvica', '%'] }
        : { shoulderTilt: ['Ombros', '°'], hipTilt: ['Pelve', '°'], kneeLevel: ['Joelhos', '°'],
          trunkShiftPct: ['Tronco', '%'], kneeMedialPct: ['Medialização do joelho', '%'] };
      c.querySelector('#edpMedidas').innerHTML = Object.keys(rotulos)
        .filter(function (k) { return m[k] != null; })
        .map(function (k) {
          return '<span class="' + (m[k] <= limites[k] ? 'bom' : 'ruim') + '" style="display:inline-block;margin:0 10px 3px 0">' +
            esc(rotulos[k][0]) + ': <b>' + UI.num(m[k]) + rotulos[k][1] + '</b></span>';
        }).join('');
    }

    function colocar(x, y) {
      movidos[sel] = [
        AvaliaProPostura.round4(Math.max(0, Math.min(1, x / W))),
        AvaliaProPostura.round4(Math.max(0, Math.min(1, y / H))),
      ];
    }
    function posicao(ev) {
      var b = cv.getBoundingClientRect(), s = escala();
      return { x: (ev.clientX - b.left - (b.width - W * s) / 2) / s, y: (ev.clientY - b.top - (b.height - H * s) / 2) / s };
    }

    // arraste relativo: o ponto anda a mesma distância que o dedo
    cv.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      // Segundo dedo (pinça, palma): ignora, senão a âncora pula e o ponto
      // anda sozinho.
      if (dedo !== null) return;
      dedo = ev.pointerId; moveu = false; antes = JSON.stringify(movidos);
      var p = posicao(ev), melhor = null, dist = 24 / escala();
      pontos.forEach(function (ponto) {
        var q = xy(ponto[0]), d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < dist) { dist = d; melhor = ponto[0]; }
      });
      if (melhor !== null && melhor !== sel) { sel = melhor; chips(); }
      ativo = true; ancora = p; inicio = xy(sel);
      try { cv.setPointerCapture(ev.pointerId); } catch (e) { /* sem captura */ }
      desenhar();
    });
    cv.addEventListener('pointermove', function (ev) {
      if (!ativo || ev.pointerId !== dedo) return;
      ev.preventDefault();
      var p = posicao(ev);
      if (p.x === ancora.x && p.y === ancora.y) return;
      // Só conta como movimento depois de andar uns pixels: um toque
      // parado não desloca o ponto nem entra no histórico.
      if (!moveu) {
        if (Math.hypot(p.x - ancora.x, p.y - ancora.y) * escala() < 4) return;
        moveu = true; historico.push(antes);
      }
      colocar(inicio.x + p.x - ancora.x, inicio.y + p.y - ancora.y);
      desenhar();
    });
    function soltar(ev) {
      if (ev && ev.pointerId !== dedo) return;
      dedo = null;
      if (!ativo) return;
      ativo = false; chips(); desenhar();
    }
    cv.addEventListener('pointerup', soltar);
    cv.addEventListener('pointercancel', soltar);

    c.querySelector('#edpDesfazer').onclick = function () {
      if (!historico.length) { UI.toast('Nada para desfazer.'); return; }
      movidos = JSON.parse(historico.pop());
      chips(); desenhar();
    };

    c.querySelectorAll('[data-aj]').forEach(function (b) {
      b.onclick = function () {
        historico.push(JSON.stringify(movidos));
        var d = b.dataset.aj.split(',').map(Number), passo = Math.max(0.5, 1 / escala()), p = xy(sel);
        colocar(p.x + d[0] * passo, p.y + d[1] * passo);
        desenhar();
      };
    });

    if (c.querySelector('#edpAuto')) c.querySelector('#edpAuto').onclick = function () {
      if (original.auto) {
        base = Object.assign({}, original.auto);
        if (original.prumoX != null) base.prumoX = original.prumoX;
      } else base = original;
      historico.push(JSON.stringify(movidos));
      movidos = {};
      chips();
      desenhar();
    };

    c.querySelector('#edpSalvar').onclick = async function () {
      var resultado = atual();
      // Vista nova (modelo) precisa ser salva mesmo sem arrasto: o
      // profissional pode ter conferido que o modelo já está no lugar.
      if (resultado === original && !original.novo) { UI.fecharModal(); return; }
      if (resultado === original) { resultado = Object.assign({}, original); delete resultado.novo; }
      try {
        await aoSalvar(resultado);
        UI.fecharModal();
      } catch (e) { UI.erro(e); }
    };

    chips();
    desenhar();
  }

  return { abrir: abrir };
}());
