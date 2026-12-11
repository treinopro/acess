'use strict';

// ─────────────────────────────────────────────────────────────────
// Leitura das anotações por foto — a tela (item 1 do pedido).
//
// O fluxo tem três passos e o do meio é o que importa:
//
//   1. escolher a(s) foto(s) da ficha
//   2. CONFERIR o que foi lido, campo a campo
//   3. salvar
//
// O passo 2 não é uma formalidade. A leitura de manuscrito erra, e
// erra de um jeito específico: 1 vira 7, 0 vira 6, uma dobra de 12,5
// vira 125. Um erro desses não avisa que aconteceu — ele só faz o %G
// sair um pouco diferente, e vira histórico. Por isso cada campo
// mostra a confiança e o trecho que o modelo diz ter lido, e os campos
// duvidosos vêm destacados em amarelo.
//
// O pedido foi "restando pra mim apenas conferir ou complementar" —
// então conferir tem de ser rápido, mas tem de acontecer antes de
// gravar, não depois.
// ─────────────────────────────────────────────────────────────────

var Extracao = (function () {
  var esc = UI.esc;
  var _imagens = [];      // [{ dataUrl, mime, dados }]
  var _proposta = null;
  var _ctx = null;        // { avaliandoId, tipo, protocolo, avaliacaoId? }

  function abrir(ctx) {
    if (!App.config.extracao.disponivel) {
      UI.abrirModal(
        '<h3 style="margin:0 0 10px;">Leitura por foto indisponível</h3>' +
        '<p style="white-space:pre-wrap;font-size:14px;">' +
        esc(App.config.extracao.motivo) + '</p>' +
        '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
        '<button class="btn" data-fechar-modal>Entendi</button></div>');
      return;
    }
    _ctx = ctx;
    _imagens = [];
    _proposta = null;
    telaEscolha();
  }

  // ── passo 1: escolher fotos ───────────────────────────────────
  function telaEscolha() {
    var tipos = Object.keys(App.config.tipos)
      .filter(function (t) { return App.config.tipos[t].extraivelPorFoto; });

    var c = UI.abrirModal(
      '<h3 style="margin:0 0 4px;">Ler anotação por foto</h3>' +
      '<p class="nota" style="margin:0 0 14px;">Fotografe a ficha preenchida. ' +
      'O app lê os valores e você confere antes de salvar.</p>' +

      '<div class="campos" style="grid-template-columns:1fr 1fr;">' +
      '<div class="campo"><label for="exTipo">Tipo da avaliação</label>' +
      '<select id="exTipo">' + tipos.map(function (t) {
        return '<option value="' + esc(t) + '"' + (t === _ctx.tipo ? ' selected' : '') + '>' +
          esc(App.config.tipos[t].icone + ' ' + t) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="campo" id="exProtoCaixa"></div>' +
      '</div>' +

      '<div class="campo largo" style="margin-top:12px;">' +
      '<label>Fotos da anotação</label>' +
      '<input type="file" id="exArquivos" accept="image/*" multiple>' +
      '<p class="nota">Até 4 fotos — útil para ficha frente e verso, ou folha ' +
      'grande fotografada em partes. Luz boa e a folha inteira no quadro ajudam mais ' +
      'que resolução alta.</p></div>' +

      '<div id="exMiniaturas" class="grade-midia" style="margin-top:10px;"></div>' +

      '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
      '<button class="btn contorno" data-fechar-modal>Cancelar</button>' +
      '<button class="btn" id="exLer" disabled>Ler fotos</button></div>' +
      '<div id="exProgresso" style="margin-top:12px;"></div>',
      { largo: true });

    montarProtocolo();
    c.querySelector('#exTipo').onchange = montarProtocolo;
    c.querySelector('#exArquivos').onchange = aoEscolherArquivos;
    c.querySelector('#exLer').onclick = ler;
  }

  function montarProtocolo() {
    var tipo = document.getElementById('exTipo').value;
    var def = App.config.tipos[tipo];
    var caixa = document.getElementById('exProtoCaixa');
    if (!def.protocolos) { caixa.innerHTML = ''; return; }
    caixa.innerHTML = '<label for="exProto">Protocolo</label><select id="exProto">' +
      Object.keys(def.protocolos).map(function (k) {
        return '<option value="' + esc(k) + '"' +
          (k === (_ctx.protocolo || def.protocoloPadrao) ? ' selected' : '') + '>' +
          esc(def.protocolos[k].label) + '</option>';
      }).join('') + '</select>';
  }

  async function aoEscolherArquivos(ev) {
    var arquivos = Array.prototype.slice.call(ev.target.files || []).slice(0, 4);
    _imagens = [];
    for (var i = 0; i < arquivos.length; i++) {
      try {
        var bruto = await UI.lerArquivo(arquivos[i]);
        // Reduz antes de mandar: acima de ~1600 px o modelo não lê
        // melhor e o envio fica lento à toa.
        var reduzida = await UI.reduzirImagem(bruto, 1600, 0.9);
        _imagens.push({ dataUrl: reduzida, nome: arquivos[i].name });
      } catch (e) { UI.erro(e); }
    }
    document.getElementById('exMiniaturas').innerHTML = _imagens.map(function (im, i) {
      return '<div class="midia-caixa"><h4>Foto ' + (i + 1) + '</h4>' +
        '<img src="' + im.dataUrl + '" alt="Anotação ' + (i + 1) + '"></div>';
    }).join('');
    document.getElementById('exLer').disabled = !_imagens.length;
  }

  // ── passo 2: ler ──────────────────────────────────────────────
  async function ler() {
    var botao = document.getElementById('exLer');
    var prog = document.getElementById('exProgresso');
    botao.disabled = true;
    botao.textContent = 'Lendo…';
    prog.innerHTML = '<div class="barra"><i style="width:35%"></i></div>' +
      '<p class="nota">Enviando ao modelo de visão. Costuma levar de 3 a 10 segundos.</p>';

    var protoEl = document.getElementById('exProto');
    try {
      var r = await API.post('/extracao', {
        tipo: document.getElementById('exTipo').value,
        protocolo: protoEl ? protoEl.value : null,
        avaliandoId: _ctx.avaliandoId,
        imagens: _imagens.map(function (i) { return { dados: i.dataUrl }; }),
      });
      _proposta = r.proposta;
      telaConferencia();
    } catch (e) {
      botao.disabled = false;
      botao.textContent = 'Ler fotos';
      prog.innerHTML = '<div class="achado"><b>Não deu para ler</b>' +
        '<div class="criterio">' + esc(e.message) + '</div></div>';
    }
  }

  // ── passo 3: conferir e salvar ────────────────────────────────
  function telaConferencia() {
    var p = _proposta;
    var def = App.config.tipos[p.tipo];

    var qualidade = p.legibilidade === 'boa'
      ? '<span class="selo ok">imagem legível</span>'
      : p.legibilidade === 'ruim'
        ? '<span class="selo alerta">imagem de leitura difícil — confira tudo</span>'
        : '<span class="selo">legibilidade regular</span>';

    var resumo = '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">' +
      '<span class="selo foto">' + UI.plural(p.totalLidos, 'campo lido', 'campos lidos') + '</span>' +
      (p.precisamConferencia
        ? '<span class="selo alerta">' + p.precisamConferencia + ' pedindo atenção</span>' : '') +
      qualidade +
      '<span class="selo">' + esc(p.modelo) + ' · ' + (p.ms / 1000).toFixed(1).replace('.', ',') + 's</span>' +
      '</div>';

    var alertas = p.alertas && p.alertas.length
      ? '<div style="margin-bottom:12px;">' + p.alertas.map(function (a) {
        return '<div class="achado"><b>Atenção</b><div class="criterio">' + esc(a) + '</div></div>';
      }).join('') + '</div>' : '';

    var confereNome = p.nome
      ? '<p class="nota">Nome escrito na ficha: <b>' + esc(p.nome) + '</b></p>' : '';

    UI.abrirModal(
      '<h3 style="margin:0 0 4px;">Conferir a leitura</h3>' +
      '<p class="nota" style="margin:0 0 12px;">Campos em <b style="color:var(--acento)">azul</b> ' +
      'foram lidos da foto; em <b style="color:var(--amarelo)">amarelo</b> pedem conferência. ' +
      'Corrija o que estiver errado e complete o que faltar — nada foi salvo ainda.</p>' +
      resumo + alertas + confereNome +

      '<div class="campos" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">' +
      '<div class="campo"><label for="exData">Data da avaliação</label>' +
      '<input type="date" id="exData" value="' + esc(p.data || UI.hoje()) + '"></div>' +
      (p.idadeSugerida != null
        ? '<div class="campo"><label>Idade pela data de nascimento</label>' +
          '<input value="' + p.idadeSugerida + ' anos" disabled></div>' : '') +
      '</div>' +

      '<div id="exFormulario"></div>' +

      '<details style="margin-top:12px;"><summary class="nota" style="cursor:pointer;">' +
      'Ver as fotos usadas</summary><div class="grade-midia" style="margin-top:8px;">' +
      _imagens.map(function (im, i) {
        return '<div class="midia-caixa"><h4>Foto ' + (i + 1) + '</h4>' +
          '<img src="' + im.dataUrl + '"></div>';
      }).join('') + '</div></details>' +

      '<div class="acoes" style="justify-content:space-between;margin-top:16px;">' +
      '<button class="btn contorno" id="exDescartar">Descartar leitura</button>' +
      '<div class="acoes">' +
      '<button class="btn contorno" id="exVoltar">Trocar as fotos</button>' +
      '<button class="btn verde" id="exSalvar">Conferi — salvar avaliação</button>' +
      '</div></div>',
      { largo: true });

    // Idade vem da data de nascimento, não do que estava escrito: um
    // número manuscrito vale menos que a data cadastrada, e idade
    // errada muda o %G calculado.
    var valores = {};
    if (p.idadeSugerida != null) valores.idade = String(p.idadeSugerida);

    Formulario.montar(document.getElementById('exFormulario'), {
      tipo: p.tipo,
      protocolo: p.protocolo,
      valores: valores,
      proposta: p.campos,
    });

    document.getElementById('exVoltar').onclick = telaEscolha;
    document.getElementById('exDescartar').onclick = descartar;
    document.getElementById('exSalvar').onclick = salvar;
  }

  async function descartar() {
    if (!await UI.confirmar('Descartar esta leitura?', 'Descartar')) return;
    try { await API.post('/extracao/' + _proposta.id + '/descartar'); } catch (e) { /* registro de auditoria, não bloqueia */ }
    UI.fecharModal();
  }

  async function salvar() {
    var botao = document.getElementById('exSalvar');
    botao.disabled = true;
    botao.textContent = 'Salvando…';
    try {
      var r = await API.post('/extracao/' + _proposta.id + '/aceitar', {
        avaliandoId: _ctx.avaliandoId,
        avaliacaoId: _ctx.avaliacaoId || null,
        data: document.getElementById('exData').value,
        fields: Formulario.coletar(),
        observacoes: _proposta.observacoes || null,
        // A foto original fica guardada junto da avaliação: é o
        // documento de origem, e sem ele conferir um número estranho
        // daqui a seis meses vira palavra contra palavra.
        imagens: _imagens.map(function (i) { return { dados: i.dataUrl }; }),
      });
      UI.fecharModal();
      UI.toast('Avaliação salva a partir da foto.');
      if (_ctx.aoSalvar) _ctx.aoSalvar(r.avaliacao);
    } catch (e) {
      botao.disabled = false;
      botao.textContent = 'Conferi — salvar avaliação';
      UI.erro(e);
    }
  }

  return { abrir: abrir };
}());
