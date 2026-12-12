'use strict';

// ─────────────────────────────────────────────────────────────────
// Avaliação postural — 4 vistas, protocolo TP-POSTURE-3.1.
//
// O cálculo é o de core/posture.js (o mesmo arquivo que os testes do
// Node importam). Aqui é captura, desenho e revisão.
//
// A regra que estrutura a tela: enquanto a análise não estiver
// assinada pelo profissional, ela é uma TRIAGEM AUTOMÁTICA, e a tela
// diz isso o tempo todo. Assinar é um ato deliberado, não o efeito
// colateral de abrir o relatório. É o que separa uma ferramenta
// profissional de um brinquedo — e é diferencial de venda, não
// obstáculo.
// ─────────────────────────────────────────────────────────────────

var Postural = (function () {
  var esc = UI.esc;
  var _avaliacao = null;
  var _avaliandoId = null;
  var _analise = null;
  var _potsi = null;    // marcação manual POTSI salva (vista posterior)
  var _amostras = {};   // { vista: [metricas por quadro] } — só da sessão atual

  async function abrir(avaliacaoId, avaliandoId) {
    _avaliandoId = avaliandoId;
    _amostras = {};
    try {
      var r = await API.get('/avaliacoes/' + avaliacaoId);
      _avaliacao = r.avaliacao;
      try {
        var a = await API.get('/avaliacoes/' + avaliacaoId + '/analise-postural');
        _analise = a.analise;
      } catch (e) { _analise = null; }
      try {
        _potsi = (await API.get('/avaliacoes/' + avaliacaoId + '/potsi')).potsi;
      } catch (e) { _potsi = null; }
      desenhar();
    } catch (e) { UI.erro(e); }
  }

  function fotoDe(vista) {
    return (_avaliacao.midias || []).filter(function (m) {
      return m.categoria === 'foto_postural' && m.chave === vista;
    })[0] || null;
  }

  function desenhar() {
    var vistas = App.config.vistasPosturais;
    var fotos = vistas.filter(function (v) { return fotoDe(v[0]); }).length;

    var h = '<div class="cartao"><div class="cartao-titulo">' +
      '<div><h2>🧍 Avaliação postural</h2>' +
      '<span class="nota">' + UI.dataBr(_avaliacao.data) + ' · protocolo ' +
      esc(App.config.versoes.postural) + '</span></div>' +
      '<div class="acoes">' +
      '<button class="btn perigo" id="posExcluirAvaliacao">🗑️ Excluir avaliação</button>' +
      '<button class="btn contorno" id="posVoltar">‹ Voltar</button>' +
      '</div></div>';

    h += protocoloHtml(fotos === 0) + '</div>';

    // ── as quatro vistas ────────────────────────────────────────
    h += '<div class="cartao"><div class="cartao-titulo"><h3>Fotos (' + fotos + '/4)</h3>' +
      '<button class="btn" id="posAnalisar"' + (fotos < 2 ? ' disabled' : '') + '>' +
      (_analise ? 'Analisar de novo' : 'Analisar fotos') + '</button></div>' +
      '<div class="grade-midia">' +
      vistas.map(function (v) { return caixaVista(v[0], v[1]); }).join('') +
      '</div>' +
      (fotos < 2
        ? '<p class="nota">A análise precisa de ao menos duas vistas.</p>'
        : '<p class="nota">Verde marca articulações captadas; laranja marca pontos a ' +
          'revisar. As medidas completas ficam no relatório.</p>') +
      '</div>';

    h += '<div id="posAnalise"></div>';

    document.getElementById('app').innerHTML = h;

    document.getElementById('posVoltar').onclick = function () {
      // Chama a tela direto em vez de App.ir('avaliando', _avaliandoId): o
      // hash já está em #/avaliando/<id> desde antes de entrar aqui (abrir()
      // é chamado direto por Avaliandos.abrirAvaliacao, sem nunca mudar o
      // hash) — setar location.hash pro MESMO valor que ele já tem não
      // dispara 'hashchange' (é assim que o navegador funciona), então o
      // roteador (main.js) nunca reagia e o botão parecia não fazer nada.
      Avaliandos.telaFicha(_avaliandoId);
    };
    document.getElementById('posAnalisar').onclick = analisar;
    document.getElementById('posExcluirAvaliacao').onclick = async function () {
      if (!await UI.confirmar(
        'Excluir esta avaliação postural e as fotos ligadas a ela? Não dá pra desfazer.', 'Excluir')) return;
      try {
        await API.del('/avaliacoes/' + _avaliacao.id);
        UI.toast('Avaliação excluída.');
        Avaliandos.telaFicha(_avaliandoId);
      } catch (e) { UI.erro(e); }
    };

    vistas.forEach(function (v) { ligarVista(v[0]); });
    desenharAnalise();
  }

  function caixaVista(chave, rotulo) {
    var foto = fotoDe(chave);
    return '<div class="midia-caixa"><h4>' + esc(rotulo) + '</h4>' +
      (foto
        ? '<canvas id="cv_' + chave + '" data-midia="' + esc(foto.id) + '"></canvas>' +
          (chave === 'posterior' && _potsi
            ? '<div class="nota" style="text-align:center">POTSI salvo: <b>' + _potsi.total.toFixed(1) +
              '</b> · ' + esc(_potsi.faixa.texto) + '</div>'
            : '') +
          '<div class="acoes"><button class="btn contorno pequeno" data-recapturar="' + chave + '">Refazer</button>' +
          '<button class="btn contorno pequeno" data-pontos="' + chave + '">' +
            (medidasDaVista(chave) ? '✋ Editar pontos' : '✋ Marcar à mão') + '</button>' +
          '<button class="btn contorno pequeno" data-baixar="' + chave + '">Salvar marcada</button>' +
          (chave === 'posterior'
            ? '<button class="btn contorno pequeno" data-potsi="' + chave + '">Marcar tronco (POTSI)</button>'
            : '') +
          '<button class="btn perigo pequeno" data-excluir="' + esc(foto.id) + '">Excluir</button></div>'
        : '<div class="midia-vazia">Sem foto</div>' +
          '<div class="acoes"><button class="btn pequeno" data-capturar="' + chave + '">📷 Câmera</button>' +
          '<button class="btn contorno pequeno" data-arquivo="' + chave + '">🖼️ Arquivo</button></div>' +
          '<input type="file" accept="image/*" id="up_' + chave + '" hidden>') +
      '</div>';
  }

  function ligarVista(chave) {
    var app = document.getElementById('app');

    var bCap = app.querySelector('[data-capturar="' + chave + '"]');
    if (bCap) bCap.onclick = function () { capturar(chave); };

    var bArq = app.querySelector('[data-arquivo="' + chave + '"]');
    if (bArq) {
      var input = document.getElementById('up_' + chave);
      bArq.onclick = function () { input.click(); };
      input.onchange = async function () {
        if (!input.files || !input.files[0]) return;
        try {
          marcarEnviando(chave, 'Lendo a foto…');
          var reduzida = await UI.lerArquivo(input.files[0]);   // enviarFoto reduz
          // Arquivo avulso não tem rajada — a análise dessa vista cai
          // em quadro único e, portanto, sem margem de erro. A tela
          // registra isso no relatório em vez de fingir que é igual.
          delete _amostras[chave];
          await enviarFoto(chave, reduzida);
        } catch (e) { marcarEnviando(chave, 'Sem foto'); UI.erro(e); }
        input.value = '';
      };
    }

    var bRe = app.querySelector('[data-recapturar="' + chave + '"]');
    if (bRe) bRe.onclick = function () { capturar(chave); };

    var bDel = app.querySelector('[data-excluir]');
    app.querySelectorAll('[data-excluir]').forEach(function (el) {
      el.onclick = async function () {
        if (!await UI.confirmar('Excluir esta foto?', 'Excluir')) return;
        try {
          await API.del('/midias/' + el.dataset.excluir);
          await abrir(_avaliacao.id, _avaliandoId);
        } catch (e) { UI.erro(e); }
      };
    });

    app.querySelectorAll('[data-potsi]').forEach(function (el) {
      el.onclick = async function () {
        try {
          var foto = fotoDe(el.dataset.potsi);
          if (!foto) return;
          var img = await MP.imagem(API.midia(foto.id));
          Marcacao.abrir(img, null, {
            avaliacaoId: _avaliacao.id,
            aoSalvar: function (p) { _potsi = p; desenhar(); },
            aoRemover: function () { _potsi = null; desenhar(); },
          });
        } catch (e) { UI.erro(e); }
      };
    });

    app.querySelectorAll('[data-baixar]').forEach(function (el) {
      el.onclick = function () { baixarMarcada(el.dataset.baixar); };
    });

    var bPontos = app.querySelector('[data-pontos="' + chave + '"]');
    if (bPontos) bPontos.onclick = function () { editarPontos(chave); };

    // Desenha a foto com o esqueleto por cima, quando já há análise.
    var canvas = document.getElementById('cv_' + chave);
    if (canvas) pintar(chave, canvas);
  }

  function ordenarVistas(lista) {
    var ordem = App.config.vistasPosturais.map(function (v) { return v[0]; });
    return lista.slice().sort(function (a, b) { return ordem.indexOf(a.view) - ordem.indexOf(b.view); });
  }

  async function editarPontos(chave) {
    var m = medidasDaVista(chave);
    var foto = fotoDe(chave);
    if (!foto) { UI.toast('Envie a foto desta vista primeiro.', 'erro'); return; }
    try {
      var img = await MP.imagem(API.midia(foto.id));
      // Sem análise automática desta vista: começa do modelo-padrão.
      if (!m || !m.pose) {
        m = AvaliaProPostura.vistaModelo(chave, img.naturalWidth / img.naturalHeight);
        m.novo = true;
      }
      EditorPontos.abrir(img, m, async function (nova) {
        if (nova.manual) nova.fotoId = foto.id;
        var atuais = (_analise && _analise.medidas && _analise.medidas.vistas) || [];
        var vistas = atuais.some(function (v) { return v.view === chave; })
          ? atuais.map(function (v) { return v.view === chave ? nova : v; })
          : ordenarVistas(atuais.concat([nova]));
        var r = await API.post('/avaliacoes/' + _avaliacao.id + '/analise-postural', {
          medidas: { vistas: vistas },
          achados: AvaliaProPostura.findings(vistas),
          qualidade: AvaliaProPostura.quality(vistas),
          modelo: (_analise && _analise.modelo) || { nome: 'marcacao_manual', versao: '1' },
        });
        _analise = r.analise;
        desenhar();
        UI.toast('Pontos salvos e medidas recalculadas. Assine a revisão de novo.');
        App.atualizarAvisoRevisao();
      });
    } catch (e) { UI.erro(e); }
  }

  // Vistas laterais são as únicas com linha de prumo ajustável (ver
  // Overlay.linhaPrumoLateral) — frontal/posterior não têm ponto de
  // orelha/quadril/tornozelo do MESMO lado formando uma vertical que faça
  // sentido de prumo clínico.
  function ehVistaLateral(chave) { return chave === 'lateral_dir' || chave === 'lateral_esq'; }

  // Imagem já carregada por canvas — { id, img } — evita rebuscar/redecodificar
  // a mesma foto da rede toda vez que a tela inteira redesenha (ver `pintar`
  // abaixo) ou a cada quadro do arrasto da linha de prumo (ver
  // ativarArrastoPrumo). 2026-09-15 (relato: foto enviada não aparecia
  // sozinha, só depois de atualizar a página ou enviar outra foto — nesse
  // notebook mais fraco, redesenhar as 4 vistas inteiras a cada envio
  // — mesmo as 3 que não mudaram — sobrecarregava o bastante pra parecer
  // travado/atrasado). Chave = ID da foto atual; troca só quando a foto
  // daquela vista muda de verdade.
  var imagensCarregadas = {};

  async function pintar(chave, canvas) {
    var foto = fotoDe(chave);
    if (!foto) return;
    var cache = imagensCarregadas[chave];
    if (cache && cache.id === foto.id) {
      // Mesma foto de antes — reusa a imagem já decodificada, sem gastar
      // rede/CPU de novo com um fetch+decode que não vai mudar nada na tela.
      canvas.width = cache.img.naturalWidth;
      canvas.height = cache.img.naturalHeight;
      redesenharCanvas(chave, canvas);
      if (ehVistaLateral(chave)) ativarArrastoPrumo(chave, canvas);
      return;
    }
    try {
      var img;
      try { img = await MP.imagem(API.midia(foto.id)); }
      catch (e1) { img = await MP.imagem(API.midia(foto.id)); }   // uma nova tentativa
      imagensCarregadas[chave] = { id: foto.id, img: img };
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      redesenharCanvas(chave, canvas);
      if (ehVistaLateral(chave)) ativarArrastoPrumo(chave, canvas);
    } catch (e) { /* foto ausente no disco — a rota já avisa */ }
  }

  // Redesenho "barato": reusa a imagem já decodificada (imagensCarregadas),
  // não busca nada da rede. Chamado tanto no primeiro desenho quanto a
  // cada quadro do arrasto da linha de prumo.
  function redesenharCanvas(chave, canvas) {
    var cacheAtual = imagensCarregadas[chave];
    var img = cacheAtual && cacheAtual.img;
    if (!img) return;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    var m = medidasDaVista(chave);
    if (m && m.pose) {
      var codigos = ((_analise && _analise.achados) || [])
        .filter(function (f) { return f.view === chave; })
        .map(function (f) { return f.code; });
      Overlay.desenhar(ctx, m.pose, canvas.width, canvas.height, codigos, true, true);
      Overlay.rotulosMedidas(ctx, m, canvas.width, canvas.height);
      if (ehVistaLateral(chave)) {
        var x = prumoXAtual[chave] != null ? prumoXAtual[chave]
          : (m.prumoX != null ? m.prumoX : Overlay.prumoXPadrao(m.pose, chave));
        Overlay.linhaPrumoLateral(ctx, x, m.pose, chave, canvas.width, canvas.height);
      }
    }
  }

  // Posição da linha de prumo EM ARRASTO (ainda não salva) — separado do
  // valor salvo em _analise (m.prumoX) pra não escrever no servidor a cada
  // pixel de movimento, só quando o arrasto termina (ver arrastarPrumo).
  var prumoXAtual = {};

  function ativarArrastoPrumo(chave, canvas) {
    canvas.style.touchAction = 'none';
    var arrastando = false;

    function xDoEvento(ev) {
      var rect = canvas.getBoundingClientRect();
      var xCss = ev.clientX - rect.left;
      return Math.max(0, Math.min(1, xCss / rect.width));
    }

    function pertoDaLinha(ev) {
      var m = medidasDaVista(chave);
      if (!m || !m.pose) return false;
      var atual = prumoXAtual[chave] != null ? prumoXAtual[chave]
        : (m.prumoX != null ? m.prumoX : Overlay.prumoXPadrao(m.pose, chave));
      var rect = canvas.getBoundingClientRect();
      var xCss = ev.clientX - rect.left;
      var distanciaCss = Math.abs(xCss - atual * rect.width);
      return distanciaCss < Math.max(18, rect.width * 0.03); // margem generosa pra dedo/mouse impreciso
    }

    canvas.addEventListener('pointerdown', function (ev) {
      if (!pertoDaLinha(ev)) return;
      arrastando = true;
      canvas.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!arrastando) return;
      prumoXAtual[chave] = xDoEvento(ev);
      redesenharCanvas(chave, canvas);
    });

    async function soltar(ev) {
      if (!arrastando) return;
      arrastando = false;
      var x = prumoXAtual[chave];
      if (x == null) return;
      try {
        var r = await API.put('/avaliacoes/' + _avaliacao.id + '/analise-postural/prumo', { view: chave, x: x });
        _analise = r.analise;
      } catch (e) {
        UI.toast('Não consegui salvar a posição da linha de prumo — ela volta ao normal ao recarregar.', 'erro');
      } finally {
        delete prumoXAtual[chave];
        redesenharCanvas(chave, canvas);
      }
    }
    canvas.addEventListener('pointerup', soltar);
    canvas.addEventListener('pointercancel', soltar);
  }

  function medidasDaVista(chave) {
    var vistas = _analise && _analise.medidas && _analise.medidas.vistas;
    if (!vistas) return null;
    return vistas.filter(function (v) { return v.view === chave; })[0] || null;
  }

  // ── captura ───────────────────────────────────────────────────
  // Texto das vistas vem do protocolo (core/protocolo-fotos.js), o
  // mesmo que aparece no painel e no relatório.
  var PF = AvaliaProProtocoloFotos;
  var INSTRUCOES = {};
  Object.keys(PF.VISTAS).forEach(function (k) {
    INSTRUCOES[k] = PF.instrucaoDaVista(k) + ' Confira: ' + PF.conferirDaVista(k);
  });

  // Painel do protocolo. Vem aberto enquanto não há foto nenhuma —
  // é antes da primeira captura que ele precisa ser lido.
  function protocoloHtml(aberto) {
    var lista = function (itens) {
      return '<ul style="margin:4px 0 8px 18px;padding:0;">' + itens.map(function (t) {
        return '<li>' + esc(t) + '</li>';
      }).join('') + '</ul>';
    };
    return '<details class="nota" style="margin-top:8px;"' + (aberto ? ' open' : '') + '>' +
      '<summary style="cursor:pointer;font-weight:600;">Protocolo de fotos (' + esc(PF.VERSAO) +
      ') — leia antes de fotografar</summary>' +
      '<p style="margin:6px 0;">Perspectiva, rotação do corpo e câmera inclinada são a maior ' +
      'fonte de erro deste método. Repita exatamente o mesmo arranjo em todas as vistas e reavaliações.</p>' +
      PF.PREPARO.map(function (g) { return '<b>' + esc(g.titulo) + '</b>' + lista(g.itens); }).join('') +
      '<b>Ordem das vistas</b><ol style="margin:4px 0 8px 18px;padding:0;">' +
      PF.ORDEM.map(function (k) {
        var v = PF.VISTAS[k];
        return '<li><b>' + esc(v.titulo) + ':</b> ' + esc(v.instrucao) +
          ' <i>Confira: ' + esc(v.conferir) + '</i></li>';
      }).join('') + '</ol>' +
      '<b>Refaça a foto se houver</b>' + lista(PF.INVALIDA) +
      '</details>';
  }

  async function capturar(chave) {
    // Silhueta-fantasma: a mesma vista na avaliação postural anterior
    // deste avaliando, para repetir o enquadramento.
    var fantasma = await fantasmaDe(chave);
    var res;
    try {
      res = await Captura.abrir({
        modo: 'foto',
        titulo: 'Captura — ' + (INSTRUCOES[chave] ? chave.replace('_', ' ') : chave),
        instrucao: INSTRUCOES[chave] + ' Mantenha-se parado por 2 segundos.',
        fantasmaSrc: fantasma,
        quadros: 30, janela: 2500,
      });
    } catch (e) { return; }   // cancelado

    UI.toast('Processando ' + res.quadros.length + ' quadros…');
    try {
      // Roda o MediaPipe em cada quadro AGORA, enquanto os quadros
      // estão em memória. Só o quadro central é gravado como foto; os
      // demais servem à mediana e à margem de erro.
      var lm = await MP.landmarker('IMAGE');
      var amostras = [];
      for (var i = 0; i < res.quadros.length; i++) {
        var img = await MP.imagem(res.quadros[i]);
        var det = lm.detect(img);
        if (det.landmarks && det.landmarks[0]) {
          amostras.push(AvaliaProPostura.metrics(
            chave, det.landmarks[0], img.naturalWidth / img.naturalHeight));
        }
      }
      if (!amostras.length) {
        UI.toast('Não foi possível identificar o corpo. Tente com mais luz e distância.', 'erro');
        return;
      }
      _amostras[chave] = amostras;
      await enviarFoto(chave, res.principal);
      UI.toast(amostras.length + ' quadros usados — a medida sai com margem de erro.');
    } catch (e) { UI.erro(e); }
  }

  async function fantasmaDe(chave) {
    try {
      var r = await API.get('/avaliandos/' + _avaliandoId + '/avaliacoes?tipo=Postural');
      var anteriores = r.avaliacoes.filter(function (a) {
        return a.id !== _avaliacao.id && a.data <= _avaliacao.data;
      });
      if (!anteriores.length) return null;
      var ultima = anteriores[anteriores.length - 1];
      var det = await API.get('/avaliacoes/' + ultima.id);
      var m = (det.avaliacao.midias || []).filter(function (x) {
        return x.categoria === 'foto_postural' && x.chave === chave;
      })[0];
      return m ? API.midia(m.id) : null;
    } catch (e) { return null; }
  }

  // Troca o "Sem foto" da vista por um aviso de envio, para que a tela
  // mostre algo no mesmo instante em vez de parecer parada.
  function marcarEnviando(chave, texto) {
    var campo = document.getElementById('up_' + chave);
    var vazio = campo && campo.parentNode && campo.parentNode.querySelector('.midia-vazia');
    if (vazio) vazio.textContent = texto;
  }

  async function enviarFoto(chave, dataUrl) {
    var avaliacaoId = _avaliacao.id;
    // Na versão online a foto vai para o banco: menor = envio e leitura
    // bem mais rápidos, e 1280 px sobra para o detector de pose.
    var nuvem = App.config.armazenamento && App.config.armazenamento !== 'disco';
    var pronta = await UI.reduzirImagem(dataUrl, nuvem ? 1280 : 1600, nuvem ? 0.85 : 0.92);

    marcarEnviando(chave, 'Enviando foto…');
    var img = await MP.imagem(pronta);        // já decodificada, sem rede
    var resp;
    try {
      resp = await API.post('/avaliacoes/' + avaliacaoId + '/midias', {
        categoria: 'foto_postural', chave: chave, dados: pronta,
      });
    } catch (e) { marcarEnviando(chave, 'Sem foto'); throw e; }
    if (!_avaliacao || _avaliacao.id !== avaliacaoId) return;   // saiu da tela

    // Mostra a foto agora, com os bytes que já estão aqui — sem esperar
    // outra ida ao servidor nem reler a imagem do banco.
    var nova = {
      id: resp.midia.id, categoria: 'foto_postural', chave: chave,
      mime: resp.midia.mime, bytes: resp.midia.bytes,
      url: 'midias/' + resp.midia.id, liberado: false,
    };
    _avaliacao.midias = (_avaliacao.midias || []).filter(function (m) {
      return !(m.categoria === 'foto_postural' && m.chave === chave);
    }).concat([nova]);
    imagensCarregadas[chave] = { id: nova.id, img: img };
    desenhar();

    // Sincroniza com o servidor em segundo plano, sem redesenhar.
    API.get('/avaliacoes/' + avaliacaoId).then(function (r) {
      if (_avaliacao && _avaliacao.id === avaliacaoId) _avaliacao = r.avaliacao;
    }).catch(function () { /* a cópia local já está certa */ });
  }

  // ── análise ───────────────────────────────────────────────────
  async function analisar() {
    var botao = document.getElementById('posAnalisar');
    botao.disabled = true;
    botao.textContent = 'Analisando…';
    try {
      // A primeira análise baixa o modelo (~30 MB) — no celular pode levar
      // um minuto. Mostra isso em vez de parecer que o botão não fez nada.
      botao.textContent = 'Carregando modelo…';
      UI.toast('Carregando o modelo de análise. Na primeira vez pode levar até 1 minuto.');
      var lm = await Promise.race([
        MP.landmarker('IMAGE'),
        new Promise(function (_, rej) {
          setTimeout(function () {
            var e = new Error('O modelo demorou demais para carregar. Confira a internet e tente de novo.');
            rej(e);
          }, 150000);
        }),
      ]);
      botao.textContent = 'Analisando…';
      var vistas = [];

      for (var i = 0; i < App.config.vistasPosturais.length; i++) {
        var chave = App.config.vistasPosturais[i][0];
        var foto = fotoDe(chave);
        if (!foto) continue;

        // Se a vista foi capturada nesta sessão, usa a rajada (mediana
        // + margem de erro). Se veio de arquivo ou de outra sessão,
        // analisa o quadro único que está gravado.
        if (_amostras[chave] && _amostras[chave].length > 1) {
          vistas.push(AvaliaProPostura.medianMetrics(_amostras[chave]));
          continue;
        }
        var img = await MP.imagem(API.midia(foto.id));
        var det = lm.detect(img);
        if (!det.landmarks || !det.landmarks[0]) continue;
        vistas.push(AvaliaProPostura.metrics(
          chave, det.landmarks[0], img.naturalWidth / img.naturalHeight));
      }

      // Vista marcada à mão em que o detector não achou o corpo continua.
      App.config.vistasPosturais.forEach(function (vv) {
        var antiga = medidasDaVista(vv[0]), f = fotoDe(vv[0]);
        if (antiga && antiga.manual && f && antiga.fotoId === f.id &&
            !vistas.some(function (v) { return v.view === vv[0]; })) vistas.push(antiga);
      });
      vistas = ordenarVistas(vistas);

      if (vistas.length < 2) {
        UI.toast('O corpo não foi identificado em pelo menos duas fotos. ' +
          'Use “✋ Marcar à mão” nas vistas que faltam.', 'erro');
        botao.disabled = false;
        botao.textContent = 'Analisar fotos';
        return;
      }

      // Reanalisar não desfaz o que foi corrigido à mão na MESMA foto.
      vistas = vistas.map(function (v) {
        var antiga = medidasDaVista(v.view);
        var foto = fotoDe(v.view);
        if (v === antiga) return v;
        if (!antiga || !antiga.manual || !foto || antiga.fotoId !== foto.id) return v;
        var mantida = Object.assign({}, antiga, { auto: v, quality: v.quality });
        delete mantida.semAutomatico;
        return mantida;
      });

      var achados = AvaliaProPostura.findings(vistas);
      var qualidade = AvaliaProPostura.quality(vistas);

      var r = await API.post('/avaliacoes/' + _avaliacao.id + '/analise-postural', {
        medidas: { vistas: vistas },
        achados: achados,
        qualidade: qualidade,
        modelo: MP.modeloUsado('IMAGE'),
      });
      _analise = r.analise;
      desenhar();
      UI.toast('Análise concluída. Confira e assine a revisão.');
      App.atualizarAvisoRevisao();
    } catch (e) {
      botao.disabled = false;
      botao.textContent = 'Analisar fotos';
      if (e.codigo === 'MEDIAPIPE_AUSENTE') {
        UI.abrirModal('<h3 style="margin:0 0 10px;">MediaPipe não instalado</h3>' +
          '<p style="white-space:pre-wrap;font-size:14px;">' + esc(e.message) + '</p>' +
          '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
          '<button class="btn" data-fechar-modal>Entendi</button></div>');
      } else UI.erro(e);
    }
  }

  // ── resultado ─────────────────────────────────────────────────
  function desenharAnalise() {
    var caixa = document.getElementById('posAnalise');
    if (!caixa) return;
    if (!_analise) {
      caixa.innerHTML = '<div class="cartao"><div class="vazio">' +
        'Nenhuma análise ainda. Envie ao menos duas vistas e toque em “Analisar fotos”.' +
        '</div></div>';
      return;
    }

    var vistas = (_analise.medidas && _analise.medidas.vistas) || [];
    var triagem = AvaliaProPostura.interpretations(vistas, lerTriagemClinica());
    var achados = _analise.achados || [];
    var deMovimento = achados.filter(function (f) { return f.code !== 'capture_stability'; });
    var deCaptura = achados.filter(function (f) { return f.code === 'capture_stability'; });

    var h = '<div class="cartao">';

    // O aviso de não revisada vem antes de qualquer número.
    if (!_analise.revisado) {
      h += '<div class="achado"><b>Triagem automática — ainda não revisada</b>' +
        '<div class="criterio">Os itens abaixo foram calculados por um modelo a ' +
        'partir de fotos 2D. São indicadores de triagem, não diagnóstico. Confira e ' +
        'assine antes de entregar ao avaliado.</div></div>';
    } else {
      h += '<div class="achado" style="border-left-color:var(--verde);">' +
        '<b>Revisada por ' + esc(_analise.revisado_por) + '</b>' +
        '<div class="criterio">' + UI.dataBr(_analise.revisado_em) +
        (_analise.revisao_notas ? ' — ' + esc(_analise.revisao_notas) : '') + '</div></div>';
    }

    h += '<div class="cartao-titulo" style="margin-top:12px;"><h3>Medidas</h3>' +
      '<span class="nota">' + esc(_analise.modelo.nome) + ' · ' +
      esc(_analise.protocolo) +
      (_analise.qualidade.visibilidadeMedia != null
        ? ' · visibilidade média ' + UI.num(_analise.qualidade.visibilidadeMedia) + '%' : '') +
      (_analise.qualidade.vistasManuais
        ? ' · ' + _analise.qualidade.vistasManuais + ' vista(s) marcada(s) só à mão' : '') +
      '</span></div>';

    h += '<div class="tabela-rolagem"><table><thead><tr><th>Vista</th><th>Medida</th>' +
      '<th>Valor</th></tr></thead><tbody>' +
      vistas.map(function (v) { return linhasMedidas(v); }).join('') +
      '</tbody></table></div>';

    if (vistas.some(function (v) { return !v.sampleCount && !v.manual; })) {
      h += '<p class="nota">Vistas capturadas de arquivo (e não pela câmera do app) ' +
        'não trazem margem de erro: com um quadro só não há como estimar a dispersão ' +
        'da detecção.</p>';
    }
    h += '</div>';

    if (deMovimento.length) {
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Achados</h3></div>' +
        deMovimento.map(function (f) {
          return '<div class="achado"><b>' + esc(f.label) +
            ' <span class="valor">' + esc(f.value) + '</span></b>' +
            '<div class="criterio">' + esc(AvaliaProPostura.viewLabel(f.view)) + ' · ' +
            esc(f.reference) + '</div>' +
            '<div class="conduta">' + esc(f.suggestion) + '</div></div>';
        }).join('') + '</div>';
    }

    if (deCaptura.length) {
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Qualidade da captura</h3></div>' +
        deCaptura.map(function (f) {
          return '<div class="achado qualidade"><b>' + esc(f.label) +
            ' <span class="valor">' + esc(f.value) + '</span></b>' +
            '<div class="conduta">' + esc(f.suggestion) + '</div></div>';
        }).join('') + '</div>';
    }

    // Triagem clínica manual — Adams, ATR e cifose. São medidas que o
    // profissional faz com a mão e o escoliômetro, e que mudam o peso
    // das hipóteses.
    h += '<div class="cartao"><div class="cartao-titulo"><h3>Triagem clínica</h3></div>' +
      '<p class="nota" style="margin-top:-6px;">Preenchida pelo profissional. Foto 2D ' +
      'não mede ângulo de Cobb nem curva torácica; estes campos é que dão peso clínico ' +
      'às hipóteses abaixo.</p>' +
      triagemClinicaHtml() + '</div>';

    if (triagem.length) {
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Possíveis padrões a investigar</h3></div>' +
        triagem.map(function (t) {
          return '<div class="hipotese"><b>' + esc(t.title) + '</b>' +
            '<div class="confianca">Confiança: ' + esc(t.confidence) + '</div>' +
            '<p>' + esc(t.rationale) + '</p>' +
            '<ul>' + t.actions.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') + '</ul>' +
            '<div class="encaminhar"><b>Encaminhar:</b> ' + esc(t.refer) + '</div>' +
            '<div style="margin-top:6px;">' + t.evidence.map(function (e) {
              return '<div><a href="' + esc(e.url) + '" target="_blank" rel="noopener">' +
                esc(e.label) + '</a></div>';
            }).join('') + '</div></div>';
        }).join('') + '</div>';
    }

    // Assinatura.
    h += '<div class="cartao"><div class="cartao-titulo"><h3>Revisão do profissional</h3></div>' +
      '<div class="campos" style="grid-template-columns:1fr 2fr;">' +
      '<div class="campo"><label for="posRevPor">Responsável</label>' +
      '<input id="posRevPor" value="' + esc(_analise.revisado_por || '') + '" ' +
      'placeholder="Nome e registro (CREF/CREFITO)"></div>' +
      '<div class="campo"><label for="posRevNotas">Observações da revisão</label>' +
      '<input id="posRevNotas" value="' + esc(_analise.revisao_notas || '') + '" ' +
      'placeholder="O que confere, o que descarta, o que encaminha"></div></div>' +
      '<div class="acoes" style="margin-top:12px;">' +
      '<button class="btn verde" id="posAssinar">' +
      (_analise.revisado ? 'Atualizar revisão' : 'Assinar revisão') + '</button>' +
      '<button class="btn contorno" id="posRelatorio">Baixar relatório</button>' +
      '<button class="btn perigo" id="posDescartarAnalise">Descartar análise</button>' +
      '</div></div>';

    caixa.innerHTML = h;

    document.getElementById('posAssinar').onclick = assinar;
    document.getElementById('posRelatorio').onclick = function () { Relatorio.postural(_avaliacao, _analise, triagem); };
    // Descarta só a análise (achados, medidas, revisão assinada) — mantém a
    // avaliação e as fotos. 2026-09-15: sem isso, trocar as fotos (excluir
    // e adicionar outras) não tirava os números antigos da tela — nada
    // limpava a análise salva quando as fotos mudavam, então ela continuava
    // aparecendo como se ainda valesse pro conjunto de fotos atual.
    document.getElementById('posDescartarAnalise').onclick = async function () {
      if (!await UI.confirmar(
        'Descartar esta análise (medidas, achados e a revisão assinada)? As fotos continuam salvas — dá pra analisar de novo depois.',
        'Descartar')) return;
      try {
        await API.del('/avaliacoes/' + _avaliacao.id + '/analise-postural');
        _analise = null;
        UI.toast('Análise descartada.');
        desenhar();
      } catch (e) { UI.erro(e); }
    };
    ligarTriagemClinica();
  }

  function linhasMedidas(v) {
    var rotulo = AvaliaProPostura.viewLabel(v.view);
    var pares = v.view === 'frontal' || v.view === 'posterior'
      ? [['shoulderTilt', 'Desnível dos ombros', '°'],
        ['hipTilt', 'Desnível da pelve', '°'],
        ['kneeLevel', 'Desnível dos joelhos', '°'],
        ['trunkShiftPct', 'Deslocamento do tronco', '%'],
        ['kneeMedialPct', 'Medialização do joelho', '%']]
      : [['forwardHeadPct', 'Deslocamento cabeça–ombro', '%'],
        ['cervicothoracicFlexion', 'Flexão cervicotorácica', '°'],
        ['trunkLean', 'Inclinação do tronco', '°'],
        ['kneeFlexion', 'Flexão do joelho', '°'],
        ['hipProjectionPct', 'Projeção lombo-pélvica', '%']];

    return pares.filter(function (p) { return v[p[0]] != null; }).map(function (p, i) {
      var sd = v[p[0] + 'Stdev'];
      return '<tr><td>' + (i === 0 ? esc(rotulo) +
        (v.semAutomatico ? ' <span class="selo">marcado à mão</span>'
          : v.manual ? ' <span class="selo">ajustado à mão</span>'
          : v.sampleCount ? ' <span class="selo">' + v.sampleCount + ' quadros</span>' : '') : '') +
        '</td><td>' + esc(p[1]) + '</td><td class="num">' +
        UI.num(v[p[0]]) + p[2] +
        (sd ? ' <span class="neutro">± ' + UI.num(sd) + p[2] + '</span>' : '') +
        '</td></tr>';
    }).join('');
  }

  // ── triagem clínica manual ────────────────────────────────────
  function lerTriagemClinica() {
    // Só o que está gravado NESTA avaliação — nunca um valor guardado na
    // tela, que passaria de um avaliando para outro.
    return (_avaliacao.fields && _avaliacao.fields._triagem) || {};
  }

  function triagemClinicaHtml() {
    var t = lerTriagemClinica();
    var opcao = function (id, rotulo, atual) {
      return '<div class="campo"><label for="' + id + '">' + esc(rotulo) + '</label>' +
        '<select id="' + id + '">' +
        ['', 'negative', 'positive'].map(function (v) {
          return '<option value="' + v + '"' + (atual === v ? ' selected' : '') + '>' +
            (v === '' ? 'não avaliado' : v === 'negative' ? 'negativo' : 'positivo') +
            '</option>';
        }).join('') + '</select></div>';
    };
    return '<div class="campos">' +
      opcao('tcAdams', 'Teste de Adams (flexão anterior)', t.adams || '') +
      '<div class="campo"><label for="tcAtr">Rotação do tronco — ATR (°)</label>' +
      '<input id="tcAtr" type="number" step="0.5" value="' + esc(t.atrDegrees || '') + '" ' +
      'placeholder="escoliômetro"></div>' +
      opcao('tcCifose', 'Triagem de hipercifose', t.kyphosis || '') +
      '<div class="campo"><label for="tcMetodo">Método usado na cifose</label>' +
      '<input id="tcMetodo" value="' + esc(t.kyphosisMethod || '') + '" ' +
      'placeholder="inclinômetro, flexicurva…"></div>' +
      '<div class="campo"><label for="tcGraus">Cifose (°)</label>' +
      '<input id="tcGraus" type="number" step="1" value="' + esc(t.kyphosisDegrees || '') + '"></div>' +
      '</div><div class="acoes" style="margin-top:10px;">' +
      '<button class="btn contorno" id="tcAplicar">Aplicar à análise</button></div>';
  }

  function ligarTriagemClinica() {
    var b = document.getElementById('tcAplicar');
    if (!b) return;
    b.onclick = async function () {
      var triagem = {
        adams: document.getElementById('tcAdams').value,
        atrDegrees: document.getElementById('tcAtr').value,
        kyphosis: document.getElementById('tcCifose').value,
        kyphosisMethod: document.getElementById('tcMetodo').value,
        kyphosisDegrees: document.getElementById('tcGraus').value,
      };
      // A triagem fica junto da avaliação, não da análise: ela é
      // medida do profissional, e sobrevive a uma reanálise das fotos.
      b.disabled = true;
      try {
        var id = _avaliacao.id;
        var assinada = !!(_analise && _analise.revisado);
        _avaliacao = (await API.put('/avaliacoes/' + id, { fields: { _triagem: triagem } })).avaliacao;
        _analise = (await API.get('/avaliacoes/' + id + '/analise-postural')).analise;
        desenharAnalise();
        UI.toast('Triagem salva — as hipóteses foram recalculadas.' +
          (assinada && !_analise.revisado ? ' Assine a revisão de novo.' : ''));
        App.atualizarAvisoRevisao();
      } catch (e) { b.disabled = false; UI.erro(e); }
    };
  }

  async function assinar() {
    var por = document.getElementById('posRevPor').value.trim();
    if (!por) { UI.toast('Informe quem está assinando a revisão.', 'erro'); return; }
    try {
      var r = await API.post('/avaliacoes/' + _avaliacao.id + '/analise-postural/revisar', {
        por: por, notas: document.getElementById('posRevNotas').value.trim(),
      });
      _analise = r.analise;
      desenharAnalise();
      UI.toast('Revisão assinada.');
      App.atualizarAvisoRevisao();
    } catch (e) { UI.erro(e); }
  }

  async function baixarMarcada(chave) {
    var canvas = document.getElementById('cv_' + chave);
    if (!canvas) return;
    canvas.toBlob(function (blob) {
      if (blob) UI.baixar(blob, 'postura-' + UI.nomeArquivo(chave) + '-marcada.png');
    }, 'image/png');
  }

  return { abrir: abrir };
}());
