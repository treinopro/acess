'use strict';

// ─────────────────────────────────────────────────────────────────
// Comparação entre avaliações SELECIONADAS (item 2 do pedido).
//
// O TreinoPro compara sempre as duas últimas do tipo,
// automaticamente. Não dá para escolher quais, nem comparar três ou
// mais, nem confrontar "como estava quando começou" com "como está
// hoje" pulando o meio — que é exatamente a comparação que se mostra
// ao aluno.
//
// Aqui a seleção é livre, o resultado sai agrupado por tipo (comparar
// perimetria com adipometria campo a campo não faria sentido) e cada
// métrica traz série, total do período e variação entre pontos
// consecutivos.
// ─────────────────────────────────────────────────────────────────

var Comparacao = (function () {
  var esc = UI.esc;
  var _avaliandoId = null;
  var _disponiveis = [];
  var _selecionadas = {};

  function abrir(avaliandoId, avaliacoes) {
    _avaliandoId = avaliandoId;
    _disponiveis = (avaliacoes || []).slice().reverse();  // recente primeiro
    _selecionadas = {};

    // Pré-seleção útil: as duas mais recentes do tipo mais frequente.
    // Abre já mostrando algo, sem impor a escolha.
    var contagem = {};
    _disponiveis.forEach(function (a) { contagem[a.tipo] = (contagem[a.tipo] || 0) + 1; });
    var maisComum = Object.keys(contagem).sort(function (a, b) {
      return contagem[b] - contagem[a];
    })[0];
    _disponiveis.filter(function (a) { return a.tipo === maisComum; })
      .slice(0, 2).forEach(function (a) { _selecionadas[a.id] = true; });

    desenhar();
  }

  function desenhar() {
    UI.abrirModal(
      '<h3 style="margin:0 0 4px;">Comparar avaliações</h3>' +
      '<p class="nota" style="margin:0 0 12px;">Escolha quais entram na comparação. ' +
      'Pode misturar tipos — o resultado sai agrupado.</p>' +
      '<div id="cmpSelecao" style="max-height:210px;overflow:auto;margin-bottom:12px;"></div>' +
      '<div class="acoes" style="margin-bottom:14px;">' +
      '<button class="btn contorno pequeno" id="cmpTodas">Selecionar todas</button>' +
      '<button class="btn contorno pequeno" id="cmpNenhuma">Limpar</button>' +
      '<button class="btn contorno pequeno" id="cmpExtremos">Primeira e última</button>' +
      '</div>' +
      '<div id="cmpResultado"></div>',
      { largo: true });

    listaSelecao();
    document.getElementById('cmpTodas').onclick = function () {
      _disponiveis.forEach(function (a) { _selecionadas[a.id] = true; });
      listaSelecao(); calcular();
    };
    document.getElementById('cmpNenhuma').onclick = function () {
      _selecionadas = {}; listaSelecao(); calcular();
    };
    document.getElementById('cmpExtremos').onclick = function () {
      _selecionadas = {};
      // Por tipo: a mais antiga e a mais recente. É a comparação
      // "antes e agora", que é a que o aluno quer ver.
      var porTipo = {};
      _disponiveis.forEach(function (a) {
        (porTipo[a.tipo] = porTipo[a.tipo] || []).push(a);
      });
      Object.keys(porTipo).forEach(function (t) {
        var l = porTipo[t];
        if (l.length < 2) return;
        _selecionadas[l[0].id] = true;
        _selecionadas[l[l.length - 1].id] = true;
      });
      listaSelecao(); calcular();
    };

    calcular();
  }

  function listaSelecao() {
    var caixa = document.getElementById('cmpSelecao');
    caixa.innerHTML = '<div class="lista">' + _disponiveis.map(function (a) {
      var d = App.config.tipos[a.tipo] || { icone: '•' };
      return '<label class="linha" style="cursor:pointer;">' +
        '<input type="checkbox" data-id="' + esc(a.id) + '"' +
        (_selecionadas[a.id] ? ' checked' : '') + ' style="width:16px;height:16px;">' +
        '<div class="linha-principal"><b>' + esc(d.icone + ' ' + a.tipo) + '</b>' +
        '<span class="linha-secundaria">' + UI.dataBr(a.data) + ' · ' +
        esc(Avaliandos.resumo(a)) + '</span></div></label>';
    }).join('') + '</div>';

    caixa.querySelectorAll('input[type=checkbox]').forEach(function (el) {
      el.onchange = function () {
        if (el.checked) _selecionadas[el.dataset.id] = true;
        else delete _selecionadas[el.dataset.id];
        calcular();
      };
    });
  }

  var _timer = null;
  function calcular() {
    clearTimeout(_timer);
    _timer = setTimeout(executar, 160);
  }

  async function executar() {
    var ids = Object.keys(_selecionadas);
    var alvo = document.getElementById('cmpResultado');
    if (!alvo) return;
    if (ids.length < 2) {
      alvo.innerHTML = '<div class="vazio">Escolha ao menos duas avaliações.</div>';
      return;
    }
    try {
      var r = await API.get('/comparar?ids=' + ids.join(',') +
        '&avaliando=' + encodeURIComponent(_avaliandoId));
      alvo.innerHTML = r.grupos.map(grupoHtml).join('') ||
        '<div class="vazio">Nada a comparar nestas avaliações.</div>';
      carregarFotos(alvo);
    } catch (e) { UI.erro(e); }
  }

  // ── fotos posturais lado a lado, com as marcações ───────────────
  // Na postural o que o avaliador compara a olho é a foto de março
  // contra a de julho, vista por vista, COM o esqueleto e os ângulos
  // desenhados — igual à tela da avaliação. As fotos e a pose não vêm
  // no /comparar (são mídia e dado pesado), então cada avaliação é
  // buscada aqui e os canvases são desenhados quando chegarem.
  var _geracaoFotos = 0;
  var _painel = [];          // [{canvas, img, vista, medidas, codigos}]
  var _comMarcacoes = true;

  function desenharPainel() {
    _painel.forEach(function (p) {
      var ctx = p.canvas.getContext('2d');
      ctx.drawImage(p.img, 0, 0, p.canvas.width, p.canvas.height);
      if (!_comMarcacoes || !p.medidas || !p.medidas.pose) return;
      var w = p.canvas.width, h = p.canvas.height;
      Overlay.desenhar(ctx, p.medidas.pose, w, h, p.codigos, true, true);
      Overlay.rotulosMedidas(ctx, p.medidas, w, h);
      if (p.vista === 'lateral_dir' || p.vista === 'lateral_esq') {
        var x = p.medidas.prumoX != null ? p.medidas.prumoX
          : Overlay.prumoXPadrao(p.medidas.pose, p.vista);
        Overlay.linhaPrumoLateral(ctx, x, p.medidas.pose, p.vista, w, h);
      }
    });
  }

  async function carregarFotos(raiz) {
    var minha = ++_geracaoFotos;
    _painel = [];
    var caixas = raiz.querySelectorAll('[data-cmp-fotos]');
    for (var c = 0; c < caixas.length; c++) {
      var caixa = caixas[c];
      var ids = caixa.getAttribute('data-cmp-fotos').split(',').filter(Boolean);
      var detalhes = [];
      for (var i = 0; i < ids.length; i++) {
        var item = { av: null, analise: null };
        try { item.av = (await API.get('/avaliacoes/' + ids[i])).avaliacao; } catch (e) { /* sem detalhe */ }
        try {
          item.analise = (await API.get('/avaliacoes/' + ids[i] + '/analise-postural')).analise;
        } catch (e) { /* ainda sem análise: a foto aparece sem marcação */ }
        detalhes.push(item);
      }
      // A seleção mudou enquanto carregava: descarta.
      if (minha !== _geracaoFotos || !document.body.contains(caixa)) return;

      var pendentes = [];
      var h = '<label class="nota" style="display:flex;gap:6px;align-items:center;margin-bottom:8px;cursor:pointer;">' +
        '<input type="checkbox" id="cmpMarcacoes"' + (_comMarcacoes ? ' checked' : '') +
        ' style="width:16px;height:16px;"> Mostrar marcações (esqueleto e ângulos)</label>';

      (App.config.vistasPosturais || []).forEach(function (v) {
        var colunas = detalhes.map(function (d) {
          var foto = d.av && (d.av.midias || []).filter(function (m) {
            return m.categoria === 'foto_postural' && m.chave === v[0];
          })[0] || null;
          var medidas = d.analise && d.analise.medidas && (d.analise.medidas.vistas || [])
            .filter(function (x) { return x.view === v[0]; })[0] || null;
          return { foto: foto, medidas: medidas, analise: d.analise, data: d.av ? d.av.data : '' };
        });
        if (!colunas.some(function (k) { return k.foto; })) return;

        h += '<div style="margin-bottom:14px;"><h4 style="margin:0 0 6px;font-size:13px;">' +
          esc(v[1]) + '</h4><div style="display:flex;gap:10px;flex-wrap:wrap;">' +
          colunas.map(function (k) {
            var corpo;
            if (k.foto && !k.foto.liberado) {
              var n = pendentes.length;
              pendentes.push({ k: k, vista: v[0] });
              corpo = '<canvas data-cmp-cv="' + n + '" style="width:100%;height:auto;border-radius:8px;display:block;background:#0001;"></canvas>';
            } else {
              corpo = '<div class="vazio" style="padding:28px 6px;">' +
                (k.foto && k.foto.liberado ? 'foto liberada pela retenção' : 'sem foto') + '</div>';
            }
            return '<figure style="margin:0;flex:1 1 150px;max-width:280px;">' + corpo +
              '<figcaption class="nota" style="text-align:center;margin-top:4px;">' +
              esc(UI.dataBr(k.data)) +
              (k.foto && !k.medidas ? ' · sem análise' : '') + '</figcaption></figure>';
          }).join('') + '</div></div>';
      });

      caixa.innerHTML = pendentes.length ? h :
        '<div class="vazio">Nenhuma foto postural nestas avaliações.</div>';

      var chk = document.getElementById('cmpMarcacoes');
      if (chk) chk.onchange = function () { _comMarcacoes = chk.checked; desenharPainel(); };

      // Carrega as imagens e desenha. Uma foto ausente no disco não
      // derruba as outras.
      for (var j = 0; j < pendentes.length; j++) {
        var pend = pendentes[j];
        var cv = caixa.querySelector('[data-cmp-cv="' + j + '"]');
        if (!cv) continue;
        try {
          var img = await MP.imagem(API.midia(pend.k.foto.id));
          if (minha !== _geracaoFotos) return;
          cv.width = img.naturalWidth;
          cv.height = img.naturalHeight;
          var codigos = ((pend.k.analise && pend.k.analise.achados) || [])
            .filter(function (f) { return f.view === pend.vista; })
            .map(function (f) { return f.code; });
          _painel.push({ canvas: cv, img: img, vista: pend.vista,
            medidas: pend.k.medidas, codigos: codigos });
        } catch (e) {
          cv.outerHTML = '<div class="vazio" style="padding:28px 6px;">foto não encontrada no disco</div>';
        }
      }
      desenharPainel();
    }
  }

  // Resumo escrito do que mudou, do primeiro ao último ponto de cada
  // medida. Variação menor que 1 (° ou %) é tratada como estável: está
  // dentro do ruído de uma foto 2D, e chamar isso de "melhorou" seria
  // vender erro de posicionamento como evolução.
  function resumoPostural(g) {
    var LIM = (window.AvaliaProPostura && AvaliaProPostura.LIMITES) || {};
    var melhoraram = [], pioraram = [], estaveis = 0;
    g.metricas.forEach(function (m) {
      if (m.delta == null) return;
      if (Math.abs(m.delta) < 1) { estaveis++; return; }
      var lim = LIM[m.path.split('.').pop()];
      var nota = '';
      if (lim != null && m.primeiro > lim && m.ultimo <= lim) nota = ' — voltou para dentro do limite de triagem';
      if (lim != null && m.primeiro <= lim && m.ultimo > lim) nota = ' — passou do limite de triagem';
      var item = { abs: Math.abs(m.delta), html: '<li>' + esc(m.label) + ': ' +
        esc(UI.num(m.primeiro) + m.unit) + ' → <b>' + esc(UI.num(m.ultimo) + m.unit) + '</b> (' +
        esc(UI.sinal(m.delta) + m.unit) + ')' + esc(nota) + '</li>' };
      (m.delta < 0 ? melhoraram : pioraram).push(item);
    });
    var ordenar = function (a, b) { return b.abs - a.abs; };
    melhoraram.sort(ordenar); pioraram.sort(ordenar);

    var h = '<div class="achado" style="margin:0 0 12px;"><b>O que mudou' +
      (g.periodo ? ' · ' + esc(UI.dataBr(g.periodo.de) + ' → ' + UI.dataBr(g.periodo.ate)) : '') + '</b>';
    if (!melhoraram.length && !pioraram.length) {
      h += '<div class="criterio">Nenhuma medida variou 1° (ou 1%) ou mais — ' +
        'postura estável no período' +
        (estaveis ? ' (' + UI.plural(estaveis, 'medida comparada', 'medidas comparadas') + ')' : '') + '.</div>';
    } else {
      if (melhoraram.length) h += '<div class="bom" style="margin-top:6px;">Melhoraram (' + melhoraram.length + ')</div><ul style="margin:2px 0 0 18px;padding:0;">' +
        melhoraram.map(function (i) { return i.html; }).join('') + '</ul>';
      if (pioraram.length) h += '<div class="ruim" style="margin-top:6px;">Pioraram (' + pioraram.length + ')</div><ul style="margin:2px 0 0 18px;padding:0;">' +
        pioraram.map(function (i) { return i.html; }).join('') + '</ul>';
      if (estaveis) h += '<div class="criterio" style="margin-top:6px;">' +
        UI.plural(estaveis, 'medida estável', 'medidas estáveis') + ' (variação menor que 1).</div>';
    }
    return h + '</div>';
  }

  function grupoHtml(g) {
    var def = App.config.tipos[g.tipo] || { icone: '•' };

    if (g.avaliacoes.length < 2) {
      return '<div class="cartao"><div class="cartao-titulo"><h3>' +
        esc(def.icone + ' ' + g.tipo) + '</h3></div>' +
        '<div class="vazio">Só uma avaliação deste tipo foi selecionada — ' +
        'escolha outra para comparar.</div></div>';
    }

    var h = '<div class="cartao"><div class="cartao-titulo"><h3>' +
      esc(def.icone + ' ' + g.tipo) + '</h3>' +
      (g.periodo ? '<span class="nota">' + UI.dataBr(g.periodo.de) + ' a ' +
        UI.dataBr(g.periodo.ate) + ' · ' + UI.plural(g.periodo.dias, 'dia', 'dias') +
        ' · ' + UI.plural(g.avaliacoes.length, 'avaliação', 'avaliações') + '</span>' : '') +
      '</div>';

    // ── postural: fotos, avisos ─────────────────────────────────
    if (g.tipo === 'Postural') {
      var semAnalise = g.avaliacoes.filter(function (a) { return a.semAnalise; });
      var protocolos = {};
      g.avaliacoes.forEach(function (a) {
        if (a.protocoloAnalise) protocolos[a.protocoloAnalise] = true;
      });
      h += resumoPostural(g);
      h += '<div id="cmpFotos" data-cmp-fotos="' +
        esc(g.avaliacoes.map(function (a) { return a.id; }).join(',')) +
        '" style="margin:6px 0 14px;"><div class="vazio">Carregando fotos…</div></div>';
      if (semAnalise.length) {
        h += '<p class="nota" style="margin:0 0 10px;">⚠ Sem análise das fotos em: ' +
          esc(semAnalise.map(function (a) { return UI.dataBr(a.data); }).join(', ')) +
          '. Essas colunas ficam em branco — analise as fotos na avaliação para comparar os ângulos.</p>';
      }
      if (Object.keys(protocolos).length > 1) {
        h += '<p class="nota" style="margin:0 0 10px;">⚠ As avaliações foram medidas com versões ' +
          'diferentes do protocolo (' + esc(Object.keys(protocolos).join(', ')) +
          '). Confira antes de tirar conclusão da diferença.</p>';
      }
      h += '<p class="nota" style="margin:0 0 10px;">Ângulos estimados por foto (triagem, não laudo). ' +
        'Variações pequenas podem ser só diferença de posição ou de câmera.</p>';
    }

    // ── tabela ──────────────────────────────────────────────────
    h += '<div class="tabela-rolagem"><table><thead><tr><th>Medida</th>' +
      g.avaliacoes.map(function (a) {
        return '<th>' + UI.dataBr(a.data) + '</th>';
      }).join('') +
      '<th>Total</th></tr></thead><tbody>';

    var grupoAtual = null;
    g.metricas.forEach(function (m) {
      // Subtítulo quando entra num agrupamento (ex.: "Dobras").
      if (m.grupo && m.grupo !== grupoAtual) {
        grupoAtual = m.grupo;
        h += '<tr><td colspan="' + (g.avaliacoes.length + 2) +
          '" style="padding-top:14px;color:var(--suave);font-size:12px;">' +
          esc(m.grupo) + '</td></tr>';
      }
      var seta = m.delta == null ? '' : m.delta > 0 ? ' ▲' : m.delta < 0 ? ' ▼' : '';
      h += '<tr><td>' + esc(m.label) + '</td>' +
        m.serie.map(function (p) {
          return '<td class="num">' +
            (p.valor == null ? '<span class="neutro">—</span>' : esc(UI.num(p.valor) + m.unit)) +
            '</td>';
        }).join('') +
        '<td class="num ' + esc(m.direcao) + '">' +
        (m.delta == null ? '—' : esc(UI.sinal(m.delta) + m.unit) + seta) + '</td></tr>';
    });
    h += '</tbody></table></div>';

    // ── gráficos ────────────────────────────────────────────────
    var comSerie = g.metricas.filter(function (m) {
      return m.serie.filter(function (p) { return p.valor != null; }).length >= 2;
    });
    if (comSerie.length) {
      h += '<div class="grade-graficos" style="margin-top:14px;">' +
        comSerie.map(function (m) {
          var seta = m.delta > 0 ? '▲' : m.delta < 0 ? '▼' : '=';
          var palavra = m.direcao === 'bom' ? 'melhorou'
            : m.direcao === 'ruim' ? 'piorou' : 'variou';
          return '<div class="gr-caixa"><h4>' + esc(m.label) + '</h4>' +
            '<div class="gr-delta ' + esc(m.direcao) + '">' + seta + ' ' +
            esc(UI.sinal(m.delta) + m.unit) +
            (m.pct != null ? ' (' + UI.sinal(m.pct) + '%)' : '') +
            ' <span class="neutro">' + palavra + '</span></div>' +
            Graficos.linha(m.serie, { titulo: m.label, unidade: m.unit }) + '</div>';
        }).join('') + '</div>';
    }

    // ── assimetrias direito × esquerdo ──────────────────────────
    if (g.assimetrias && g.assimetrias.length) {
      h += '<div style="margin-top:16px;"><h4 style="margin:0 0 4px;font-size:14px;">' +
        'Simetria entre os lados</h4>' +
        '<p class="nota" style="margin:0 0 10px;">Uma diferença estável entre os lados ' +
        'é comum. O que merece atenção é uma diferença que cresce ao longo do tempo.</p>' +
        '<div class="grade-graficos">' +
        g.assimetrias.map(function (as) {
          var t = as.tendencia;
          var texto = t == null ? 'medida única'
            : t > 0.2 ? 'a diferença aumentou ' + UI.num(t) + as.unit
              : t < -0.2 ? 'a diferença diminuiu ' + UI.num(Math.abs(t)) + as.unit
                : 'diferença estável';
          return '<div class="gr-caixa"><h4>' + esc(as.label) + '</h4>' +
            '<div class="gr-delta ' + (t > 0.2 ? 'ruim' : t < -0.2 ? 'bom' : 'neutro') + '">' +
            esc('diferença atual ' + UI.num(Math.abs(as.atual)) + as.unit +
              ' (' + (as.atual > 0 ? 'direito maior' : as.atual < 0 ? 'esquerdo maior' : 'iguais') +
              ') — ' + texto) + '</div>' +
            Graficos.duasLinhas(as.serie, { titulo: as.label, unidade: as.unit }) + '</div>';
        }).join('') + '</div></div>';
    }

    h += '</div>';
    return h;
  }

  return { abrir: abrir };
}());
