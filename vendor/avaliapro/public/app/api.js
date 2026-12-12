'use strict';

// Cliente HTTP. Fino de propósito: um lugar só para tratar erro do
// servidor, para que nenhuma tela precise repetir `if (!r.ok)`.

var API = (function () {
  // Caminho relativo, não absoluto: quando o AvaliaPro estiver montado
  // dentro do academia-gestao ele responde em /avaliacoes/api/..., e
  // uma barra inicial fixa quebraria tudo nesse dia.
  var BASE = (function () {
    var p = location.pathname.replace(/\/[^/]*$/, '/');
    return p.endsWith('/') ? p : p + '/';
  })();

  // Quando montado dentro do academia-gestao, as duas telas são a MESMA
  // origem (mesmo host:porta) — então o token que o login de lá salvou em
  // localStorage.getItem('token') já está acessível aqui, sem precisar de
  // login próprio no AvaliaPro. Em modo avulso essa chave nunca existe, e
  // as chamadas seguem sem header nenhum, como sempre.
  function token() {
    try { return localStorage.getItem('token') || null; } catch (e) { return null; }
  }

  async function pedir(metodo, caminho, corpo) {
    // no-store: o navegador nunca devolve uma cópia velha da lista/avaliação.
    var opcoes = { method: metodo, headers: {}, cache: 'no-store' };
    var t = token();
    if (t) opcoes.headers['Authorization'] = 'Bearer ' + t;
    if (corpo !== undefined) {
      opcoes.headers['Content-Type'] = 'application/json';
      opcoes.body = JSON.stringify(corpo);
    }
    var resp = await fetch(BASE + 'api' + caminho, opcoes);

    var texto = await resp.text();
    var dados = null;
    try { dados = texto ? JSON.parse(texto) : null; } catch (e) { /* resposta não-JSON */ }

    if (!resp.ok) {
      var e = new Error(
        (dados && dados.erro) ||
        'O servidor respondeu ' + resp.status + '. ' +
        (resp.status >= 500 ? 'Veja o console do servidor para o detalhe.' : ''));
      e.status = resp.status;
      e.codigo = dados && dados.codigo;
      throw e;
    }
    return dados;
  }

  return {
    base: BASE,
    get: function (c) { return pedir('GET', c); },
    post: function (c, b) { return pedir('POST', c, b === undefined ? {} : b); },
    put: function (c, b) { return pedir('PUT', c, b); },
    del: function (c) { return pedir('DELETE', c); },
    // URL de um arquivo de mídia, para <img src> e <video src>. Esses dois
    // NUNCA mandam o header Authorization — por isso o token vai também na
    // query string aqui (o servidor, quando integrado, aceita as duas
    // formas só nesta rota; ver server.js do academia-gestao). Em modo
    // avulso token() é null e a URL fica igual a antes.
    midia: function (id) {
      var t = token();
      return BASE + 'api/midias/' + id + (t ? '?t=' + encodeURIComponent(t) : '');
    },
  };
}());
