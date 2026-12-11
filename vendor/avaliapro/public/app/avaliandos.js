'use strict';

// Tela de avaliandos: lista, cadastro e ficha individual com o
// histórico de avaliações.

var Avaliandos = (function () {
  var esc = UI.esc;
  var _lista = [];
  var _atual = null;
  var _somenteLeitura = false; // lido só na 1ª carga da lista, ver telaLista()

  // ── lista ─────────────────────────────────────────────────────
  // Dividida em duas partes de propósito (2026-08-25, bug real: digitar na
  // busca recarregava a tela inteira e derrubava o foco/cursor do campo,
  // obrigando a digitar letra por letra): telaLista() monta a "casca" da
  // tela (título, campo de busca, botão +Novo) só UMA vez, ao entrar na
  // tela; toda busca digitada depois disso só troca o conteúdo de
  // #listaAvaliandosResultados (via buscarEAtualizarLista), sem nunca tocar
  // de novo no <input>, que fica o tempo todo com o mesmo elemento DOM —
  // preservando foco e posição do cursor.
  async function telaLista(busca) {
    var app = document.getElementById('app');
    app.innerHTML = '<div class="carregando">Carregando…</div>';
    try {
      var r = await API.get('/avaliandos' + (busca ? '?busca=' + encodeURIComponent(busca) : ''));
      _lista = r.avaliandos;
      _somenteLeitura = Boolean(r.somenteLeitura);

      var h = '<div class="cartao"><div class="cartao-titulo">' +
        '<h2>Avaliandos</h2><div class="acoes">' +
        '<input id="buscaAvaliando" placeholder="Buscar por nome, e-mail ou telefone" ' +
        'value="' + esc(busca || '') + '" ' +
        'style="background:var(--painel2);border:1px solid var(--borda);color:var(--texto);' +
        'padding:8px 12px;border-radius:8px;font:inherit;font-size:14px;min-width:260px;">' +
        (_somenteLeitura ? '' : '<button class="btn" id="novoAvaliando">+ Novo</button>') +
        '</div></div>';

      if (_somenteLeitura) {
        h += '<p class="nota" style="margin-top:-4px;margin-bottom:12px;">' +
          'Modo integrado ao sistema de gestão da academia: o cadastro de alunos é ' +
          'feito lá e aparece aqui automaticamente.</p>';
      }

      h += '<div id="listaAvaliandosResultados"></div></div>';
      app.innerHTML = h;
      renderizarResultadosLista(_lista, busca);

      var campoBusca = document.getElementById('buscaAvaliando');
      var timer = null;
      campoBusca.oninput = function () {
        clearTimeout(timer);
        timer = setTimeout(function () { buscarEAtualizarLista(campoBusca.value.trim()); }, 320);
      };
      var novo = document.getElementById('novoAvaliando');
      if (novo) novo.onclick = function () { formularioAvaliando(null); };
    } catch (e) { UI.erro(e); }
  }

  // Busca de novo na API e só troca #listaAvaliandosResultados — chamada a
  // cada pausa de digitação no campo de busca (ver oninput acima). Nunca
  // mexe no <input> nem no resto da tela.
  async function buscarEAtualizarLista(busca) {
    try {
      var r = await API.get('/avaliandos' + (busca ? '?busca=' + encodeURIComponent(busca) : ''));
      _lista = r.avaliandos;
      renderizarResultadosLista(_lista, busca);
    } catch (e) { UI.erro(e); }
  }

  function renderizarResultadosLista(lista, busca) {
    var alvo = document.getElementById('listaAvaliandosResultados');
    if (!alvo) return;
    var h;
    if (!lista.length) {
      h = '<div class="vazio">' + (busca
        ? 'Ninguém encontrado com “' + esc(busca) + '”.'
        : 'Nenhum avaliando cadastrado ainda.' +
          (_somenteLeitura ? '' : ' Comece cadastrando o primeiro.')) + '</div>';
    } else {
      h = '<div class="lista">' + lista.map(function (a) {
        return '<div class="linha" data-abrir="' + esc(a.id) + '">' +
          '<div class="linha-principal"><b>' + esc(a.nome) + '</b>' +
          '<span class="linha-secundaria">' +
          [a.sexo === 'M' ? 'Masculino' : a.sexo === 'F' ? 'Feminino' : null,
            a.nascimento ? UI.dataBr(a.nascimento) : null,
            a.telefone || null].filter(Boolean).join(' · ') +
          '</span></div>' +
          (a.status ? '<span class="selo">' + esc(a.status) + '</span>' : '') +
          '<span class="marca">›</span></div>';
      }).join('') + '</div>';
    }
    alvo.innerHTML = h;
    alvo.querySelectorAll('[data-abrir]').forEach(function (el) {
      el.onclick = function () { App.ir('avaliando', el.dataset.abrir); };
    });
  }

  // ── cadastro ──────────────────────────────────────────────────
  function formularioAvaliando(existente) {
    var a = existente || {};
    var c = UI.abrirModal(
      '<h3 style="margin:0 0 14px;">' + (existente ? 'Editar avaliando' : 'Novo avaliando') + '</h3>' +
      '<div class="campos" style="grid-template-columns:1fr 1fr;">' +
      '<div class="campo largo"><label for="avNome">Nome completo</label>' +
      '<input id="avNome" value="' + esc(a.nome || '') + '" autofocus></div>' +
      '<div class="campo"><label for="avNasc">Data de nascimento</label>' +
      '<input id="avNasc" type="date" value="' + esc(a.nascimento || '') + '"></div>' +
      '<div class="campo"><label for="avSexo">Sexo</label><select id="avSexo">' +
      '<option value="">—</option>' +
      '<option value="F"' + (a.sexo === 'F' ? ' selected' : '') + '>Feminino</option>' +
      '<option value="M"' + (a.sexo === 'M' ? ' selected' : '') + '>Masculino</option>' +
      '</select></div>' +
      '<div class="campo"><label for="avTel">Telefone</label>' +
      '<input id="avTel" value="' + esc(a.telefone || '') + '"></div>' +
      '<div class="campo"><label for="avEmail">E-mail</label>' +
      '<input id="avEmail" type="email" value="' + esc(a.email || '') + '"></div>' +
      '<div class="campo largo"><label for="avObj">Objetivo</label>' +
      '<input id="avObj" value="' + esc(a.objetivo || '') + '" ' +
      'placeholder="Ex.: emagrecimento, hipertrofia, retorno pós-lesão"></div>' +
      '<div class="campo largo"><label for="avObs">Observações</label>' +
      '<textarea id="avObs" rows="2">' + esc(a.observacoes || '') + '</textarea></div>' +
      '</div>' +
      // A data de nascimento não é burocracia: é dela que sai a idade
      // usada nas equações de dobras cutâneas. Sem ela, o avaliador
      // digita a idade em toda avaliação — e digitar errado muda o %G.
      '<p class="nota">A data de nascimento alimenta a idade usada no cálculo de ' +
      '% de gordura. O sexo também entra nas equações de dobras cutâneas.</p>' +
      '<div class="acoes" style="justify-content:flex-end;margin-top:16px;">' +
      '<button class="btn contorno" data-fechar-modal>Cancelar</button>' +
      '<button class="btn" id="avSalvar">Salvar</button></div>');

    c.querySelector('#avSalvar').onclick = async function () {
      var dados = {
        nome: document.getElementById('avNome').value.trim(),
        nascimento: document.getElementById('avNasc').value || null,
        sexo: document.getElementById('avSexo').value || null,
        telefone: document.getElementById('avTel').value.trim(),
        email: document.getElementById('avEmail').value.trim(),
        objetivo: document.getElementById('avObj').value.trim(),
        observacoes: document.getElementById('avObs').value.trim(),
      };
      if (!dados.nome) { UI.toast('Informe o nome.', 'erro'); return; }
      try {
        var r = existente
          ? await API.put('/avaliandos/' + existente.id, dados)
          : await API.post('/avaliandos', dados);
        UI.fecharModal();
        if (r.aviso) UI.toast(r.aviso);
        if (existente) telaFicha(existente.id);
        else App.ir('avaliando', r.avaliando.id);
      } catch (e) { UI.erro(e); }
    };
  }

  // ── ficha individual ──────────────────────────────────────────
  async function telaFicha(id) {
    var app = document.getElementById('app');
    app.innerHTML = '<div class="carregando">Carregando…</div>';
    try {
      var r = await API.get('/avaliandos/' + id);
      var av = await API.get('/avaliandos/' + id + '/avaliacoes');
      _atual = r.avaliando;
      _atual.idade = r.idade;

      var lista = av.avaliacoes.slice().reverse();   // mais recente primeiro

      var h = '<div class="cartao"><div class="cartao-titulo">' +
        '<div><h2>' + esc(r.avaliando.nome) + '</h2>' +
        '<span class="nota">' + [
          r.idade != null ? r.idade + ' anos' : null,
          r.avaliando.sexo === 'M' ? 'Masculino' : r.avaliando.sexo === 'F' ? 'Feminino' : null,
          r.avaliando.objetivo || null,
        ].filter(Boolean).join(' · ') + '</span></div>' +
        '<div class="acoes">' +
        '<button class="btn contorno" id="voltarLista">‹ Avaliandos</button>' +
        '<button class="btn contorno" id="editarAvaliando">Editar</button>' +
        '</div></div>';

      // Sexo em branco trava o cálculo de %G. Avisar aqui, uma vez,
      // evita descobrir isso no meio da avaliação com o adipômetro na
      // mão.
      if (!r.avaliando.sexo) {
        h += '<div class="achado"><b>Sexo não informado</b>' +
          '<div class="criterio">As equações de dobras cutâneas têm coeficientes ' +
          'diferentes por sexo. Sem esse dado, a adipometria não calcula o ' +
          'percentual de gordura.</div></div>';
      }
      if (!r.avaliando.nascimento) {
        h += '<div class="achado"><b>Data de nascimento não informada</b>' +
          '<div class="criterio">A idade entra nas equações de %G e precisará ser ' +
          'digitada em cada avaliação.</div></div>';
      }
      h += '</div>';

      // Nova avaliação
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Nova avaliação</h3></div>' +
        '<div class="acoes">' +
        Object.keys(App.config.tipos).filter(function (t) {
          // Funcional é análise de vídeo: sem onde guardar vídeo (versão
          // online), o botão nem aparece.
          return !(t === 'Funcional' && App.config.videoFuncional === false);
        }).map(function (t) {
          var d = App.config.tipos[t];
          return '<button class="btn contorno" data-nova="' + esc(t) + '" title="' +
            esc(d.descricao) + '">' + esc(d.icone + ' ' + t) + '</button>';
        }).join('') + '</div>' +
        '<div class="acoes" style="margin-top:10px;">' +
        '<button class="btn" id="lerFoto"' +
        (App.config.extracao.disponivel ? '' : ' title="' + esc(App.config.extracao.motivo) + '"') +
        '>📷 Preencher a partir da foto de uma anotação</button></div>' +
        '<p class="nota">Fotografe a ficha preenchida à mão: o app lê os valores e ' +
        'monta a avaliação para você conferir.</p></div>';

      // Histórico
      h += '<div class="cartao"><div class="cartao-titulo"><h3>Histórico</h3>' +
        '<div class="acoes">' +
        (lista.length > 1
          ? '<button class="btn contorno" id="compararTudo">Comparar avaliações</button>' : '') +
        (lista.length ? '<button class="btn contorno" id="imprimirCompleto">🖨️ Relatório completo</button>' : '') +
        '</div></div>';

      if (!lista.length) {
        h += '<div class="vazio">Nenhuma avaliação ainda.</div>';
      } else {
        h += '<div class="lista">' + lista.map(function (a) {
          var d = App.config.tipos[a.tipo] || { icone: '•' };
          return '<div class="linha" data-avaliacao="' + esc(a.id) + '">' +
            '<div class="linha-principal"><b>' + esc(d.icone + ' ' + a.tipo) +
            (a.protocolo ? ' <span style="opacity:.6;font-weight:400">(' +
              esc(a.protocolo.replace('dobras', ' dobras')) + ')</span>' : '') + '</b>' +
            '<span class="linha-secundaria">' + UI.dataBr(a.data) + ' · ' +
            esc(resumo(a)) + '</span></div>' +
            (a.origem === 'foto' ? '<span class="selo foto">📷 da foto</span>' : '') +
            (a.origem === 'importado' ? '<span class="selo">importado</span>' : '') +
            (a.fotos ? '<span class="selo">' + a.fotos + '/4 fotos</span>' : '') +
            (a.videos ? '<span class="selo">' + a.videos + ' vídeos</span>' : '') +
            '<span class="marca">›</span></div>';
        }).join('') + '</div>';
      }
      h += '</div>';

      // Gráficos de evolução por tipo com 2+ registros.
      h += '<div id="evolucaoCaixa"></div>';

      app.innerHTML = h;

      document.getElementById('voltarLista').onclick = function () { App.ir('avaliandos'); };
      document.getElementById('editarAvaliando').onclick = function () {
        formularioAvaliando(_atual);
      };
      document.getElementById('lerFoto').onclick = function () {
        Extracao.abrir({
          avaliandoId: id,
          tipo: 'Adipometria',
          aoSalvar: function () { telaFicha(id); },
        });
      };
      var cmp = document.getElementById('compararTudo');
      if (cmp) cmp.onclick = function () { Comparacao.abrir(id, av.avaliacoes); };

      var imprimir = document.getElementById('imprimirCompleto');
      if (imprimir) imprimir.onclick = function () { imprimirRelatorioCompleto(id, r.avaliando, av.avaliacoes); };

      app.querySelectorAll('[data-nova]').forEach(function (el) {
        el.onclick = function () { novaAvaliacao(id, el.dataset.nova); };
      });
      app.querySelectorAll('[data-avaliacao]').forEach(function (el) {
        el.onclick = function () { abrirAvaliacao(el.dataset.avaliacao, id); };
      });

      desenharEvolucao(id, av.avaliacoes);
    } catch (e) { UI.erro(e); }
  }

  // Linha de resumo de uma avaliação, com os valores de destaque.
  function resumo(a) {
    var partes = [];
    var c = a.computed || {};
    var f = a.fields || {};
    if (c.bf) partes.push('%G ' + UI.num(c.bf) + '%');
    if (c.imc) partes.push('IMC ' + UI.num(c.imc));
    if (c.rcq) partes.push('RCQ ' + UI.num(c.rcq, 2));
    if (f.peso) partes.push(UI.num(f.peso) + ' kg');
    if (f.cintura) partes.push('cintura ' + UI.num(f.cintura) + ' cm');
    if (c.recomendacaoMedica) partes.push('⚠ recomenda avaliação médica');
    if (a.tipo === 'Resistência do tronco') {
      if (f.prancha_frontal) partes.push('prancha ' + UI.num(f.prancha_frontal) + ' s');
      if (f.sorensen) partes.push('Sorensen ' + UI.num(f.sorensen) + ' s');
      if (c.razaoLateralDE != null) partes.push('lateral D/E ' + UI.num(c.razaoLateralDE, 2));
      if (c.alertas && c.alertas.length) partes.push('⚠ ' + UI.plural(c.alertas.length, 'alerta', 'alertas'));
    }
    if (!partes.length && a.tipo === 'Postural') partes.push(UI.plural(a.fotos || 0, 'foto', 'fotos'));
    if (!partes.length && a.tipo === 'Funcional') partes.push(UI.plural(a.videos || 0, 'vídeo', 'vídeos'));
    return partes.join(' · ') || 'sem valores';
  }

  // Gráficos de evolução por tipo, na própria ficha.
  async function desenharEvolucao(id, avaliacoes) {
    var porTipo = {};
    avaliacoes.forEach(function (a) { porTipo[a.tipo] = (porTipo[a.tipo] || 0) + 1; });
    var tipos = Object.keys(porTipo).filter(function (t) { return porTipo[t] >= 2; });
    if (!tipos.length) return;

    var caixa = document.getElementById('evolucaoCaixa');
    var h = '';
    for (var i = 0; i < tipos.length; i++) {
      try {
        var g = await API.get('/avaliandos/' + id + '/evolucao?tipo=' + encodeURIComponent(tipos[i]));
        var destaques = (g.metricas || []).filter(function (m) { return m.destaque; });
        if (!destaques.length) continue;
        h += '<div class="cartao"><div class="cartao-titulo"><h3>' +
          esc((App.config.tipos[tipos[i]] || {}).icone + ' Evolução — ' + tipos[i]) + '</h3>' +
          (g.periodo ? '<span class="nota">' + UI.dataBr(g.periodo.de) + ' a ' +
            UI.dataBr(g.periodo.ate) + ' · ' + UI.plural(g.periodo.dias, 'dia', 'dias') +
            '</span>' : '') + '</div>' +
          '<div class="grade-graficos">' +
          destaques.map(function (m) { return cartaoGrafico(m); }).join('') +
          '</div></div>';
      } catch (e) { /* um tipo sem série não impede os outros */ }
    }
    caixa.innerHTML = h;
  }

  // Relatório completo pra imprimir/salvar em PDF (ver Relatorio.completo)
  // — busca a evolução de TODO tipo com 2+ registros (mesmo critério de
  // desenharEvolucao, mas sem o filtro de "destaque": o relatório impresso
  // é pra ser exaustivo, a tela é que só mostra os destaques).
  //
  // 2026-08-25: além da evolução, busca também o detalhe completo de cada
  // avaliação Postural/Funcional (análise + hipóteses/testes) — sem isso o
  // relatório completo só tinha o resumo de uma linha por avaliação
  // (Avaliandos.resumo), porque Postural/Funcional guardam a análise de
  // verdade em endpoints próprios, não em `fields`/`computed` (que é tudo
  // que `avaliacoes` já trazia). Cada busca é isolada num try/catch — uma
  // análise que falhar (ou nem existir ainda) não derruba o relatório
  // inteiro, só cai pro resumo de uma linha pra aquela avaliação (ver
  // Relatorio.completo).
  async function imprimirRelatorioCompleto(id, avaliando, avaliacoes) {
    var porTipo = {};
    avaliacoes.forEach(function (a) { porTipo[a.tipo] = (porTipo[a.tipo] || 0) + 1; });
    var tipos = Object.keys(porTipo).filter(function (t) { return porTipo[t] >= 2; });

    var grupos = [];
    for (var i = 0; i < tipos.length; i++) {
      try {
        var g = await API.get('/avaliandos/' + id + '/evolucao?tipo=' + encodeURIComponent(tipos[i]));
        var mets = g.metricas || [];
        // Postural tem ~20 métricas (5 por vista): no relatório só os destaques.
        if (tipos[i] === 'Postural') mets = mets.filter(function (m) { return m.destaque; });
        grupos.push({ tipo: tipos[i], periodo: g.periodo, metricas: mets });
      } catch (e) { /* um tipo sem série não impede os outros */ }
    }

    var detalhesPorId = {};
    for (var j = 0; j < avaliacoes.length; j++) {
      var av = avaliacoes[j];
      try {
        if (av.tipo === 'Postural') {
          var rp = await API.get('/avaliacoes/' + av.id + '/analise-postural');
          var vistas = (rp.analise.medidas && rp.analise.medidas.vistas) || [];
          var triagemManual = (av.fields && av.fields._triagem) || {};
          detalhesPorId[av.id] = {
            analise: rp.analise,
            hipoteses: AvaliaProPostura.interpretations(vistas, triagemManual),
          };
        } else if (av.tipo === 'Funcional') {
          var rf = await API.get('/avaliacoes/' + av.id + '/analises-funcionais');
          detalhesPorId[av.id] = { analises: rf.analises || [] };
        }
      } catch (e) { /* sem análise ainda (ou falhou) — Relatorio.completo cai pro resumo de uma linha */ }
    }

    Relatorio.completo(avaliando, grupos, avaliacoes, detalhesPorId);
  }

  function cartaoGrafico(m) {
    // A direção do progresso vem acompanhada de seta e palavra, nunca
    // só da cor — quem não distingue verde de vermelho precisa ler a
    // mesma informação.
    var seta = m.delta == null ? '' : m.delta > 0 ? '▲' : m.delta < 0 ? '▼' : '=';
    var palavra = m.direcao === 'bom' ? 'melhorou'
      : m.direcao === 'ruim' ? 'piorou' : 'variou';
    return '<div class="gr-caixa"><h4>' + esc(m.label) + '</h4>' +
      '<div class="gr-delta ' + esc(m.direcao) + '">' + seta + ' ' +
      esc(UI.sinal(m.delta) + m.unit) +
      (m.pct != null ? ' (' + UI.sinal(m.pct) + '%)' : '') +
      ' <span class="neutro">' + palavra +
      (m.dias ? ' em ' + UI.plural(m.dias, 'dia', 'dias') : '') + '</span></div>' +
      Graficos.linha(m.serie, { titulo: m.label, unidade: m.unit }) + '</div>';
  }

  // ── criar / abrir avaliação ───────────────────────────────────
  function novaAvaliacao(avaliandoId, tipo) {
    var def = App.config.tipos[tipo];
    UI.abrirModal(
      '<h3 style="margin:0 0 4px;">' + esc(def.icone + ' Nova avaliação — ' + tipo) + '</h3>' +
      '<p class="nota" style="margin:0 0 14px;">' + esc(def.descricao) + '</p>' +
      '<div class="campos" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">' +
      '<div class="campo"><label for="navData">Data</label>' +
      '<input type="date" id="navData" value="' + UI.hoje() + '"></div></div>' +
      '<div id="navFormulario"></div>' +
      '<div class="acoes" style="justify-content:space-between;margin-top:16px;">' +
      (def.extraivelPorFoto && App.config.extracao.disponivel
        ? '<button class="btn contorno" id="navFoto">📷 Ler de uma foto</button>' : '<span></span>') +
      '<div class="acoes"><button class="btn contorno" data-fechar-modal>Cancelar</button>' +
      '<button class="btn" id="navSalvar">Salvar</button></div></div>',
      { largo: true });

    var valores = {};
    if (_atual) {
      if (_atual.sexo) valores.sexo = _atual.sexo;
      if (_atual.idade != null) valores.idade = String(_atual.idade);
    }
    Formulario.montar(document.getElementById('navFormulario'), {
      tipo: tipo, valores: valores, sexo: _atual && _atual.sexo,
    });

    var botaoFoto = document.getElementById('navFoto');
    if (botaoFoto) {
      botaoFoto.onclick = function () {
        Extracao.abrir({
          avaliandoId: avaliandoId, tipo: tipo, protocolo: Formulario.protocolo(),
          aoSalvar: function () { telaFicha(avaliandoId); },
        });
      };
    }

    document.getElementById('navSalvar').onclick = async function () {
      var botao = this;
      botao.disabled = true;
      try {
        var r = await API.post('/avaliandos/' + avaliandoId + '/avaliacoes', {
          tipo: tipo,
          protocolo: Formulario.protocolo(),
          data: document.getElementById('navData').value,
          fields: Formulario.coletar(),
        });
        UI.fecharModal();
        UI.toast('Avaliação salva.');
        // Postural e funcional continuam na tela de captura: salvar o
        // registro é só o primeiro passo desses dois.
        if (tipo === 'Postural') Postural.abrir(r.avaliacao.id, avaliandoId);
        else if (tipo === 'Funcional') Funcional.abrir(r.avaliacao.id, avaliandoId);
        else telaFicha(avaliandoId);
      } catch (e) { botao.disabled = false; UI.erro(e); }
    };
  }

  async function abrirAvaliacao(avaliacaoId, avaliandoId) {
    try {
      var r = await API.get('/avaliacoes/' + avaliacaoId);
      var a = r.avaliacao;
      if (a.tipo === 'Postural') return Postural.abrir(avaliacaoId, avaliandoId);
      if (a.tipo === 'Funcional') return Funcional.abrir(avaliacaoId, avaliandoId);
      editarAvaliacao(a, avaliandoId);
    } catch (e) { UI.erro(e); }
  }

  function editarAvaliacao(a, avaliandoId) {
    var def = App.config.tipos[a.tipo];
    var anotacoes = (a.midias || []).filter(function (m) { return m.categoria === 'anotacao'; });

    UI.abrirModal(
      '<h3 style="margin:0 0 4px;">' + esc(def.icone + ' ' + a.tipo) + ' — ' +
      UI.dataBr(a.data) + '</h3>' +
      '<p class="nota" style="margin:0 0 12px;">' +
      (a.origem === 'foto' ? '📷 Preenchida a partir de foto de anotação e conferida.'
        : a.origem === 'importado' ? 'Importada do TreinoPro.' : 'Preenchida manualmente.') +
      '</p>' +
      '<div class="campos" style="grid-template-columns:1fr 1fr;margin-bottom:12px;">' +
      '<div class="campo"><label for="edData">Data</label>' +
      '<input type="date" id="edData" value="' + esc(a.data) + '"></div></div>' +
      '<div id="edFormulario"></div>' +
      resultadoHtml(a) +
      (anotacoes.length
        ? '<details style="margin-top:12px;"><summary class="nota" style="cursor:pointer;">' +
          'Ver a anotação original</summary><div class="grade-midia" style="margin-top:8px;">' +
          anotacoes.map(function (m) {
            return '<div class="midia-caixa"><img src="' + API.midia(m.id) + '"></div>';
          }).join('') + '</div></details>' : '') +
      '<div class="acoes" style="justify-content:space-between;margin-top:16px;">' +
      '<button class="btn perigo" id="edApagar">Excluir</button>' +
      '<div class="acoes"><button class="btn contorno" data-fechar-modal>Fechar</button>' +
      '<button class="btn" id="edSalvar">Salvar alterações</button></div></div>',
      { largo: true });

    Formulario.montar(document.getElementById('edFormulario'), {
      tipo: a.tipo, protocolo: a.protocolo, valores: a.fields,
    });

    document.getElementById('edSalvar').onclick = async function () {
      this.disabled = true;
      try {
        await API.put('/avaliacoes/' + a.id, {
          data: document.getElementById('edData').value,
          protocolo: Formulario.protocolo(),
          fields: Formulario.coletar(),
        });
        UI.fecharModal();
        UI.toast('Avaliação atualizada.');
        telaFicha(avaliandoId);
      } catch (e) { this.disabled = false; UI.erro(e); }
    };

    document.getElementById('edApagar').onclick = async function () {
      if (!await UI.confirmar(
        'Excluir esta avaliação e as fotos e vídeos ligados a ela?', 'Excluir')) return;
      try {
        await API.del('/avaliacoes/' + a.id);
        UI.fecharModal();
        UI.toast('Avaliação excluída.');
        telaFicha(avaliandoId);
      } catch (e) { UI.erro(e); }
    };
  }

  // Bloco de valores calculados, abaixo do formulário.
  function resultadoHtml(a) {
    var c = a.computed || {};
    var linhas = [];
    if (c.somaDobras) linhas.push(['Soma das dobras', UI.num(c.somaDobras) + ' mm']);
    if (c.densidade) linhas.push(['Densidade corporal', UI.num(c.densidade, 5)]);
    if (c.bf) linhas.push(['% de gordura', UI.num(c.bf) + '%' + (c.bfLabel ? ' — ' + c.bfLabel : '')]);
    if (c.massaGorda) linhas.push(['Massa gorda', UI.num(c.massaGorda) + ' kg']);
    if (c.massaMagra) linhas.push(['Massa magra', UI.num(c.massaMagra) + ' kg']);
    if (c.imc) linhas.push(['IMC', UI.num(c.imc) + (c.imcLabel ? ' — ' + c.imcLabel : '')]);
    if (c.rcq) linhas.push(['Relação cintura-quadril', UI.num(c.rcq, 2) + (c.rcqLabel ? ' — ' + c.rcqLabel : '')]);

    var h = '';
    if (linhas.length) {
      h += '<div class="cartao" style="background:var(--painel2);margin-top:12px;">' +
        '<div class="cartao-titulo"><h3>Resultado</h3></div><table><tbody>' +
        linhas.map(function (l) {
          return '<tr><td>' + esc(l[0]) + '</td><td class="num">' + esc(l[1]) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (c.dobrasDispersas && c.dobrasDispersas.length) {
      h += '<div class="achado"><b>Dobras com variação acima de 5% entre as duas medidas</b>' +
        '<div class="criterio">' + esc(c.dobrasDispersas.join(', ')) +
        ' — vale remedir estes pontos.</div></div>';
    }
    if (c.recomendacaoMedica) {
      h += '<div class="achado"><b>Recomenda-se avaliação médica antes de liberar treino sem restrição</b>' +
        '<div class="criterio">' +
        (c.respostasSim && c.respostasSim.length
          ? 'Respostas “sim” no Par-Q: ' + esc(c.respostasSim.join(', ')) + '.'
          : 'Há relato nos campos de saúde da anamnese.') + '</div></div>';
    }
    return h;
  }

  return {
    telaLista: telaLista, telaFicha: telaFicha,
    formularioAvaliando: formularioAvaliando, resumo: resumo,
  };
}());
