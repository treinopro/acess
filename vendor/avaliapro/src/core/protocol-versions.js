(function (raiz, definir) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = definir();
  else raiz.AvaliaProProtocolos = definir();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────
  // Versões de protocolo, carimbadas em cada análise gravada.
  //
  // Sem isso, mudar um limite operacional (digamos, "desnível de
  // ombros acima de 3°") faz o histórico inteiro parecer ter sido
  // sempre avaliado pelo critério novo — e a comparação entre março e
  // julho passa a misturar dois critérios sem avisar ninguém.
  //
  // Os números de versão são herdados do TreinoPro de propósito: o
  // cálculo é o mesmo, então a análise feita lá e a feita aqui têm de
  // ser comparáveis. Quando um critério mudar AQUI, a versão sobe com
  // sufixo próprio (ex.: 'AP-POSTURE-4.0') — nunca reaproveitando um
  // número do TreinoPro para uma conta diferente.
  // ─────────────────────────────────────────────────────────────

  var PROTOCOLOS = {
    postural: 'TP-POSTURE-3.1',
    funcional: 'TP-FUNC-1.3',
    // Versão do próprio schema de dados do AvaliaPro, para a
    // importação e a exportação saberem o que estão lendo.
    dados: 'AP-SCHEMA-1',
  };

  // Modelo de pose usado. `heavy` é mais preciso e mais lento; para
  // FOTO postural isso não é problema (não é tempo real), e é a
  // recomendação registrada no plano. Para VÍDEO funcional, quadro a
  // quadro, `full` mantém o processamento viável.
  var MODELOS = {
    foto: {
      nome: 'pose_landmarker_heavy',
      arquivo: 'pose_landmarker_heavy.task',
      versao: 'float16/1',
    },
    video: {
      nome: 'pose_landmarker_full',
      arquivo: 'pose_landmarker_full.task',
      versao: 'float16/1',
    },
  };

  return { PROTOCOLOS: PROTOCOLOS, MODELOS: MODELOS };
}));
