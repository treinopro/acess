'use strict';

// Ponto de entrada: carrega a configuração e faz o roteamento por
// hash. Sem framework — a navegação do app tem quatro telas.

var App = (function () {
  var config = null;

  function ir(tela, param) {
    location.hash = '#/' + tela + (param ? '/' + param : '');
  }

  function rotear() {
    var partes = location.hash.replace(/^#\/?/, '').split('/');
    var tela = partes[0] || 'avaliandos';
    var param = partes[1];

    document.querySelectorAll('.btn-nav').forEach(function (b) {
      b.classList.toggle('ativo',
        b.dataset.tela === tela ||
        (tela === 'avaliando' && b.dataset.tela === 'avaliandos'));
    });

    if (tela === 'ajustes') return Ajustes.tela();
    if (tela === 'avaliando' && param) return Avaliandos.telaFicha(param);
    return Avaliandos.telaLista();
  }

  // Aviso global de análises não assinadas. Fica de pé enquanto
  // houver triagem automática sem revisão — a mesma regra do
  // TreinoPro, mantida porque é o que separa "o computador achou" de
  // "eu conferi".
  async function atualizarAvisoRevisao() {
    var el = document.getElementById('avisoRevisao');
    try {
      var p = await API.get('/analises/pendentes');
      if (!p.total) { el.hidden = true; return; }
      el.hidden = false;
      el.innerHTML = '⚠ <b>' + p.total + '</b> ' +
        (p.total === 1 ? 'análise ainda não foi revisada' : 'análises ainda não foram revisadas') +
        ' por profissional. Enquanto isso, são triagens automáticas — não entregue o ' +
        'relatório ao avaliado antes de assinar.' +
        // Cada item leva direto pra ficha do avaliando — sem isso o aviso
        // era só um contador sem jeito de abrir o que estava pendente.
        '<ul class="aviso-revisao-lista">' + (p.itens || []).map(function (i) {
          var rotulo = i.tipo === 'Funcional' && i.teste_label ?
            i.tipo + ' — ' + i.teste_label : i.tipo;
          return '<li><a href="#/avaliando/' + encodeURIComponent(i.avaliando_id) + '">' +
            UI.esc(i.avaliando_nome) + ' — ' + UI.esc(rotulo) +
            ' (' + UI.dataBr(i.data) + ')</a></li>';
        }).join('') + '</ul>';
    } catch (e) { el.hidden = true; }
  }

  async function iniciar() {
    try {
      config = await API.get('/config');
      App.config = config;

      var sub = document.getElementById('topoSub');
      sub.textContent = 'avaliação física · ' +
        (config.modo === 'academia' ? 'integrado à gestão da academia' : 'modo avulso') +
        (config.extracao.disponivel ? ' · leitura por foto ativa' : '');

      document.querySelectorAll('.btn-nav').forEach(function (b) {
        b.onclick = function () { ir(b.dataset.tela); };
      });

      window.addEventListener('hashchange', rotear);
      rotear();
      atualizarAvisoRevisao();
    } catch (e) {
      document.getElementById('app').innerHTML =
        '<div class="cartao"><div class="vazio">Não foi possível falar com o servidor.<br>' +
        UI.esc(e.message) + '</div></div>';
    }
  }

  return {
    config: null, ir: ir, iniciar: iniciar,
    atualizarAvisoRevisao: atualizarAvisoRevisao,
  };
}());

document.addEventListener('DOMContentLoaded', App.iniciar);
