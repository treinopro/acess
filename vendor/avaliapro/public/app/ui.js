'use strict';

// Utilidades de interface compartilhadas por todas as telas.

var UI = (function () {
  // Escapa texto para interpolação em HTML. Nome de aluno e observação
  // são digitados por pessoas, e um `<` num campo de texto não pode
  // virar tag.
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var _toastTimer = null;
  function toast(msg, tipo) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast' + (tipo === 'erro' ? ' erro' : '');
    el.hidden = false;
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () { el.hidden = true; },
      tipo === 'erro' ? 6500 : 3200);
  }

  function erro(e) {
    console.error(e);
    toast(e && e.message ? e.message : 'Algo deu errado.', 'erro');
  }

  // ── modal ─────────────────────────────────────────────────────
  var _aoFechar = null;
  function abrirModal(html, opcoes) {
    opcoes = opcoes || {};
    var m = document.getElementById('modal');
    var c = document.getElementById('modalCaixa');
    c.className = 'modal-caixa' + (opcoes.largo ? ' largo' : '');
    c.innerHTML = html;
    m.hidden = false;
    _aoFechar = opcoes.aoFechar || null;
    return c;
  }
  function fecharModal() {
    document.getElementById('modal').hidden = true;
    document.getElementById('modalCaixa').innerHTML = '';
    if (_aoFechar) { var f = _aoFechar; _aoFechar = null; f(); }
  }

  document.addEventListener('click', function (ev) {
    if (ev.target.id === 'modal') fecharModal();
    if (ev.target.closest('[data-fechar-modal]')) fecharModal();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !document.getElementById('modal').hidden) fecharModal();
  });

  function confirmar(mensagem, textoBotao) {
    return new Promise(function (resolve) {
      var c = abrirModal(
        '<h3 style="margin:0 0 10px;font-size:16px;">' + esc(mensagem) + '</h3>' +
        '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
        '<button class="btn contorno" data-nao>Cancelar</button>' +
        '<button class="btn perigo" data-sim>' + esc(textoBotao || 'Confirmar') + '</button></div>',
        { aoFechar: function () { resolve(false); } });
      c.querySelector('[data-sim]').onclick = function () {
        _aoFechar = null; fecharModal(); resolve(true);
      };
      c.querySelector('[data-nao]').onclick = function () { fecharModal(); };
    });
  }

  // ── datas e números ───────────────────────────────────────────
  function dataBr(iso) {
    if (!iso) return '—';
    var p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : iso;
  }
  function hoje() { return new Date().toISOString().slice(0, 10); }

  // Número no padrão brasileiro. `null` vira travessão, não "0" — a
  // diferença entre "não medido" e "mediu zero" precisa aparecer.
  function num(v, casas) {
    if (v == null || v === '') return '—';
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    if (!isFinite(n)) return String(v);
    return n.toFixed(casas == null ? 1 : casas).replace('.', ',');
  }

  function sinal(v, casas) {
    if (v == null) return '—';
    var t = num(Math.abs(v), casas);
    return (v > 0 ? '+' : v < 0 ? '−' : '') + t;
  }

  function bytes(n) {
    if (!n) return '0 MB';
    var mb = n / 1024 / 1024;
    if (mb < 1) return Math.round(n / 1024) + ' KB';
    if (mb < 1024) return mb.toFixed(1).replace('.', ',') + ' MB';
    return (mb / 1024).toFixed(2).replace('.', ',') + ' GB';
  }

  function plural(n, um, muitos) {
    return n + ' ' + (n === 1 ? um : muitos);
  }

  // ── arquivos ──────────────────────────────────────────────────
  function lerArquivo(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('Não foi possível ler o arquivo.')); };
      r.readAsDataURL(file);
    });
  }

  // Reduz a imagem antes de mandar ao modelo de visão. Foto de celular
  // moderna tem 4000 px de largura; acima de ~1600 px o modelo não lê
  // melhor, e o upload fica lento à toa. Mantém proporção.
  function reduzirImagem(dataUrl, maxLado, qualidade) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var escala = Math.min(1, (maxLado || 1600) / Math.max(img.width, img.height));
        if (escala >= 1) return resolve(dataUrl);
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * escala);
        c.height = Math.round(img.height * escala);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', qualidade || 0.88));
      };
      img.onerror = function () { reject(new Error('Imagem inválida.')); };
      img.src = dataUrl;
    });
  }

  function baixar(blobOuUrl, nome) {
    var a = document.createElement('a');
    a.href = typeof blobOuUrl === 'string' ? blobOuUrl : URL.createObjectURL(blobOuUrl);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (typeof blobOuUrl !== 'string') {
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }
  }

  function nomeArquivo(v) {
    return String(v || 'arquivo').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  }

  return {
    esc: esc, toast: toast, erro: erro,
    abrirModal: abrirModal, fecharModal: fecharModal, confirmar: confirmar,
    dataBr: dataBr, hoje: hoje, num: num, sinal: sinal, bytes: bytes, plural: plural,
    lerArquivo: lerArquivo, reduzirImagem: reduzirImagem,
    baixar: baixar, nomeArquivo: nomeArquivo,
  };
}());
