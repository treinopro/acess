'use strict';

// ─────────────────────────────────────────────────────────────────
// Captura guiada: câmera ao vivo com prumo, nível e silhueta-fantasma.
//
// O protocolo pede "câmera fixa, mesma distância", mas nada garante
// isso sozinho — e sem repetibilidade, comparar a avaliação de março
// com a de julho é comparar erro de posicionamento. Três camadas
// atacam isso:
//
//   1. NÍVEL — o aparelho avisa (e trava a captura) enquanto não
//      estiver aprumado. Perspectiva é a maior fonte de erro do
//      método.
//   2. SILHUETA-FANTASMA — a foto da mesma vista na avaliação
//      anterior aparece semitransparente sobre a câmera, para repetir
//      enquadramento e distância.
//   3. RAJADA — a foto não é um instante, são ~30 quadros em 2,5 s. A
//      mediana dos pontos elimina o tremor de detecção, e o
//      desvio-padrão vira a margem de erro declarada.
//
// A rajada é o ganho de precisão de melhor custo/benefício: a
// matemática não muda uma linha, ela só passa a receber pontos
// estáveis.
// ─────────────────────────────────────────────────────────────────

var Captura = (function () {
  var esc = UI.esc;

  var _stream = null;
  var _resolver = null;
  var _rejeitar = null;
  var _nivelOk = true;   // sem sensor de orientação, não trava nada
  var _temSensor = false;

  function pararCamera() {
    if (_stream) {
      _stream.getTracks().forEach(function (t) { t.stop(); });
      _stream = null;
    }
    window.removeEventListener('deviceorientation', aoOrientar);
  }

  function aoOrientar(ev) {
    if (ev.beta == null && ev.gamma == null) return;
    _temSensor = true;
    // Aprumado = aparelho na vertical (beta ~90°) e sem rotação
    // lateral (gamma ~0°). A tolerância de 6° é generosa o suficiente
    // para ser alcançável na mão e apertada o bastante para importar.
    var inclinacao = Math.abs(90 - Math.abs(ev.beta || 0));
    var rotacao = Math.abs(ev.gamma || 0);
    _nivelOk = inclinacao <= 6 && rotacao <= 6;

    var el = document.getElementById('capNivel');
    if (el) {
      el.className = 'nivel' + (_nivelOk ? ' ok' : '');
      el.textContent = _nivelOk
        ? '✓ aparelho aprumado'
        : 'incline para aprumar — ' + Math.round(inclinacao) + '° / ' + Math.round(rotacao) + '°';
    }
    var botao = document.getElementById('capDisparar');
    if (botao) botao.disabled = !_nivelOk;
  }

  // `opcoes`: { modo: 'foto' | 'video', instrucao, fantasmaSrc, duracao }
  function abrir(opcoes) {
    opcoes = opcoes || {};
    return new Promise(function (resolve, reject) {
      _resolver = resolve;
      _rejeitar = reject;

      UI.abrirModal(
        '<h3 style="margin:0 0 4px;">' + esc(opcoes.titulo || 'Captura') + '</h3>' +
        '<p class="nota" style="margin:0 0 10px;">' + esc(opcoes.instrucao || '') + '</p>' +
        '<div class="captura" id="capCaixa">' +
        '<video id="capVideo" playsinline muted autoplay></video>' +
        (opcoes.fantasmaSrc
          ? '<img class="captura-fantasma" src="' + esc(opcoes.fantasmaSrc) + '" alt="">' : '') +
        '<svg class="captura-guias" viewBox="0 0 100 100" preserveAspectRatio="none">' +
        '<line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,.45)" ' +
        'stroke-width=".3" stroke-dasharray="2 2"/>' +
        '<rect x="18" y="4" width="64" height="92" fill="none" ' +
        'stroke="rgba(255,255,255,.35)" stroke-width=".3"/></svg>' +
        '<div class="nivel" id="capNivel">nível indisponível neste aparelho</div>' +
        '</div>' +
        (opcoes.fantasmaSrc
          ? '<p class="nota">A imagem esmaecida é a foto da mesma vista na avaliação ' +
            'anterior. Alinhe a pessoa sobre ela para repetir o enquadramento.</p>' : '') +
        '<div id="capProgresso" style="margin-top:10px;"></div>' +
        '<div class="acoes" style="justify-content:space-between;margin-top:14px;">' +
        '<button class="btn contorno" id="capCancelar">Cancelar</button>' +
        '<button class="btn" id="capDisparar">' +
        (opcoes.modo === 'video' ? '● Gravar' : '📷 Capturar') + '</button></div>',
        { largo: true, aoFechar: function () { pararCamera(); if (_rejeitar) _rejeitar(new Error('cancelado')); } });

      iniciarCamera(opcoes);

      document.getElementById('capCancelar').onclick = function () { UI.fecharModal(); };
      document.getElementById('capDisparar').onclick = function () {
        if (opcoes.modo === 'video') gravar(opcoes);
        else rajada(opcoes);
      };
    });
  }

  async function iniciarCamera(opcoes) {
    try {
      _stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: opcoes.frontal ? 'user' : 'environment',
          width: { ideal: 1280 }, height: { ideal: 1706 },
        },
        audio: false,
      });
      var v = document.getElementById('capVideo');
      if (!v) { pararCamera(); return; }
      v.srcObject = _stream;
      await v.play();
    } catch (e) {
      var msg = e.name === 'NotAllowedError'
        ? 'O navegador bloqueou o acesso à câmera. Autorize e tente de novo.'
        : e.name === 'NotFoundError'
          ? 'Nenhuma câmera encontrada neste aparelho. Use a opção de enviar arquivo.'
          : 'Não foi possível abrir a câmera: ' + e.message;
      var caixa = document.getElementById('capCaixa');
      if (caixa) caixa.innerHTML = '<div class="vazio" style="padding:40px 16px;">' + esc(msg) + '</div>';
      var b = document.getElementById('capDisparar');
      if (b) b.disabled = true;
    }

    // O sensor de orientação só existe em celular, e no iOS exige
    // permissão explícita. No notebook simplesmente não há — e nesse
    // caso não faz sentido travar a captura.
    if (typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      try { await DeviceOrientationEvent.requestPermission(); } catch (e) { /* negado */ }
    }
    window.addEventListener('deviceorientation', aoOrientar);
    setTimeout(function () {
      if (!_temSensor) {
        var el = document.getElementById('capNivel');
        if (el) el.textContent = 'sem sensor de nível — confira o prumo a olho';
      }
    }, 900);
  }

  function quadroAtual(video) {
    var c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.92);
  }

  // Rajada de quadros para a foto postural.
  async function rajada(opcoes) {
    var video = document.getElementById('capVideo');
    var botao = document.getElementById('capDisparar');
    var prog = document.getElementById('capProgresso');
    botao.disabled = true;

    var total = opcoes.quadros || 30;
    var intervalo = (opcoes.janela || 2500) / total;
    var quadros = [];

    for (var i = 0; i < total; i++) {
      quadros.push(quadroAtual(video));
      prog.innerHTML = '<div class="barra"><i style="width:' +
        Math.round((i + 1) / total * 100) + '%"></i></div>' +
        '<p class="nota">Capturando ' + (i + 1) + ' de ' + total +
        ' quadros — peça para a pessoa ficar parada.</p>';
      await new Promise(function (r) { setTimeout(r, intervalo); });
    }

    pararCamera();
    var f = _resolver;
    _resolver = null; _rejeitar = null;
    UI.fecharModal();
    f({ quadros: quadros, principal: quadros[Math.floor(quadros.length / 2)] });
  }

  // Gravação de vídeo para os testes funcionais.
  async function gravar(opcoes) {
    var video = document.getElementById('capVideo');
    var botao = document.getElementById('capDisparar');
    var prog = document.getElementById('capProgresso');

    var mime = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm']
      .filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0];
    if (!mime) {
      UI.toast('Este navegador não grava vídeo. Envie um arquivo.', 'erro');
      return;
    }

    var rec = new MediaRecorder(_stream, { mimeType: mime });
    var pedacos = [];
    rec.ondataavailable = function (e) { if (e.data.size) pedacos.push(e.data); };

    var duracao = opcoes.duracao || 12;
    var inicio = Date.now();
    botao.textContent = '■ Parar';
    botao.onclick = parar;

    var timer = setInterval(function () {
      var s = (Date.now() - inicio) / 1000;
      prog.innerHTML = '<div class="barra"><i style="width:' +
        Math.min(100, s / duracao * 100) + '%"></i></div>' +
        '<p class="nota">Gravando ' + s.toFixed(1).replace('.', ',') + 's de ' +
        duracao + 's</p>';
      if (s >= duracao) parar();
    }, 100);

    function parar() {
      if (rec.state === 'inactive') return;
      clearInterval(timer);
      rec.stop();
    }

    rec.onstop = function () {
      pararCamera();
      var blob = new Blob(pedacos, { type: mime });
      var f = _resolver;
      _resolver = null; _rejeitar = null;
      UI.fecharModal();
      f({ blob: blob, mime: mime.split(';')[0], duracao: (Date.now() - inicio) / 1000 });
    };

    rec.start();
  }

  return { abrir: abrir };
}());
