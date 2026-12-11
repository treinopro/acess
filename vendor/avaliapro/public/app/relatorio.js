'use strict';

// ─────────────────────────────────────────────────────────────────
// Relatório para entregar ao avaliado.
//
// Gerado como página de impressão do próprio navegador (Ctrl+P →
// "Salvar como PDF"), e não com uma biblioteca de PDF embutida. Duas
// razões: não acrescenta dependência a um app que precisa rodar
// offline, e o resultado é selecionável, pesquisável e reflowável —
// coisas que um PDF montado por coordenadas não é.
//
// O relatório repete integralmente os limites, as confianças e os
// critérios de encaminhamento. Um relatório que só mostra as
// conclusões e esconde a incerteza vira laudo, e este método não
// sustenta laudo.
// ─────────────────────────────────────────────────────────────────

var Relatorio = (function () {
  var esc = UI.esc;

  var ESTILO =
    'body{font:13px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;' +
    'color:#17202b;max-width:760px;margin:0 auto;padding:28px;}' +
    'h1{font-size:20px;margin:0 0 2px;}h2{font-size:15px;margin:22px 0 8px;' +
    'border-bottom:1px solid #d7dde7;padding-bottom:4px;}' +
    'h3{font-size:13.5px;margin:14px 0 4px;}' +
    '.sub{color:#5d6b7d;font-size:12px;margin:0 0 16px;}' +
    'table{border-collapse:collapse;width:100%;font-size:12.5px;margin:6px 0;}' +
    'th,td{padding:5px 8px;border-bottom:1px solid #e6eaf0;text-align:right;}' +
    'th:first-child,td:first-child{text-align:left;}' +
    'thead th{color:#5d6b7d;font-weight:600;font-size:11.5px;}' +
    '.achado{border-left:3px solid #e0a53a;padding:6px 10px;margin:6px 0;' +
    'background:#fbf7ee;}' +
    '.achado.qual{border-left-color:#9aa5b4;background:#f5f6f8;}' +
    '.criterio{color:#5d6b7d;font-size:12px;}' +
    '.hip{border:1px solid #d7dde7;border-radius:7px;padding:10px;margin:8px 0;}' +
    '.hip .conf{color:#a5701a;font-size:12px;}' +
    '.hip ul{margin:5px 0;padding-left:18px;}' +
    '.enc{border-top:1px solid #e6eaf0;padding-top:5px;margin-top:6px;' +
    'color:#5d6b7d;font-size:12px;}' +
    '.aviso{border:1px solid #e0a53a;background:#fbf7ee;padding:10px 12px;' +
    'border-radius:7px;margin:12px 0;}' +
    '.rodape{margin-top:26px;border-top:1px solid #d7dde7;padding-top:10px;' +
    'color:#5d6b7d;font-size:11.5px;}' +
    'a{color:#2a5fa5;}' +
    'img{max-width:100%;border-radius:6px;}' +
    '.fotos{display:grid;grid-template-columns:1fr 1fr;gap:10px;}' +
    // Gráficos de evolução (relatório completo — ver função `completo`
    // abaixo): mesmas classes do app (grade-graficos/gr-caixa/gr-delta),
    // mas com cores fixas em vez de var(--...), já que esta janela não
    // carrega style.css.
    '.grade-graficos{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));' +
    'gap:14px;margin:10px 0 20px;}' +
    '.gr-caixa{background:#f7f8fa;border:1px solid #e6eaf0;border-radius:9px;padding:12px;' +
    'page-break-inside:avoid;}' +
    '.gr-caixa h4{margin:0 0 2px;font-size:13px;}' +
    '.gr-delta{font-size:12px;margin-bottom:6px;}' +
    '.gr-caixa svg{width:100%;height:auto;display:block;overflow:visible;}' +
    '.bom{color:#2f9e44;}.ruim{color:#d1433c;}.neutro{color:#5d6b7d;}' +
    '@media print{body{padding:0;}h2{page-break-after:avoid;}' +
    '.hip,.achado{page-break-inside:avoid;}}';

  function abrirJanela(titulo, corpo) {
    var w = window.open('', '_blank');
    if (!w) {
      UI.toast('O navegador bloqueou a janela do relatório. Autorize pop-ups deste site.', 'erro');
      return;
    }
    w.document.write(
      '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
      '<title>' + esc(titulo) + '</title><style>' + ESTILO + '</style></head><body>' +
      corpo +
      '<div class="rodape">Gerado pelo AvaliaPro em ' +
      new Date().toLocaleString('pt-BR') + '. Para salvar em PDF, use ' +
      'Ctrl+P (ou Cmd+P) e escolha “Salvar como PDF”.</div>' +
      '</body></html>');
    w.document.close();
  }

  // ── postural ──────────────────────────────────────────────────
  // corpoDetalhePostural (2026-08-25): extraído de postural() pra ser
  // reaproveitado também pelo relatório completo (ver completo() mais
  // abaixo) — o relatório completo antes só listava uma linha-resumo por
  // avaliação, jogando fora todo esse detalhe que já existia pronto aqui
  // (medidas por vista, achados, hipóteses, status de revisão). Não inclui
  // o <h1>/.sub (título) de propósito: quem chama decide o título — postural()
  // usa um <h1> próprio; completo() usa um <h2> por avaliação no meio do
  // histórico.
  function corpoDetalhePostural(analise, hipoteses) {
    var vistas = (analise.medidas && analise.medidas.vistas) || [];
    var achados = analise.achados || [];
    var deMovimento = achados.filter(function (f) { return f.code !== 'capture_stability'; });
    var deCaptura = achados.filter(function (f) { return f.code === 'capture_stability'; });

    var h = '';

    // O aviso vem antes de qualquer número, e o texto muda conforme a
    // análise foi ou não assinada. Um relatório não revisado que
    // parece revisado é o pior desfecho possível deste recurso.
    h += analise.revisado
      ? '<div class="aviso"><b>Revisado por ' + esc(analise.revisado_por) + '</b> em ' +
        UI.dataBr(analise.revisado_em) +
        (analise.revisao_notas ? '.<br>' + esc(analise.revisao_notas) : '.') +
        '<br><br>Esta é uma triagem postural a partir de fotografias 2D. Ela orienta ' +
        'conduta e encaminhamento; não substitui exame clínico nem imagem radiográfica, ' +
        'e não estabelece diagnóstico.</div>'
      : '<div class="aviso"><b>Triagem automática ainda não revisada por profissional.</b> ' +
        'Os valores abaixo foram calculados por um modelo de detecção de pose a partir ' +
        'de fotos 2D e não foram conferidos. Não entregue este documento ao avaliado ' +
        'antes da revisão.</div>';

    h += '<h2>Medidas por vista</h2>';
    vistas.forEach(function (v) {
      var pares = v.view === 'frontal' || v.view === 'posterior'
        ? [['shoulderTilt', 'Desnível dos ombros', '°'],
          ['hipTilt', 'Desnível da pelve', '°'],
          ['kneeLevel', 'Desnível entre os joelhos', '°'],
          ['trunkShiftPct', 'Deslocamento lateral do tronco', '%'],
          ['kneeMedialPct', 'Medialização do joelho', '%']]
        : [['forwardHeadPct', 'Deslocamento cabeça–ombro', '%'],
          ['cervicothoracicFlexion', 'Flexão cervicotorácica aparente', '°'],
          ['trunkLean', 'Inclinação do tronco', '°'],
          ['kneeFlexion', 'Flexão aparente do joelho', '°'],
          ['hipProjectionPct', 'Projeção lombo-pélvica', '%']];

      h += '<h3>' + esc(AvaliaProPostura.viewLabel(v.view)) +
        (v.semAutomatico
          ? ' <span style="font-weight:400;color:#5d6b7d;font-size:12px;">(pontos marcados à mão, sem detecção automática)</span>'
          : v.manual
          ? ' <span style="font-weight:400;color:#5d6b7d;font-size:12px;">(pontos ajustados à mão)</span>'
          : v.sampleCount
          ? ' <span style="font-weight:400;color:#5d6b7d;font-size:12px;">(' +
            v.sampleCount + ' quadros — valores com margem de erro)</span>'
          : ' <span style="font-weight:400;color:#5d6b7d;font-size:12px;">(quadro único — sem margem de erro)</span>') +
        '</h3><table><tbody>';
      pares.filter(function (p) { return v[p[0]] != null; }).forEach(function (p) {
        var sd = v[p[0] + 'Stdev'];
        h += '<tr><td>' + esc(p[1]) + '</td><td>' + UI.num(v[p[0]]) + p[2] +
          (sd ? ' ± ' + UI.num(sd) + p[2] : '') + '</td></tr>';
      });
      h += '</tbody></table>';
    });

    if (deMovimento.length) {
      h += '<h2>Achados</h2>' + deMovimento.map(function (f) {
        return '<div class="achado"><b>' + esc(f.label) + ' — ' + esc(f.value) + '</b>' +
          '<div class="criterio">' + esc(AvaliaProPostura.viewLabel(f.view)) + ' · ' +
          esc(f.reference) + '</div><div class="criterio">' + esc(f.suggestion) + '</div></div>';
      }).join('');
    } else {
      h += '<h2>Achados</h2><p>Nenhuma medida ultrapassou os limites operacionais ' +
        'do protocolo.</p>';
    }

    if (deCaptura.length) {
      h += '<h2>Qualidade da captura</h2>' + deCaptura.map(function (f) {
        return '<div class="achado qual"><b>' + esc(f.label) + ' — ' + esc(f.value) + '</b>' +
          '<div class="criterio">' + esc(f.suggestion) + '</div></div>';
      }).join('');
    }

    if (hipoteses && hipoteses.length) {
      h += '<h2>Possíveis padrões a investigar</h2>' +
        '<p class="criterio">Cada item abaixo é uma HIPÓTESE de triagem, com a ' +
        'confiança declarada. Nenhuma estabelece diagnóstico.</p>' +
        hipoteses.map(function (t) {
          return '<div class="hip"><b>' + esc(t.title) + '</b>' +
            '<div class="conf">Confiança: ' + esc(t.confidence) + '</div>' +
            '<p>' + esc(t.rationale) + '</p>' +
            '<ul>' + t.actions.map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') +
            '</ul><div class="enc"><b>Encaminhar:</b> ' + esc(t.refer) + '</div>' +
            '<div class="enc">' + t.evidence.map(function (e) {
              return '<div><a href="' + esc(e.url) + '">' + esc(e.label) + '</a></div>';
            }).join('') + '</div></div>';
        }).join('');
    }

    h += '<h2>Limitações do método</h2><p class="criterio">' +
      'As medidas derivam de pontos anatômicos estimados por um modelo de visão ' +
      'computacional sobre fotografias em duas dimensões. O modelo não identifica ' +
      'vértebras torácicas nem espinhas ilíacas, portanto não mede curva torácica, ' +
      'inclinação pélvica real nem ângulo de Cobb. Roupa, calçado, posição dos pés, ' +
      'altura e nível da câmera influenciam os valores. Comparações entre datas só ' +
      'são válidas quando o enquadramento é reproduzido.</p>' +
      (window.AvaliaProProtocoloFotos
        ? '<p class="criterio">' + esc(AvaliaProProtocoloFotos.resumo()) + '</p>' : '');

    return h;
  }

  function postural(avaliacao, analise, hipoteses) {
    var h = '<h1>Avaliação postural</h1>' +
      '<p class="sub">' + UI.dataBr(avaliacao.data) + ' · protocolo ' +
      esc(analise.protocolo) + ' · modelo ' + esc(analise.modelo.nome) + '</p>' +
      corpoDetalhePostural(analise, hipoteses);
    abrirJanela('Avaliação postural — ' + UI.dataBr(avaliacao.data), h);
  }

  // ── antropometria / adipometria / perimetria ─────────────────
  // corpoDetalheAvaliacao (2026-08-25): mesma extração de corpoDetalhePostural
  // acima, pro relatório completo poder reaproveitar tabela de campos +
  // resultados calculados + achados + evolução de QUALQUER tipo (Adipometria,
  // Perimetria, Par-Q, Anamnese...) em vez da linha-resumo de uma frase só.
  function corpoDetalheAvaliacao(a, comparacao) {
    // Chaves com "_" são blocos internos (ex.: _triagem), não medidas.
    var campos = Object.keys(a.fields || {}).filter(function (k) { return k.charAt(0) !== '_'; });
    // Rótulo e unidade do campo quando o tipo os declara; senão, o id.
    var defs = {};
    var tdef = App.config && App.config.tipos && App.config.tipos[a.tipo];
    ((tdef && tdef.campos) || []).forEach(function (c) { defs[c.id] = c; });
    var h = '';
    if (campos.length) {
      h += '<h2>Medidas</h2><table><tbody>' + campos.map(function (k) {
        var d = defs[k], v = a.fields[k];
        if (d && d.opcoes) d.opcoes.forEach(function (o) { if (String(o[0]) === String(v)) v = o[1]; });
        return '<tr><td>' + esc(d ? d.label : k) + '</td><td>' + esc(v) +
          (d && d.unit && !d.opcoes ? ' ' + esc(d.unit) : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    }

    var c = a.computed || {};
    var calc = [];
    if (c.somaDobras) calc.push(['Soma das dobras', UI.num(c.somaDobras) + ' mm']);
    if (c.densidade) calc.push(['Densidade corporal', UI.num(c.densidade, 5) + ' g/cm³']);
    if (c.bf) calc.push(['% de gordura (Siri)', UI.num(c.bf) + '%' + (c.bfLabel ? ' — ' + c.bfLabel : '')]);
    if (c.massaGorda) calc.push(['Massa gorda', UI.num(c.massaGorda) + ' kg']);
    if (c.massaMagra) calc.push(['Massa magra', UI.num(c.massaMagra) + ' kg']);
    if (c.somaTempos) calc.push(['Soma dos tempos', UI.num(c.somaTempos) + ' s']);
    if (c.razaoLateralDE != null) calc.push(['Razão prancha lateral D/E (ref. 0,95–1,05)', UI.num(c.razaoLateralDE, 2)]);
    if (c.razaoFlexExt != null) calc.push(['Razão flexores/extensores (ref. < 1,0)', UI.num(c.razaoFlexExt, 2)]);
    if (c.razaoLateralDExt != null) calc.push(['Razão lateral D/extensores (ref. < 0,75)', UI.num(c.razaoLateralDExt, 2)]);
    if (c.razaoLateralEExt != null) calc.push(['Razão lateral E/extensores (ref. < 0,75)', UI.num(c.razaoLateralEExt, 2)]);
    if (c.imc) calc.push(['IMC', UI.num(c.imc) + (c.imcLabel ? ' — ' + c.imcLabel : '')]);
    if (c.rcq) calc.push(['Relação cintura-quadril', UI.num(c.rcq, 2) + (c.rcqLabel ? ' — ' + c.rcqLabel : '')]);

    if (calc.length) {
      h += '<h2>Resultados calculados</h2><table><tbody>' + calc.map(function (l) {
        return '<tr><td>' + esc(l[0]) + '</td><td>' + esc(l[1]) + '</td></tr>';
      }).join('') + '</tbody></table>';
    }

    if (c.dobrasDispersas && c.dobrasDispersas.length) {
      h += '<div class="achado"><b>Dobras com variação acima de 5% entre as duas medidas</b>' +
        '<div class="criterio">' + esc(c.dobrasDispersas.join(', ')) + '</div></div>';
    }
    if (c.recomendacaoMedica) {
      h += '<div class="achado"><b>Recomenda-se avaliação médica antes de liberar ' +
        'treino sem restrição</b></div>';
    }
    if (c.alertas && c.alertas.length) {
      h += '<div class="achado"><b>Pontos de atenção na resistência do tronco</b>' +
        c.alertas.map(function (t) { return '<div class="criterio">' + esc(t) + '</div>'; }).join('') + '</div>';
    }
    if (a.tipo === 'Resistência do tronco' && window.AvaliaProResistencia) {
      h += '<p class="criterio">Protocolo ' + esc(AvaliaProResistencia.PROTOCOLO) +
        '. Referências de triagem: ' + esc(AvaliaProResistencia.REFERENCIA) +
        ' Os tempos dependem de idade, sexo e treino; as razões entre eles são o principal indicador.</p>';
    }

    if (comparacao && comparacao.metricas && comparacao.metricas.length) {
      h += '<h2>Evolução</h2><table><thead><tr><th>Medida</th>' +
        comparacao.avaliacoes.map(function (x) {
          return '<th>' + UI.dataBr(x.data) + '</th>';
        }).join('') + '<th>Total</th></tr></thead><tbody>' +
        comparacao.metricas.map(function (m) {
          return '<tr><td>' + esc(m.label) + '</td>' +
            m.serie.map(function (p) {
              return '<td>' + (p.valor == null ? '—' : UI.num(p.valor) + m.unit) + '</td>';
            }).join('') +
            '<td>' + (m.delta == null ? '—' : UI.sinal(m.delta) + m.unit) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }

    if (a.tipo === 'Adipometria') {
      h += '<h2>Sobre o método</h2><p class="criterio">' +
        'Percentual de gordura estimado pelas equações de Jackson &amp; Pollock para ' +
        'densidade corporal, convertida pela equação de Siri (1961). É uma ESTIMATIVA ' +
        'de base populacional, com erro-padrão da ordem de 3 a 4 pontos percentuais em ' +
        'relação à pesagem hidrostática, e depende da técnica de quem mede. O que tem ' +
        'valor de acompanhamento é a TENDÊNCIA entre avaliações feitas pelo mesmo ' +
        'avaliador, com o mesmo adipômetro e o mesmo protocolo — não o valor isolado.</p>';
    }

    return h;
  }

  function avaliacao(avaliando, a, comparacao) {
    var def = App.config.tipos[a.tipo] || {};
    var h = '<h1>' + esc(def.label || a.tipo) + '</h1>' +
      '<p class="sub">' + esc(avaliando.nome) + ' · ' + UI.dataBr(a.data) +
      (a.protocolo ? ' · ' + esc(a.protocolo.replace('dobras', ' dobras')) : '') +
      (a.origem === 'foto' ? ' · preenchida a partir de foto de anotação e conferida' : '') +
      '</p>' + corpoDetalheAvaliacao(a, comparacao);
    abrirJanela((def.label || a.tipo) + ' — ' + avaliando.nome, h);
  }

  // ── funcional ─────────────────────────────────────────────────
  // corpoDetalheFuncional (2026-08-25): mesma ideia das duas acima, só que
  // pra avaliação funcional não existia NENHUM relatório dedicado até aqui
  // (só a tela ao vivo em public/app/funcional.js/resultadoTeste) — feito
  // direto pro relatório completo, reaproveitando os mesmos dados que já
  // chegam prontos de GET /avaliacoes/:id/analises-funcionais.
  function corpoDetalheFuncional(analises) {
    var testes = (App.config.testesFuncionais || []);
    var porChave = {};
    (analises || []).forEach(function (x) { porChave[x.teste] = x; });

    var h = '';
    testes.forEach(function (t) {
      var analise = porChave[t.chave];
      if (!analise) return; // teste não gravado/analisado — não polui o relatório com "sem dados"

      var m = analise.medidas || {};
      var achados = analise.achados || [];
      var doMovimento = achados.filter(function (f) { return f.severity !== 'quality'; });
      var daCaptura = achados.filter(function (f) { return f.severity === 'quality'; });

      h += '<h3>' + esc(t.label) + '</h3>';
      h += analise.revisado
        ? '<div class="aviso"><b>Revisado por ' + esc(analise.revisado_por) + '</b>' +
          (analise.revisado_em ? ' em ' + UI.dataBr(analise.revisado_em) : '') +
          (analise.revisao_notas ? '.<br>' + esc(analise.revisao_notas) : '.') + '</div>'
        : '<div class="aviso"><b>Triagem automática ainda não revisada por profissional.</b></div>';

      h += '<p class="criterio">' +
        UI.plural(m.repetitions || 0, 'repetição', 'repetições') +
        ' · detecção ' + UI.num(analise.qualidade.detectionRate) + '%' +
        ' · visibilidade ' + UI.num(analise.qualidade.averageVisibility) + '%</p>';

      if (m.summary && m.summary.length) {
        h += '<table><tbody>' + m.summary.map(function (s) {
          return '<tr><td>' + esc(s.label) + '</td><td>' + UI.num(s.value) + esc(s.unit) + '</td></tr>';
        }).join('') + '</tbody></table>';
      }

      if (doMovimento.length) {
        h += doMovimento.map(function (f) {
          var conduta = AvaliaProFuncional.condutaPara(f);
          return '<div class="achado"><b>' + esc(f.label) + ' — ' + UI.num(f.value) + esc(f.unit) + '</b>' +
            '<div class="criterio">' + esc(f.reference) + '</div>' +
            (conduta && conduta.fraco ? '<div class="criterio">Fortalecer: ' + esc(conduta.fraco.label) + '</div>' : '') +
            (conduta && conduta.encurtado ? '<div class="criterio">Avaliar encurtamento: ' + esc(conduta.encurtado.label) + '</div>' : '') +
            '</div>';
        }).join('');
      } else {
        h += '<p>Nenhum achado acima dos limites do protocolo.</p>';
      }

      if (daCaptura.length) {
        h += daCaptura.map(function (f) {
          return '<div class="achado qual"><b>' + esc(f.label) + '</b>' +
            '<div class="criterio">' + esc(f.reference) + '</div></div>';
        }).join('');
      }
    });

    return h || '<p class="criterio">Nenhum teste analisado ainda.</p>';
  }

  // ── relatório completo (todas as avaliações + gráficos de evolução) ──
  // `gruposEvolucao`: um item por tipo com 2+ registros, no mesmo formato
  // devolvido por GET /avaliandos/:id/evolucao?tipo=X (ver
  // Avaliandos.desenharEvolucao, que já busca isso pra tela) — cada item
  // é { tipo, periodo, metricas }. `avaliacoesRaw`: lista completa (sem
  // filtro de tipo) pra tabela de histórico no fim do relatório.
  // `detalhesPorId` (2026-08-25, novo): mapa avaliacao.id -> detalhe extra
  // que NÃO está em avaliacoesRaw (Postural/Funcional guardam a análise de
  // verdade em tabelas separadas, não em `fields`/`computed`) — ver
  // Avaliandos.imprimirRelatorioCompleto, que busca isso antes de chamar
  // aqui. Sem essa análise (tipo ainda sem fotos/vídeo analisado, ou a
  // busca falhou), cai de volta no resumo de uma linha só, como antes.
  function completo(avaliando, gruposEvolucao, avaliacoesRaw, detalhesPorId) {
    var h = '<h1>Relatório completo de avaliação física</h1>' +
      '<p class="sub">' + esc(avaliando.nome) +
      (avaliando.objetivo ? ' · ' + esc(avaliando.objetivo) : '') + ' · ' +
      UI.plural(avaliacoesRaw.length, 'avaliação registrada', 'avaliações registradas') + '</p>';

    var comMetricas = (gruposEvolucao || []).filter(function (g) {
      return g.metricas && g.metricas.length;
    });

    if (comMetricas.length) {
      h += comMetricas.map(function (g) {
        var def = App.config.tipos[g.tipo] || {};
        return '<h2>' + esc((def.icone ? def.icone + ' ' : '') + g.tipo) + '</h2>' +
          (g.periodo ? '<p class="sub" style="margin:-6px 0 10px;">' + UI.dataBr(g.periodo.de) +
            ' a ' + UI.dataBr(g.periodo.ate) + ' · ' + UI.plural(g.periodo.dias, 'dia', 'dias') +
            '</p>' : '') +
          '<div class="grade-graficos">' +
          g.metricas.map(function (m) {
            var seta = m.delta == null ? '' : m.delta > 0 ? '▲' : m.delta < 0 ? '▼' : '=';
            return '<div class="gr-caixa"><h4>' + esc(m.label) + '</h4>' +
              '<div class="gr-delta ' + esc(m.direcao || 'neutro') + '">' + seta +
              (m.delta == null ? '' : ' ' + esc(UI.sinal(m.delta) + m.unit)) +
              (m.pct != null ? ' (' + esc(UI.sinal(m.pct)) + '%)' : '') + '</div>' +
              Graficos.linha(m.serie, { titulo: m.label, unidade: m.unit }) + '</div>';
          }).join('') + '</div>';
      }).join('');
    } else {
      h += '<p class="criterio">Ainda não há avaliações suficientes (mínimo 2 do mesmo tipo) ' +
        'para gerar gráficos de evolução.</p>';
    }

    // Histórico completo (2026-08-25): antes era só uma tabela de uma linha
    // por avaliação ("%G 21,9% · IMC 19,1 · 48,4 kg"), jogando fora todo o
    // detalhe que já existe pronto (medidas por vista postural, achados,
    // hipóteses, revisão profissional, testes funcionais). Agora cada
    // avaliação vira sua própria seção, com o mesmo nível de detalhe do
    // relatório individual (Relatorio.postural/avaliacao) — só cai de volta
    // no resumo de uma linha quando não há detalhe disponível pra ela
    // (Postural/Funcional sem análise ainda, ou a busca falhou ao montar
    // detalhesPorId — ver Avaliandos.imprimirRelatorioCompleto).
    h += '<h2>Histórico completo</h2>';
    (avaliacoesRaw || []).forEach(function (a) {
      var def = App.config.tipos[a.tipo] || {};
      var detalhe = (detalhesPorId || {})[a.id];
      h += '<h3>' + esc((def.icone ? def.icone + ' ' : '') + a.tipo) + ' — ' + UI.dataBr(a.data) +
        (a.protocolo ? ' <span style="font-weight:400;color:#5d6b7d;">(' +
          esc(a.protocolo.replace('dobras', ' dobras')) + ')</span>' : '') + '</h3>';

      if (a.tipo === 'Postural' && detalhe) {
        h += corpoDetalhePostural(detalhe.analise, detalhe.hipoteses);
      } else if (a.tipo === 'Funcional' && detalhe) {
        h += corpoDetalheFuncional(detalhe.analises);
      } else if (a.tipo === 'Postural' || a.tipo === 'Funcional') {
        h += '<p class="criterio">' + esc(Avaliandos.resumo(a)) + '</p>';
      } else {
        h += corpoDetalheAvaliacao(a, null);
      }
    });

    abrirJanela('Relatório completo — ' + avaliando.nome, h);
  }

  return { postural: postural, avaliacao: avaliacao, completo: completo };
}());
