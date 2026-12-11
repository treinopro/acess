'use strict';

// ─────────────────────────────────────────────────────────────────
// Avaliação funcional de movimento — 6 testes, protocolo TP-FUNC-1.3.
//
// Diferença central em relação ao TreinoPro: aqui o VÍDEO FICA
// GUARDADO. Lá o protocolo diz textualmente que o vídeo "não é enviado
// nem armazenado" — ficam medidas, série reduzida e miniatura, e ao
// fechar a aba o vídeo some. Guardar o original permite rever o
// movimento em câmera lenta, reanalisar com um protocolo novo sem
// pedir para o aluno repetir o teste, e mostrar o antes e depois lado
// a lado.
//
// O custo é espaço em disco, e ele é administrado: a tela de ajustes
// tem medidor de uso e política de retenção que libera os originais
// mais antigos preservando análise, série e miniatura.
// ─────────────────────────────────────────────────────────────────

var Funcional = (function () {
  var esc = UI.esc;
  var _avaliacao = null;
  var _avaliandoId = null;
  var _analises = {};

  async function abrir(avaliacaoId, avaliandoId) {
    _avaliandoId = avaliandoId;
    if (App.config.videoFuncional === false) {
      return UI.erro(new Error('A avaliação funcional por vídeo só roda no computador da ' +
        'recepção. Esta versão online guarda apenas fotos.'));
    }
    try {
      var r = await API.get('/avaliacoes/' + avaliacaoId);
      _avaliacao = r.avaliacao;
      var a = await API.get('/avaliacoes/' + avaliacaoId + '/analises-funcionais');
      _analises = {};
      (a.analises || []).forEach(function (x) { _analises[x.teste] = x; });
      desenhar();
    } catch (e) { UI.erro(e); }
  }

  function videoDe(chave) {
    return (_avaliacao.midias || []).filter(function (m) {
      return m.categoria === 'video_funcional' && m.chave === chave;
    })[0] || null;
  }

  function desenhar() {
    var testes = App.config.testesFuncionais;
    var feitos = testes.filter(function (t) { return _analises[t.chave]; }).length;

    var h = '<div class="cartao"><div class="cartao-titulo">' +
      '<div><h2>🎥 Avaliação funcional</h2>' +
      '<span class="nota">' + UI.dataBr(_avaliacao.data) + ' · protocolo ' +
      esc(App.config.versoes.funcional) + ' · ' + feitos + '/' + testes.length +
      ' testes analisados</span></div>' +
      '<button class="btn contorno" id="funVoltar">‹ Voltar</button></div>' +
      '<p class="nota">Grave de 5 a 20 segundos por teste, com o corpo inteiro no ' +
      'quadro e a câmera fixa. O vídeo é processado neste aparelho e fica guardado ' +
      'aqui no notebook — não sai para lugar nenhum.</p></div>';

    h += testes.map(cartaoTeste).join('');
    document.getElementById('app').innerHTML = h;

    document.getElementById('funVoltar').onclick = function () {
      // Mesmo motivo do botão equivalente em postural.js: o hash já está em
      // #/avaliando/<id> desde antes de entrar aqui, então App.ir pro mesmo
      // valor não dispara 'hashchange' e o roteador nunca reagia.
      Avaliandos.telaFicha(_avaliandoId);
    };
    testes.forEach(function (t) { ligarTeste(t); });
  }

  function cartaoTeste(t) {
    var video = videoDe(t.chave);
    var analise = _analises[t.chave];

    var h = '<div class="cartao"><div class="cartao-titulo">' +
      '<div><h3>' + esc(t.label) + '</h3>' +
      '<span class="nota">' + esc(t.vista) + ' · ' + esc(t.instrucao) + '</span></div>' +
      '<div class="acoes">' +
      '<button class="btn contorno pequeno" data-gravar="' + esc(t.chave) + '">📹 Gravar</button>' +
      '<button class="btn contorno pequeno" data-arquivo="' + esc(t.chave) + '">📁 Arquivo</button>' +
      '<input type="file" accept="video/*" id="vd_' + esc(t.chave) + '" hidden>' +
      '</div></div>';

    if (!video) {
      h += '<div class="vazio">Sem vídeo neste teste.</div></div>';
      return h;
    }

    h += '<div class="grade-midia" style="grid-template-columns:minmax(240px,1fr) 2fr;">';

    // Vídeo, com sobreposição de esqueleto sincronizada.
    h += '<div class="midia-caixa"><h4>Vídeo</h4>';
    if (video.liberado) {
      h += '<div class="midia-vazia">Original liberado pela política de retenção em ' +
        UI.dataBr(video.liberado_em) + '. Medidas e achados foram preservados.</div>';
    } else {
      h += '<div style="position:relative;">' +
        '<video id="vid_' + esc(t.chave) + '" src="' + API.midia(video.id) +
        '" controls playsinline style="width:100%;border-radius:6px;"></video>' +
        '<canvas id="ov_' + esc(t.chave) + '" style="position:absolute;inset:0;' +
        'width:100%;height:100%;pointer-events:none;"></canvas></div>' +
        '<p class="nota">' + UI.bytes(video.bytes) + '</p>';
    }
    h += '<div class="acoes">' +
      '<button class="btn pequeno" data-analisar="' + esc(t.chave) + '"' +
      (video.liberado ? ' disabled' : '') + '>' +
      (analise ? 'Analisar de novo' : 'Analisar vídeo') + '</button>' +
      '<button class="btn perigo pequeno" data-excluirvideo="' + esc(video.id) + '">Excluir</button>' +
      '</div><div id="prog_' + esc(t.chave) + '"></div></div>';

    // Resultado.
    h += '<div class="midia-caixa"><h4>Resultado</h4>';
    if (!analise) {
      h += '<div class="vazio" style="padding:20px 10px;">Ainda não analisado.</div>';
    } else {
      h += resultadoTeste(t, analise);
    }
    h += '</div></div></div>';
    return h;
  }

  function resultadoTeste(t, analise) {
    var m = analise.medidas || {};
    var achados = analise.achados || [];
    var doMovimento = achados.filter(function (f) { return f.severity !== 'quality'; });
    var daCaptura = achados.filter(function (f) { return f.severity === 'quality'; });

    var h = '';
    if (!analise.revisado) {
      h += '<div class="achado"><b>Triagem automática — não revisada</b>' +
        '<div class="criterio">Confira e assine antes de entregar.</div></div>';
    }

    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
      '<span class="selo">' + UI.plural(m.repetitions || 0, 'repetição', 'repetições') + '</span>' +
      '<span class="selo">detecção ' + UI.num(analise.qualidade.detectionRate) + '%</span>' +
      '<span class="selo">visibilidade ' + UI.num(analise.qualidade.averageVisibility) + '%</span>' +
      '</div>';

    if (m.summary && m.summary.length) {
      h += '<table><tbody>' + m.summary.map(function (s) {
        return '<tr><td>' + esc(s.label) + '</td><td class="num">' +
          UI.num(s.value) + esc(s.unit) + '</td></tr>';
      }).join('') + '</tbody></table>';
    }

    if (doMovimento.length) {
      h += '<div style="margin-top:10px;">' + doMovimento.map(function (f) {
        var conduta = AvaliaProFuncional.condutaPara(f);
        return '<div class="achado"><b>' + esc(f.label) +
          ' <span class="valor">' + UI.num(f.value) + esc(f.unit) + '</span></b>' +
          '<div class="criterio">' + esc(f.reference) + '</div>' +
          (conduta && conduta.fraco
            ? '<div class="conduta">Fortalecer: ' + esc(conduta.fraco.label) + '</div>' : '') +
          (conduta && conduta.encurtado
            ? '<div class="conduta">Avaliar encurtamento: ' + esc(conduta.encurtado.label) + '</div>' : '') +
          '</div>';
      }).join('') + '</div>';
    } else {
      h += '<div class="achado" style="border-left-color:var(--verde);">' +
        '<b>Nenhum achado acima dos limites do protocolo</b></div>';
    }

    if (daCaptura.length) {
      h += daCaptura.map(function (f) {
        return '<div class="achado qualidade"><b>' + esc(f.label) + '</b>' +
          '<div class="criterio">' + esc(f.reference) + '</div></div>';
      }).join('');
    }

    // Assinatura por teste.
    h += '<div class="campo" style="margin-top:10px;">' +
      '<label for="rev_' + esc(t.chave) + '">Revisão do profissional</label>' +
      '<input id="rev_' + esc(t.chave) + '" value="' + esc(analise.revisado_por || '') + '" ' +
      'placeholder="Nome e registro"></div>' +
      '<button class="btn pequeno verde" data-assinar="' + esc(t.chave) + '">' +
      (analise.revisado ? 'Atualizar revisão' : 'Assinar') + '</button>';

    return h;
  }

  function ligarTeste(t) {
    var app = document.getElementById('app');

    var bGravar = app.querySelector('[data-gravar="' + t.chave + '"]');
    if (bGravar) bGravar.onclick = function () { gravar(t); };

    var bArq = app.querySelector('[data-arquivo="' + t.chave + '"]');
    if (bArq) {
      var input = document.getElementById('vd_' + t.chave);
      bArq.onclick = function () { input.click(); };
      input.onchange = async function () {
        if (!input.files || !input.files[0]) return;
        try {
          var dataUrl = await UI.lerArquivo(input.files[0]);
          await enviarVideo(t.chave, dataUrl, input.files[0].type);
        } catch (e) { UI.erro(e); }
        input.value = '';
      };
    }

    var bAn = app.querySelector('[data-analisar="' + t.chave + '"]');
    if (bAn) bAn.onclick = function () { analisar(t); };

    var bAs = app.querySelector('[data-assinar="' + t.chave + '"]');
    if (bAs) bAs.onclick = function () { assinar(t); };

    app.querySelectorAll('[data-excluirvideo]').forEach(function (el) {
      el.onclick = async function () {
        if (!await UI.confirmar('Excluir este vídeo?', 'Excluir')) return;
        try {
          await API.del('/midias/' + el.dataset.excluirvideo);
          await abrir(_avaliacao.id, _avaliandoId);
        } catch (e) { UI.erro(e); }
      };
    });

    sincronizarOverlay(t);
  }

  // Esqueleto desenhado sobre o vídeo, seguindo a reprodução.
  function sincronizarOverlay(t) {
    var analise = _analises[t.chave];
    var video = document.getElementById('vid_' + t.chave);
    var canvas = document.getElementById('ov_' + t.chave);
    if (!analise || !video || !canvas) return;

    // A série vem sem os pontos por padrão (a lista não precisa dela);
    // busca sob demanda ao abrir o vídeo.
    var serie = null;
    var carregando = false;

    async function garantirSerie() {
      if (serie || carregando) return;
      carregando = true;
      try {
        var r = await API.get('/avaliacoes/' + _avaliacao.id + '/analise-funcional/' + t.chave);
        serie = r.analise.serie || [];
      } catch (e) { serie = []; }
      carregando = false;
    }

    var codigos = (analise.achados || []).map(function (f) { return f.code; });

    function pintar() {
      if (!serie || !serie.length) return;
      var quadro = AvaliaProFuncional.frameAtTime(serie, video.currentTime);
      if (!quadro || !quadro.pose) return;
      canvas.width = video.videoWidth || canvas.clientWidth;
      canvas.height = video.videoHeight || canvas.clientHeight;
      var ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      Overlay.desenhar(ctx, quadro.pose, canvas.width, canvas.height, codigos, false, true);
      Overlay.rotulos(ctx, rotulosDoQuadro(quadro, t.chave), canvas.width, canvas.height);
    }

    video.addEventListener('loadeddata', async function () { await garantirSerie(); pintar(); });
    video.addEventListener('seeked', pintar);
    video.addEventListener('timeupdate', pintar);
    video.addEventListener('play', function () {
      (function laco() {
        if (video.paused || video.ended) return;
        pintar();
        requestAnimationFrame(laco);
      }());
    });
  }

  function rotulosDoQuadro(f, chave) {
    var r = AvaliaProPostura.round;
    if (chave === 'shoulder_flexion') {
      return ['Ombro E: ' + r(f.leftShoulder) + '°', 'Ombro D: ' + r(f.rightShoulder) + '°',
        'Tronco: ' + r(f.trunkLateral) + '°'];
    }
    if (chave === 'squat_front' || chave.indexOf('single_leg_') === 0) {
      return ['Joelho E: ' + r(f.leftKnee) + '°', 'Joelho D: ' + r(f.rightKnee) + '°',
        'Pelve: ' + r(f.pelvicTilt) + '°', 'Tronco: ' + r(f.trunkLateral) + '°'];
    }
    return ['Flexão joelho E: ' + r(180 - f.leftKnee) + '°',
      'Flexão joelho D: ' + r(180 - f.rightKnee) + '°',
      'Flexão quadril: ' + r(Math.max(180 - f.leftHip, 180 - f.rightHip)) + '°'];
  }

  // ── captura ───────────────────────────────────────────────────
  async function gravar(t) {
    var res;
    try {
      res = await Captura.abrir({
        modo: 'video',
        titulo: t.label + ' — ' + t.vista,
        instrucao: t.instrucao,
        duracao: t.duracao || 12,
      });
    } catch (e) { return; }
    try {
      var dataUrl = await new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result)); };
        fr.onerror = function () { reject(new Error('Falha ao ler a gravação.')); };
        fr.readAsDataURL(res.blob);
      });
      await enviarVideo(t.chave, dataUrl, res.mime);
    } catch (e) { UI.erro(e); }
  }

  async function enviarVideo(chave, dataUrl, mime) {
    UI.toast('Enviando vídeo…');
    await API.post('/avaliacoes/' + _avaliacao.id + '/midias', {
      categoria: 'video_funcional', chave: chave, dados: dataUrl, mime: mime,
    });
    await abrir(_avaliacao.id, _avaliandoId);
    UI.toast('Vídeo guardado. Agora é só analisar.');
  }

  // ── análise ───────────────────────────────────────────────────
  async function analisar(t) {
    var video = videoDe(t.chave);
    if (!video) return;
    var prog = document.getElementById('prog_' + t.chave);
    var botao = document.querySelector('[data-analisar="' + t.chave + '"]');
    botao.disabled = true;

    try {
      var lm = await MP.landmarker('VIDEO');

      // Elemento próprio, fora da tela: percorrer o vídeo que está
      // sendo exibido faria a barra de reprodução saltar na cara de
      // quem está olhando.
      var el = document.createElement('video');
      el.src = API.midia(video.id);
      el.muted = true;
      el.playsInline = true;
      await new Promise(function (resolve, reject) {
        el.onloadedmetadata = resolve;
        el.onerror = function () { reject(new Error('Não foi possível abrir o vídeo.')); };
      });

      var aspecto = el.videoWidth / el.videoHeight;
      var quadros = [];
      var detectados = 0;
      var total = 0;

      await MP.percorrerVideo(el, function (v, tempo, i, n) {
        total++;
        var det = lm.detectForVideo(v, performance.now());
        if (det.landmarks && det.landmarks[0]) {
          detectados++;
          quadros.push(AvaliaProFuncional.frameMetrics(det.landmarks[0], tempo, aspecto));
        }
        if (i % 6 === 0) {
          prog.innerHTML = '<div class="barra"><i style="width:' +
            Math.round(i / n * 100) + '%"></i></div>' +
            '<p class="nota">Analisando quadro ' + i + ' de ' + n + '</p>';
        }
      });

      if (quadros.length < 8) {
        prog.innerHTML = '<div class="achado"><b>Corpo não identificado</b>' +
          '<div class="criterio">Só ' + quadros.length + ' quadros tiveram detecção. ' +
          'Regrave com o corpo inteiro no quadro, mais luz e fundo menos poluído.</div></div>';
        botao.disabled = false;
        return;
      }

      var qualidade = AvaliaProFuncional.captureQuality(total, detectados, quadros);
      var resultado = AvaliaProFuncional.analyzeFrames(t.chave, quadros, qualidade);

      await API.post('/avaliacoes/' + _avaliacao.id + '/analise-funcional', {
        teste: t.chave,
        medidas: resultado.measurements,
        achados: resultado.findings,
        qualidade: qualidade,
        modelo: MP.modeloUsado('VIDEO'),
      });

      prog.innerHTML = '';
      await abrir(_avaliacao.id, _avaliandoId);
      UI.toast('Teste analisado. Confira e assine.');
      App.atualizarAvisoRevisao();
    } catch (e) {
      botao.disabled = false;
      prog.innerHTML = '';
      if (e.codigo === 'MEDIAPIPE_AUSENTE') {
        UI.abrirModal('<h3 style="margin:0 0 10px;">MediaPipe não instalado</h3>' +
          '<p style="white-space:pre-wrap;font-size:14px;">' + esc(e.message) + '</p>' +
          '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
          '<button class="btn" data-fechar-modal>Entendi</button></div>');
      } else UI.erro(e);
    }
  }

  async function assinar(t) {
    var por = document.getElementById('rev_' + t.chave).value.trim();
    if (!por) { UI.toast('Informe quem está assinando.', 'erro'); return; }
    try {
      await API.post('/avaliacoes/' + _avaliacao.id + '/analise-funcional/' + t.chave + '/revisar',
        { por: por });
      await abrir(_avaliacao.id, _avaliandoId);
      UI.toast('Revisão assinada.');
      App.atualizarAvisoRevisao();
    } catch (e) { UI.erro(e); }
  }

  return { abrir: abrir };
}());
