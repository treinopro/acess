'use strict';

// ─────────────────────────────────────────────────────────────────
// Carregamento do MediaPipe Pose Landmarker — LOCAL primeiro, CDN de reserva.
//
// Versão online (nuvem): a pasta public/vendor/mediapipe não existe lá
// (são ~60 MB que não vão para o repositório). Se o manifesto local não
// responde, o carregamento cai para o CDN, igual ao TreinoPro. A análise
// roda no aparelho de quem usa; o servidor nunca vê o modelo.
//
// O TreinoPro importa a biblioteca de `cdn.jsdelivr.net` e baixa o
// modelo de `storage.googleapis.com` a cada sessão nova. Numa academia
// com sinal ruim, ou no subsolo, a avaliação simplesmente não roda.
// Aqui os arquivos ficam em public/vendor/ e são baixados uma única
// vez por `npm run baixar-modelos`.
//
// Dois modelos, escolhidos por uso:
//
//   FOTO  → pose_landmarker_heavy. Mais preciso e mais lento. Numa
//           análise de 4 fotos que já leva alguns segundos, gastar
//           mais um segundo por precisão é troca óbvia.
//   VÍDEO → pose_landmarker_full. Quadro a quadro, com centenas de
//           quadros por teste, `heavy` deixaria a análise longa demais
//           para o uso em pé, ao lado do aluno.
// ─────────────────────────────────────────────────────────────────

var MP = (function () {
  var BASE = (function () {
    var p = location.pathname.replace(/\/[^/]*$/, '/');
    return (p.endsWith('/') ? p : p + '/') + 'vendor/mediapipe/';
  }());

  var CDN_VERSAO = '0.10.35';
  var CDN_TASKS = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + CDN_VERSAO;
  var CDN_MODELOS = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/';

  var _vision = null;
  var _origem = null;  // { local, tasks, wasm, modelo(arquivo) }
  var _porModo = {};   // { 'IMAGE:heavy': landmarker, 'VIDEO:full': landmarker }

  function erroDeInstalacao(detalhe) {
    var e = new Error(
      'Os arquivos do MediaPipe não estão instalados. Rode uma vez, com ' +
      'internet:\n\n    npm run baixar-modelos\n\n' +
      'Depois disso a análise funciona offline.' +
      (detalhe ? '\n\n(' + detalhe + ')' : ''));
    e.codigo = 'MEDIAPIPE_AUSENTE';
    return e;
  }

  async function instalado() {
    try {
      var r = await fetch(BASE + 'manifesto.json', { cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  // Decide uma vez de onde vêm biblioteca, runtime wasm e modelos.
  async function origem() {
    if (_origem) return _origem;
    if (await instalado()) {
      _origem = {
        local: true,
        tasks: BASE + 'tasks-vision.mjs',
        wasm: BASE + 'wasm',
        modelo: function (arquivo) { return BASE + arquivo; },
      };
    } else {
      _origem = {
        local: false,
        tasks: CDN_TASKS + '/+esm',
        wasm: CDN_TASKS + '/wasm',
        modelo: function (arquivo) {
          var nome = arquivo.replace(/\.task$/, '');
          return CDN_MODELOS + nome + '/float16/1/' + arquivo;
        },
      };
    }
    return _origem;
  }

  async function fileset() {
    if (_vision) return _vision;
    var o = await origem();
    var mp;
    try {
      mp = await import(o.tasks);
    } catch (e) {
      throw o.local ? erroDeInstalacao(e.message) : erroDeRede(e.message);
    }
    _vision = { mp: mp, resolver: await mp.FilesetResolver.forVisionTasks(o.wasm) };
    return _vision;
  }

  function erroDeRede(detalhe) {
    var e = new Error(
      'Não foi possível carregar o modelo de análise postural pela internet. ' +
      'Confira a conexão e tente de novo.' + (detalhe ? '\n\n(' + detalhe + ')' : ''));
    e.codigo = 'MEDIAPIPE_REDE';
    return e;
  }

  // `modo`: 'IMAGE' para foto, 'VIDEO' para vídeo.
  async function landmarker(modo) {
    var pesado = modo === 'IMAGE';
    var chave = modo + ':' + (pesado ? 'heavy' : 'full');
    if (_porModo[chave]) return _porModo[chave];

    var v = await fileset();
    var o = await origem();
    var arquivo = pesado ? 'pose_landmarker_heavy.task' : 'pose_landmarker_full.task';
    var opcoes = {
      baseOptions: { modelAssetPath: o.modelo(arquivo), delegate: 'GPU' },
      runningMode: modo,
      numPoses: 1,
      minPoseDetectionConfidence: 0.55,
      minPosePresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    };

    var lm;
    try {
      lm = await v.mp.PoseLandmarker.createFromOptions(v.resolver, opcoes);
    } catch (e) {
      // Nem toda máquina tem WebGL disponível para o delegate de GPU.
      // Cair para CPU é mais lento, mas roda — melhor que falhar.
      delete opcoes.baseOptions.delegate;
      try {
        lm = await v.mp.PoseLandmarker.createFromOptions(v.resolver, opcoes);
      } catch (e2) {
        throw o.local ? erroDeInstalacao(e2.message) : erroDeRede(e2.message);
      }
    }
    _porModo[chave] = lm;
    return lm;
  }

  function modeloUsado(modo) {
    var m = window.AvaliaProProtocolos.MODELOS[modo === 'IMAGE' ? 'foto' : 'video'];
    return { nome: m.nome, versao: m.versao };
  }

  // Carrega uma imagem (data URL ou URL) num <img> pronto para detect().
  function imagem(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Não foi possível abrir a imagem.')); };
      img.src = src;
    });
  }

  // Percorre um vídeo quadro a quadro, chamando `aoQuadro` em cada um.
  // O passo padrão de 1/12 s equilibra resolução temporal e tempo de
  // processamento: agachamento de 3 repetições em 12 s dá ~144 quadros,
  // o bastante para achar o fundo do movimento sem levar minutos.
  async function percorrerVideo(video, aoQuadro, opcoes) {
    opcoes = opcoes || {};
    var passo = opcoes.passo || (1 / 12);
    var duracao = video.duration;
    if (!isFinite(duracao) || duracao <= 0) {
      throw new Error('Não foi possível ler a duração do vídeo.');
    }
    var total = Math.floor(duracao / passo);
    for (var i = 0; i <= total; i++) {
      var t = Math.min(i * passo, duracao - 0.01);
      await procurar(video, t);
      await aoQuadro(video, t, i, total);
    }
    return total + 1;
  }

  function procurar(video, tempo) {
    return new Promise(function (resolve, reject) {
      if (Math.abs(video.currentTime - tempo) < 0.005) return resolve();
      var timer = setTimeout(function () {
        terminar(new Error(
          'Não foi possível percorrer o vídeo. Alguns formatos de gravação de ' +
          'celular não permitem busca quadro a quadro — tente gravar em MP4.'));
      }, 3000);
      function terminar(erro) {
        clearTimeout(timer);
        video.removeEventListener('seeked', aoBuscar);
        erro ? reject(erro) : resolve();
      }
      function aoBuscar() { terminar(); }
      video.addEventListener('seeked', aoBuscar, { once: true });
      try {
        video.currentTime = Math.max(0, Math.min(tempo, video.duration - 0.01));
      } catch (e) { terminar(e); }
    });
  }

  return {
    BASE: BASE,
    instalado: instalado,
    landmarker: landmarker,
    modeloUsado: modeloUsado,
    imagem: imagem,
    percorrerVideo: percorrerVideo,
    procurar: procurar,
  };
}());
