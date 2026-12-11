'use strict';

// ─────────────────────────────────────────────────────────────────
// Formulário dinâmico de avaliação.
//
// Os campos NÃO estão escritos aqui — vêm de /api/config, que por sua
// vez os deriva de src/core/fields.js. Uma definição só alimenta o
// formulário, a validação do servidor e o schema mandado ao modelo de
// visão. No TreinoPro essa informação existe em três lugares
// (`avalFields`, `avalCollect` e as fórmulas), e mantê-los alinhados é
// manual.
//
// O mesmo formulário serve para digitação manual e para a conferência
// do que foi lido de uma foto — o que muda é a marcação em cada campo.
// Fazer duas telas parecidas seria a forma mais rápida de fazer as
// duas divergirem.
// ─────────────────────────────────────────────────────────────────

var Formulario = (function () {
  var esc = UI.esc;
  var _estado = null;

  function campoId(id) { return 'f_' + id; }

  // Marca visual do campo. Três estados, e a distinção importa: o que
  // eu digitei, o que a máquina leu e aceitou-se de olhos fechados, e
  // o que a máquina leu mas pede conferência.
  function classeDoCampo(item) {
    if (!item) return '';
    return item.forcaConferencia ? ' lido conferir' : ' lido';
  }

  function notaDeOrigem(item) {
    if (!item) return '';
    var pct = Math.round((item.confianca || 0) * 100);
    var motivo = item.forcaConferencia
      ? '<b>confira</b> — ' + esc(item.motivo || 'leitura incerta')
      : 'lido da foto · ' + pct + '% de confiança';
    var trecho = item.trecho
      ? '<span class="trecho" title="' + esc(item.trecho) + '">«' + esc(item.trecho) + '»</span>'
      : '';
    return '<div class="campo-origem">' + (item.forcaConferencia ? '⚠' : '📷') + ' ' +
      motivo + ' ' + trecho + '</div>';
  }

  function htmlCampo(c, valores, proposta) {
    var item = proposta && proposta[c.id];
    var valor = valores[c.id] != null && valores[c.id] !== ''
      ? valores[c.id]
      : (item ? item.valor : (c.padrao != null ? c.padrao : ''));

    var classe = 'campo' + classeDoCampo(item) +
      (c.tipo === 'texto' ? ' largo' : '');
    var h = '<div class="' + classe + '" data-campo="' + esc(c.id) + '">' +
      '<label for="' + campoId(c.id) + '">' + esc(c.label) +
      (c.unit ? ' <span style="opacity:.7">(' + esc(c.unit) + ')</span>' : '') + '</label>';

    if (c.tipo === 'escolha') {
      h += '<select id="' + campoId(c.id) + '">';
      // Opção vazia só quando não há padrão: obrigar a escolher "Sexo"
      // é melhor que assumir feminino e calcular o %G com o
      // coeficiente errado sem ninguém perceber.
      if (c.padrao == null) h += '<option value="">—</option>';
      c.opcoes.forEach(function (o) {
        h += '<option value="' + esc(o[0]) + '"' +
          (String(valor) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
      });
      h += '</select>';

    } else if (c.tipo === 'texto') {
      h += '<textarea id="' + campoId(c.id) + '" rows="' + (c.linhas || 2) + '">' +
        esc(valor) + '</textarea>';

    } else if (c.fold) {
      // Dobra cutânea: dois campos lado a lado. A segunda medida é
      // opcional, e é ela que permite calcular a variação entre as
      // repetições — o princípio do erro técnico de medida.
      var item2 = proposta && proposta[c.id + '_2'];
      var v2 = valores[c.id + '_2'] != null && valores[c.id + '_2'] !== ''
        ? valores[c.id + '_2'] : (item2 ? item2.valor : '');
      h += '<div class="campo-par">' +
        '<input id="' + campoId(c.id) + '" type="number" step="0.1" inputmode="decimal"' +
        ' placeholder="1ª medida" value="' + esc(valor) + '">' +
        '<input id="' + campoId(c.id + '_2') + '" type="number" step="0.1" inputmode="decimal"' +
        ' placeholder="2ª (opcional)" value="' + esc(v2) + '">' +
        '</div><div class="dobra-cv" id="cv_' + esc(c.id) + '"></div>';
      if (item2) h += notaDeOrigem(item2);

    } else {
      var input = '<input id="' + campoId(c.id) + '" type="number" step="' + (c.step || 0.1) +
        '" inputmode="decimal" value="' + esc(valor) + '"' +
        (c.min != null ? ' min="' + c.min + '"' : '') +
        (c.max != null ? ' max="' + c.max + '"' : '') + '>';
      // Teste por tempo: cronômetro ao lado do campo. Parar grava os
      // segundos inteiros no próprio campo, que continua editável.
      h += c.cronometro
        ? '<div class="campo-par">' + input +
          '<button type="button" class="btn contorno pequeno" data-cronometro="' + esc(c.id) +
          '">⏱ Iniciar</button></div>'
        : input;
    }
    if (c.ajuda) h += '<div class="nota">' + esc(c.ajuda) + '</div>';

    h += notaDeOrigem(item);
    h += '</div>';
    return h;
  }

  // Resolve a lista de campos considerando tipo, protocolo e sexo — as
  // dobras do protocolo de 3 pontos mudam de ponto anatômico conforme
  // o sexo (Jackson & Pollock).
  function camposDe(tipoDef, protocolo, sexo) {
    if (tipoDef.protocolos && protocolo && tipoDef.protocolos[protocolo]) {
      var p = tipoDef.protocolos[protocolo];
      return sexo === 'M' ? p.camposM : p.camposF;
    }
    return tipoDef.campos;
  }

  // ── API ───────────────────────────────────────────────────────
  // `alvo` é o elemento onde o formulário é desenhado.
  function montar(alvo, opcoes) {
    var cfg = App.config;
    var tipoDef = cfg.tipos[opcoes.tipo];
    if (!tipoDef) { alvo.innerHTML = '<div class="vazio">Tipo desconhecido.</div>'; return; }

    var valores = opcoes.valores || {};
    var proposta = opcoes.proposta || null;
    var protocolo = opcoes.protocolo || tipoDef.protocoloPadrao || null;
    var sexo = valores.sexo || (proposta && proposta.sexo && proposta.sexo.valor) ||
      opcoes.sexo || 'F';

    _estado = {
      alvo: alvo, tipo: opcoes.tipo, tipoDef: tipoDef, protocolo: protocolo,
      valores: valores, proposta: proposta,
    };

    desenhar();
    if (opcoes.aoMudar) _estado.aoMudar = opcoes.aoMudar;
  }

  function desenhar() {
    var e = _estado;
    var sexo = e.valores.sexo ||
      (e.proposta && e.proposta.sexo ? e.proposta.sexo.valor : '') || 'F';
    var campos = camposDe(e.tipoDef, e.protocolo, sexo);

    var h = '';
    if (e.tipoDef.protocolos) {
      h += '<div class="campo" style="max-width:280px;margin-bottom:12px;">' +
        '<label for="f_protocolo">Protocolo</label><select id="f_protocolo">' +
        Object.keys(e.tipoDef.protocolos).map(function (k) {
          return '<option value="' + esc(k) + '"' + (k === e.protocolo ? ' selected' : '') + '>' +
            esc(e.tipoDef.protocolos[k].label) + '</option>';
        }).join('') + '</select></div>';
    }

    h += '<div class="campos">' +
      campos.map(function (c) { return htmlCampo(c, e.valores, e.proposta); }).join('') +
      '</div>';

    if (campos.some(function (c) { return c.fold; })) {
      h += '<p class="nota">A 2ª medida de cada dobra é opcional. Preenchendo as duas, ' +
        'o app calcula a variação entre elas e avisa quando passa de 5% — sinal de ' +
        'que vale remedir aquele ponto.</p>';
    }

    h += '<div id="previaCalculo" class="nota" style="font-size:13.5px;margin-top:10px;"></div>';

    e.alvo.innerHTML = h;
    ligar();
    atualizarPrevia();
  }

  var _cron = null;   // { id, inicio, timer, botao }

  function pararCronometro(gravar) {
    if (!_cron) return;
    clearInterval(_cron.timer);
    var s = Math.round((Date.now() - _cron.inicio) / 1000);
    var el = document.getElementById(campoId(_cron.id));
    if (gravar && el) {
      el.value = s;
      el.dispatchEvent(new Event('input'));
    }
    if (_cron.botao && _cron.botao.isConnected) _cron.botao.textContent = '⏱ Iniciar';
    _cron = null;
  }

  function ligar() {
    var e = _estado;
    pararCronometro(false);
    e.alvo.querySelectorAll('[data-cronometro]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cronometro');
        if (_cron && _cron.id === id) { pararCronometro(true); return; }
        pararCronometro(true);
        _cron = { id: id, inicio: Date.now(), botao: b };
        b.textContent = '■ Parar (0 s)';
        _cron.timer = setInterval(function () {
          if (!b.isConnected) { pararCronometro(false); return; }
          b.textContent = '■ Parar (' + Math.round((Date.now() - _cron.inicio) / 1000) + ' s)';
        }, 250);
      };
    });
    var proto = document.getElementById('f_protocolo');
    if (proto) {
      proto.onchange = function () {
        // Guarda o que já foi digitado antes de trocar o conjunto de
        // campos: trocar de 7 para 3 dobras não pode apagar o peso.
        e.valores = Object.assign({}, e.valores, coletar());
        e.protocolo = proto.value;
        desenhar();
      };
    }

    e.alvo.querySelectorAll('input, select, textarea').forEach(function (el) {
      el.addEventListener('input', function () {
        // Trocar o sexo redesenha: no protocolo de 3 dobras os pontos
        // anatômicos mudam de nome, e manter o rótulo antigo faria o
        // avaliador medir o ponto errado.
        if (el.id === 'f_sexo') {
          e.valores = Object.assign({}, e.valores, coletar());
          desenhar();
          return;
        }
        atualizarPrevia();
        if (e.aoMudar) e.aoMudar();
      });
    });
  }

  // Variação entre as duas medidas da mesma dobra e prévia do cálculo.
  // Mostrar o %G enquanto se digita é o que faz o avaliador perceber
  // na hora que uma dobra saiu fora — em vez de descobrir depois de
  // salvar.
  function atualizarPrevia() {
    var e = _estado;
    var f = coletar();
    var box = document.getElementById('previaCalculo');

    (App.config.dobras || []).forEach(function (id) {
      var badge = document.getElementById('cv_' + id);
      if (!badge) return;
      var a = parseFloat(f[id]);
      var b = parseFloat(f[id + '_2']);
      if (!isFinite(a) || !isFinite(b) || !(a + b)) {
        badge.className = 'dobra-cv'; badge.textContent = ''; return;
      }
      var media = (a + b) / 2;
      var cv = Math.round((Math.abs(a - b) / Math.SQRT2 / media) * 1000) / 10;
      badge.className = 'dobra-cv ' + (cv > 5 ? 'alerta' : 'ok');
      badge.textContent = (cv > 5 ? '⚠ ' : '✓ ') + 'variação de ' +
        String(cv).replace('.', ',') + '%' +
        (cv > 5 ? ' — vale remedir este ponto' : '');
    });

    if (!box) return;
    var partes = [];
    var peso = parseFloat(String(f.peso || '').replace(',', '.'));
    var alt = parseFloat(String(f.altura || '').replace(',', '.'));
    if (peso && alt) {
      var imc = Math.round(peso / Math.pow(alt / 100, 2) * 10) / 10;
      var faixa = imc < 18.5 ? 'abaixo do peso' : imc < 25 ? 'peso normal'
        : imc < 30 ? 'sobrepeso' : 'obesidade';
      partes.push('IMC ' + String(imc).replace('.', ',') + ' (' + faixa + ')');
    }
    var cint = parseFloat(String(f.cintura || '').replace(',', '.'));
    var quad = parseFloat(String(f.quadril || '').replace(',', '.'));
    if (cint && quad) {
      partes.push('RCQ ' + String(Math.round(cint / quad * 100) / 100).replace('.', ','));
    }
    if (e.tipo === 'Resistência do tronco' && window.AvaliaProResistencia) {
      var rz = AvaliaProResistencia.calcular(f);
      var num2 = function (x) { return String(x).replace('.', ','); };
      if (rz.razaoLateralDE != null) partes.push('lateral D/E ' + num2(rz.razaoLateralDE));
      if (rz.razaoFlexExt != null) partes.push('flexores/extensores ' + num2(rz.razaoFlexExt));
      if (rz.razaoLateralDExt != null) partes.push('lateral D/ext ' + num2(rz.razaoLateralDExt));
      if (rz.razaoLateralEExt != null) partes.push('lateral E/ext ' + num2(rz.razaoLateralEExt));
      if (rz.alertas) partes.push('⚠ ' + rz.alertas.join(' '));
    }
    box.textContent = partes.length ? 'Prévia: ' + partes.join(' · ') : '';
  }

  // Lê o formulário. Devolve só o que tem valor — campo em branco não
  // vira string vazia no banco.
  function coletar() {
    var e = _estado;
    if (!e) return {};
    var out = {};
    e.alvo.querySelectorAll('[id^="f_"]').forEach(function (el) {
      var id = el.id.slice(2);
      if (id === 'protocolo') return;
      var v = el.value;
      if (v !== '' && v != null) out[id] = v;
    });
    return out;
  }

  function protocolo() {
    var el = document.getElementById('f_protocolo');
    return el ? el.value : (_estado ? _estado.protocolo : null);
  }

  return {
    montar: montar, coletar: coletar, protocolo: protocolo,
    atualizarPrevia: atualizarPrevia,
  };
}());
