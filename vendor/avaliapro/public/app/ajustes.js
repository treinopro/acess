'use strict';

// Ajustes: espaço em disco, retenção de vídeo, estado da leitura por
// foto e do MediaPipe. É a tela que responde "o que este app está
// guardando e onde".

var Ajustes = (function () {
  var esc = UI.esc;

  async function tela() {
    var app = document.getElementById('app');
    app.innerHTML = '<div class="carregando">Carregando…</div>';
    try {
      var uso = await API.get('/uso-disco');
      var pendentes = await API.get('/analises/pendentes');
      var mp = await MP.instalado();
      var stats = null;
      try { stats = await API.get('/extracao/estatisticas'); } catch (e) { /* opcional */ }

      var h = '';
      var nuvem = App.config.armazenamento === 'banco';

      // ── espaço em disco ───────────────────────────────────────
      var rotulos = {
        foto_postural: 'Fotos posturais',
        video_funcional: 'Vídeos dos testes funcionais',
        video_marcado: 'Vídeos marcados',
        miniatura: 'Miniaturas',
        anotacao: 'Fotos de anotações lidas',
      };

      h += '<div class="cartao"><div class="cartao-titulo"><h2>' + (App.config.armazenamento === 'banco' ? 'Espaço no banco de dados' : 'Espaço em disco') + '</h2>' +
        '<span class="nota">' + UI.bytes(uso.total) + ' no total</span></div>';

      var categorias = Object.keys(uso.porCategoria);
      if (!categorias.length) {
        h += '<div class="vazio">Nenhum arquivo guardado ainda.</div>';
      } else {
        h += '<table><thead><tr><th>Tipo</th><th>Arquivos</th><th>Espaço</th></tr></thead><tbody>' +
          categorias.map(function (k) {
            var c = uso.porCategoria[k];
            return '<tr><td>' + esc(rotulos[k] || k) + '</td>' +
              '<td class="num">' + c.arquivos + '</td>' +
              '<td class="num">' + UI.bytes(c.bytes) + '</td></tr>';
          }).join('') + '</tbody></table>';
      }

      if (nuvem) {
        h += '<p class="nota">As fotos ficam no banco de dados, junto com as avaliações — ' +
          'o backup do banco já as inclui.</p>';
      } else {
        h += '<p class="nota">Pasta: <code>' + esc(uso.pasta) + '</code><br>' +
          'Os arquivos ficam soltos no disco, organizados por avaliando e avaliação — ' +
          'copiar essa pasta e o arquivo do banco é o backup completo do app.</p>';
      }

      if (uso.liberados) {
        h += '<p class="nota">' + UI.plural(uso.liberados, 'vídeo original liberado',
          'vídeos originais liberados') + ' pela política de retenção. As medidas, ' +
          'a série temporal e os achados desses testes continuam guardados.</p>';
      }
      h += '</div>';

      // ── retenção (só existe vídeo em disco, não na versão online) ──
      if (!nuvem) h += '<div class="cartao"><div class="cartao-titulo">' +
        '<h3>Retenção de vídeo</h3></div>' +
        '<p class="nota" style="margin-top:-4px;">Vídeo é o que ocupa espaço de ' +
        'verdade: cerca de 25 MB por avaliação funcional completa. Liberar os ' +
        'originais mais antigos apaga só o arquivo de vídeo — a análise, os achados e ' +
        'a série temporal permanecem, que é exatamente o que o TreinoPro guarda hoje. ' +
        'Nada some sem você mandar.</p>' +
        '<div class="campos" style="grid-template-columns:200px auto;align-items:end;">' +
        '<div class="campo"><label for="ajManter">Manter os originais das últimas</label>' +
        '<input id="ajManter" type="number" min="1" max="60" value="8"></div>' +
        '<div class="acoes"><button class="btn contorno" id="ajLiberar">Liberar os mais antigos</button></div>' +
        '</div></div>';

      // ── leitura por foto ──────────────────────────────────────
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Leitura de anotações por foto</h3>' +
        (App.config.extracao.disponivel
          ? '<span class="selo ok">ativa</span>' : '<span class="selo alerta">desligada</span>') +
        '</div>';
      if (App.config.extracao.disponivel) {
        h += '<p class="nota" style="margin-top:-4px;">Modelo: <code>' +
          esc(App.config.extracao.modelo) + '</code>. A foto da anotação é enviada ao ' +
          'Google para leitura; o resto do app funciona sem internet.</p>';
        if (stats && stats.campos && stats.campos.propostos) {
          h += '<table><tbody>' +
            '<tr><td>Campos propostos pela leitura</td><td class="num">' +
            stats.campos.propostos + '</td></tr>' +
            '<tr><td>Mantidos como vieram</td><td class="num">' + stats.campos.mantidos + '</td></tr>' +
            '<tr><td>Corrigidos na conferência</td><td class="num">' + stats.campos.corrigidos + '</td></tr>' +
            '<tr><td>Descartados</td><td class="num">' + stats.campos.descartados + '</td></tr>' +
            (stats.campos.aproveitamento != null
              ? '<tr><td><b>Aproveitamento</b></td><td class="num"><b>' +
                UI.num(stats.campos.aproveitamento) + '%</b></td></tr>' : '') +
            '</tbody></table>' +
            '<p class="nota">Aproveitamento é a fração do que o modelo leu que ' +
            'sobreviveu à sua conferência sem alteração. É a resposta com dado — e não ' +
            'com impressão — para “esse recurso está me ajudando?”.</p>';
        } else {
          h += '<p class="nota">Nenhuma leitura feita ainda.</p>';
        }
      } else {
        h += '<p class="nota" style="white-space:pre-wrap;margin-top:-4px;">' +
          esc(App.config.extracao.motivo) + '</p>';
      }
      h += '</div>';

      // ── MediaPipe ─────────────────────────────────────────────
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Análise postural e funcional</h3>' +
        (mp ? '<span class="selo ok">instalado</span>'
          : App.config.armazenamento === 'banco' ? '<span class="selo ok">pela internet</span>'
            : '<span class="selo alerta">não instalado</span>') + '</div>';
      if (mp) {
        h += '<p class="nota" style="margin-top:-4px;">MediaPipe ' + esc(mp.tasksVision) +
          ' · modelos ' + esc(mp.modelos.foto) + ' (foto) e ' + esc(mp.modelos.video) +
          ' (vídeo) · ' + UI.bytes(mp.bytes) + ' baixados em ' +
          UI.dataBr(mp.baixadoEm) + '.<br>A análise roda neste aparelho, sem internet ' +
          'e sem enviar imagem para lugar nenhum.</p>';
      } else if (App.config.armazenamento === 'banco') {
        h += '<p class="nota" style="margin-top:-4px;">Na versão online o modelo de análise é ' +
          'baixado pela internet na primeira análise de cada sessão. A análise roda neste ' +
          'aparelho; a imagem não é enviada para o serviço do modelo.</p>';
      } else {
        h += '<p class="nota" style="margin-top:-4px;">Os arquivos do MediaPipe ainda ' +
          'não foram baixados. Rode uma vez, com internet:</p>' +
          '<pre style="background:var(--painel2);padding:10px;border-radius:7px;' +
          'font-size:13px;overflow:auto;">npm run baixar-modelos</pre>' +
          '<p class="nota">São cerca de 40 MB. Depois disso a análise postural e a ' +
          'funcional funcionam offline.</p>';
      }
      h += '</div>';

      // ── revisões pendentes ────────────────────────────────────
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Revisões pendentes</h3></div>';
      h += pendentes.total
        ? '<div class="achado"><b>' + UI.plural(pendentes.total,
          'análise ainda não assinada', 'análises ainda não assinadas') + '</b>' +
          '<div class="criterio">' + pendentes.posturais + ' posturais e ' +
          pendentes.funcionais + ' funcionais. Enquanto não são revisadas, são ' +
          'triagens automáticas — e o relatório diz isso.</div></div>'
        : '<p class="nota" style="margin-top:-4px;">Todas as análises foram revisadas.</p>';
      h += '</div>';

      // ── versões ───────────────────────────────────────────────
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Versões de protocolo</h3></div>' +
        '<table><tbody>' +
        '<tr><td>Avaliação postural</td><td class="num">' + esc(App.config.versoes.postural) + '</td></tr>' +
        '<tr><td>Avaliação funcional</td><td class="num">' + esc(App.config.versoes.funcional) + '</td></tr>' +
        '<tr><td>Schema de dados</td><td class="num">' + esc(App.config.versoes.dados) + '</td></tr>' +
        '<tr><td>Modo de cadastro</td><td class="num">' + esc(App.config.modo) + '</td></tr>' +
        '</tbody></table>' +
        '<p class="nota">Cada análise gravada carrega a versão de protocolo usada. Sem ' +
        'isso, mudar um limite operacional faria o histórico inteiro parecer ter sido ' +
        'sempre avaliado pelo critério novo.</p></div>';

      app.innerHTML = h;

      if (document.getElementById('ajLiberar')) document.getElementById('ajLiberar').onclick = async function () {
        var n = Number(document.getElementById('ajManter').value) || 8;
        if (!await UI.confirmar(
          'Liberar os vídeos originais além das ' + n + ' avaliações mais recentes ' +
          'de cada avaliando? As análises são preservadas.', 'Liberar')) return;
        try {
          var r = await API.post('/uso-disco/liberar', { manterUltimos: n });
          UI.toast(r.liberados
            ? UI.plural(r.liberados, 'vídeo liberado', 'vídeos liberados') + ' — ' +
              UI.bytes(r.bytesLiberados) + ' recuperados.'
            : 'Nada a liberar: nenhum vídeo passa desse limite.');
          tela();
        } catch (e) { UI.erro(e); }
      };
    } catch (e) { UI.erro(e); }
  }

  return { tela: tela };
}());
