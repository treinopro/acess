const fs = require('fs');
const path = require('path');
const { v4: uuid } = require('uuid');
const db = require('./client');

// Colunas adicionadas depois da versão inicial do schema. CREATE TABLE IF NOT EXISTS
// não altera tabelas já existentes, então bancos criados antes destas mudanças
// precisam de ALTER TABLE. Cada comando roda isolado e ignora erro de "coluna
// duplicada" para que rodar `npm run migrate` de novo seja sempre seguro.
const ALTERACOES_INCREMENTAIS = [
  // Mesmo exercício em mais de um grupo muscular: grupo principal em grupo_muscular, extras aqui (separados por vírgula).
  "ALTER TABLE exercicio_biblioteca ADD COLUMN outros_grupos TEXT",
  "ALTER TABLE alunos ADD COLUMN biometria_id TEXT",
  "ALTER TABLE alunos ADD COLUMN google_sub TEXT",
  "ALTER TABLE cobrancas ADD COLUMN descricao TEXT",
  "ALTER TABLE alunos ADD COLUMN codigo_acesso TEXT",
  "ALTER TABLE alunos ADD COLUMN face_descriptor TEXT",
  "ALTER TABLE usuarios ADD COLUMN usuario TEXT",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN medida_panturrilha_cm REAL",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN imc_atual REAL",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN imc_ideal REAL",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN iac REAL",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN massa_magra_kg REAL",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN perfil_morfologico TEXT",
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN dados_extras TEXT",
  // 'nativo' = treino cadastrado neste sistema (aba Treino no perfil) | 'app_externo'
  // = aluno acompanha o treino em outro aplicativo (vínculo por CPF/e-mail lá).
  "ALTER TABLE alunos ADD COLUMN treino_modo TEXT DEFAULT 'nativo'",
  // Desconto opcional por forma de pagamento (ex: "desconto pagamento em dinheiro").
  "ALTER TABLE planos ADD COLUMN desconto_tipo TEXT",
  "ALTER TABLE planos ADD COLUMN desconto_percentual REAL",
  "ALTER TABLE planos ADD COLUMN desconto_valor_centavos INTEGER",
  "ALTER TABLE planos ADD COLUMN desconto_forma_pagamento TEXT",
  // Categoria da pessoa + indicação de visitante (2026-07) — ver comentário
  // detalhado junto da definição de "alunos" em schema.sql.
  "ALTER TABLE alunos ADD COLUMN categoria TEXT NOT NULL DEFAULT 'aluno'",
  "ALTER TABLE alunos ADD COLUMN indicado_por_aluno_id TEXT",
  // Data da primeira liberação do visitante (2026-07-19 — troca do limite de
  // "N acessos" para "N dias corridos"). Ver comentário em schema.sql.
  "ALTER TABLE alunos ADD COLUMN visitante_liberado_em TEXT",
  // Idade do aluno calculada (front-end) na data da avaliação (2026-07-27) —
  // ver comentário junto da definição de "avaliacoes_fisicas" em schema.sql.
  "ALTER TABLE avaliacoes_fisicas ADD COLUMN idade INTEGER",
  // Id da conta_pagar no Secullum (2026-07-28) — ver comentário junto da
  // definição de "contas_pagar" em schema.sql.
  "ALTER TABLE contas_pagar ADD COLUMN secullum_id TEXT",
  // Port do módulo de treinos do TreinoPro (2026-08) — ver comentário
  // detalhado junto da definição de "treino_exercicios" em schema.sql.
  "ALTER TABLE treino_exercicios ADD COLUMN biblioteca_id TEXT REFERENCES exercicio_biblioteca(id)",
  "ALTER TABLE treino_exercicios ADD COLUMN video_url TEXT",
  "ALTER TABLE treino_exercicios ADD COLUMN imagem_url TEXT",
  "ALTER TABLE treino_exercicios ADD COLUMN metodo TEXT",
  "ALTER TABLE treino_exercicios ADD COLUMN dica TEXT",
  "ALTER TABLE treino_exercicios ADD COLUMN concluido INTEGER NOT NULL DEFAULT 0",
  // Preferência de notificação de vencimento pelo portal (2026-08-13) — ver
  // comentário detalhado junto da definição de "alunos" em schema.sql.
  "ALTER TABLE alunos ADD COLUMN notificar_vencimento INTEGER",
  "ALTER TABLE alunos ADD COLUMN notificar_vencimento_dias_antes INTEGER NOT NULL DEFAULT 3",
  "ALTER TABLE cobrancas ADD COLUMN aviso_vencimento_enviado INTEGER NOT NULL DEFAULT 0",
  // Visibilidade do treino no portal do aluno (2026-08-15) — ver comentário
  // detalhado junto da definição de "treinos" em schema.sql.
  "ALTER TABLE treinos ADD COLUMN visivel_portal INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE treinos ADD COLUMN data_fim TEXT",
  // Vender o item também abre um pipeline de avaliação física (2026-08-19) —
  // ver comentário detalhado junto da definição de "produtos_servicos" em schema.sql.
  "ALTER TABLE produtos_servicos ADD COLUMN inicia_avaliacao_fisica INTEGER NOT NULL DEFAULT 0",
  // Etapa "teste de força" + aviso de renovação pro aluno (2026-08-19) — ver
  // comentário detalhado junto da definição de "avaliacao_pipeline" em schema.sql.
  "ALTER TABLE avaliacao_pipeline ADD COLUMN etapa_teste_forca_em TEXT",
  "ALTER TABLE avaliacao_pipeline ADD COLUMN aviso_renovacao_enviado INTEGER NOT NULL DEFAULT 0",
  // Avaliação dispensada na aba Pendências (aluno que saiu da academia) — ver pendencias.routes.js.
  "ALTER TABLE avaliacao_pipeline ADD COLUMN dispensada_em TEXT",
  // Reset visual diário do check "concluído" no portal + botão "Concluir
  // treino" (2026-08-24) — ver comentário detalhado junto da definição de
  // "treino_exercicios"/"treino_execucoes" em schema.sql.
  "ALTER TABLE treino_exercicios ADD COLUMN concluido_em TEXT",
  // Peso/repetições reportados pelo aluno + sinalizador de ajuste de carga
  // (2026-08-27) — ver comentário detalhado junto da definição de
  // "treino_exercicios"/"treino_execucoes" em schema.sql.
  "ALTER TABLE treino_exercicios ADD COLUMN ultimo_peso_usado TEXT",
  "ALTER TABLE treino_exercicios ADD COLUMN ultimo_repeticoes_max INTEGER",
  "ALTER TABLE treino_exercicios ADD COLUMN precisa_ajuste_carga INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE treino_execucoes ADD COLUMN peso_usado TEXT",
  "ALTER TABLE treino_execucoes ADD COLUMN repeticoes_max INTEGER",
  // Horário da última modificação do cadastro do aluno (2026-09-21).
  "ALTER TABLE alunos ADD COLUMN atualizado_em TEXT",
  // Desconto da assinatura no cartão (2026-11): tabela criada antes desta coluna.
  "ALTER TABLE assinaturas_mp ADD COLUMN valor_cheio_centavos INTEGER",
  "ALTER TABLE assinaturas_mp ADD COLUMN desconto_centavos INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE assinaturas_mp ADD COLUMN modalidade TEXT NOT NULL DEFAULT 'legado'",
  "ALTER TABLE assinaturas_mp ADD COLUMN limite_cobrancas INTEGER",
  "ALTER TABLE assinaturas_mp ADD COLUMN cobrancas_processadas INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE assinaturas_mp ADD COLUMN data_primeira_cobranca TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN cobranca_inicial_id TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN valor_anterior_centavos INTEGER",
  "ALTER TABLE assinaturas_mp ADD COLUMN status_anterior_cobranca TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN vencimento_anterior TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN combo_id TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN combo_nome TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN adicional_centavos INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE assinaturas_mp ADD COLUMN origem TEXT",
  "ALTER TABLE assinaturas_mp ADD COLUMN cobranca_inicial_criada INTEGER NOT NULL DEFAULT 0",
];

// Divide um arquivo .sql em statements individuais (o driver libsql nao aceita
// multiplos comandos separados por ';' em uma unica chamada .execute).
// Cuidado: um ';' pode aparecer DENTRO de uma linha de comentario ('-- texto; texto'),
// e nesse caso nao deve ser tratado como fim de statement - senao o pedaco cortado
// vira um "comando" formado só por comentário, sem SQL nenhum, e o banco rejeita
// com "SQL string does not contain any statement" (bug real, já visto em produção,
// causado por um comentário do schema.sql que tinha um ';' no meio do texto).
function dividirStatementsSQL(sql) {
  const MARCADOR = ''; // caractere de controle que nunca aparece no schema.sql de verdade
  const linhas = sql.split('\n');
  const linhasProtegidas = linhas.map((linha) => {
    const semEspacos = linha.trimStart();
    if (semEspacos.startsWith('--')) {
      // Linha é 100% comentário: protege qualquer ';' que apareça nela,
      // trocando por um marcador temporário até depois do split.
      return linha.split(';').join(MARCADOR);
    }
    return linha;
  });
  return linhasProtegidas
    .join('\n')
    .split(';')
    .map((s) => s.split(MARCADOR).join(';').trim())
    .filter(Boolean)
    // Rede de segurança extra: descarta qualquer statement que, tirando as
    // linhas de comentário, não sobrou nenhum SQL de verdade.
    .filter((s) => {
      const semComentarios = s
        .split('\n')
        .filter((l) => !l.trim().startsWith('--'))
        .join('\n')
        .trim();
      return Boolean(semComentarios);
    });
}

// Modelos prontos, semeados uma vez (idempotente — checa por nome antes de
// inserir) pra já vir pronto no composer de Recuperação de Clientes, sem o
// admin precisar redigitar.
//
// "Boas-vindas / Cadastro facial" (2026-07) — reaproveita o mesmo texto do
// e-mail automático de cadastro (ver src/services/emailBoasVindas.service.js),
// pra reenviar em massa pra "Todos os ativos" (GET /api/recuperacao/todos-ativos)
// quando for útil — ex.: pedir de novo pra quem ainda não fez o cadastro
// facial. Usa {nome} e {senha} (ver substituirVariaveis em
// recuperacao.routes.js); o link do Portal do Aluno já entra sozinho por
// causa de link_tipo='portal'. Deliberadamente DESACOPLADO do e-mail
// automático em si (ver comentário no topo de emailBoasVindas.service.js) —
// apagar/editar este modelo nunca afeta o e-mail que dispara sozinho no
// cadastro.
//
// "Feliz Aniversário" (2026-07-19, pedido do dono do sistema: texto que
// pareça alguém conhecido escrevendo, não uma mensagem automática de
// sistema) — de propósito SEM link nenhum (link_tipo='nenhum'), pra não
// parecer oferta/venda no meio de um recado de carinho.
const TEMPLATES_SEED = [
  {
    nome: 'Boas-vindas / Cadastro facial',
    saudacao: 'Olá {nome}! Seja bem-vindo(a) à Academia Superação.',
    corpo: 'Para acompanhar seus dados, treinos e contas pelo celular, acesse o Portal do Aluno abaixo.\n\n'
      + 'Sua senha de acesso ao portal é: {senha}\n\n'
      + 'Se você ainda não fez o cadastro facial na academia (pra liberar a catraca automaticamente, sem precisar digitar nada), aproveite para fazer pelo próprio Portal do Aluno — é rápido!',
    link_tipo: 'portal',
  },
  {
    nome: 'Feliz Aniversário',
    saudacao: '{nome}, feliz aniversário! 🎉',
    corpo: 'Vim aqui só pra te dar um abraço e desejar um ano novo de vida cheio de energia — pra continuar firme nos treinos (e no resto da vida também, claro). Qualquer coisa que precisar, é só chamar.\n\n'
      + 'Um beijo,\nEquipe Academia Superação',
    link_tipo: 'nenhum',
  },
];

async function seedMensagensTemplates() {
  let criados = 0;
  for (const template of TEMPLATES_SEED) {
    // eslint-disable-next-line no-await-in-loop
    const existente = await db.execute({
      sql: 'SELECT id FROM mensagens_templates WHERE nome = ?',
      args: [template.nome],
    });
    if (existente.rows[0]) continue;

    // eslint-disable-next-line no-await-in-loop
    await db.execute({
      sql: `INSERT INTO mensagens_templates (id, nome, saudacao, corpo, link_tipo, ativo)
            VALUES (?, ?, ?, ?, ?, 1)`,
      args: [uuid(), template.nome, template.saudacao, template.corpo, template.link_tipo],
    });
    criados += 1;
  }
  return criados;
}

// Biblioteca padrão de exercícios (2026-08) — port do catálogo do TreinoPro
// (98 exercícios com vídeo de execução no YouTube já levantado). Cada linha:
// [grupo_muscular, nome, video_url, equipamento, dificuldade, musculos_secundarios, instrucoes].
// Seed idempotente por (grupo_muscular, nome) — rodar de novo não duplica, e
// não sobrescreve um vídeo que o admin já tenha trocado manualmente depois.
const BIBLIOTECA_SEED = [
  ['Peito', 'Supino reto com barra', 'https://youtu.be/kv4n8GlEO5A', 'barra', 'intermediario', 'Tríceps, ombro anterior', 'Deite no banco, pegada pouco mais aberta que os ombros, desça a barra até o peito e empurre.'],
  ['Peito', 'Supino inclinado com halteres', 'https://youtu.be/7-D5IRnR85Q', 'halter', 'intermediario', 'Ombro anterior, tríceps', 'Banco a 30-45°, desça os halteres na linha do peito superior e empurre para cima.'],
  ['Peito', 'Supino inclinado com barra', 'https://youtu.be/-H_RvylY91E', 'barra', 'intermediario', 'Ombro anterior, tríceps', 'Banco a 30-45°, desça a barra até a parte superior do peito e empurre.'],
  ['Peito', 'Supino reto com halteres', 'https://youtu.be/o2_r6ls0f28', 'halter', 'iniciante', 'Tríceps, ombro anterior', 'Permite maior amplitude que a barra; controle a descida.'],
  ['Peito', 'Crucifixo com halteres', 'https://www.youtube.com/watch?v=ITbQH-1HYZI', 'halter', 'iniciante', 'Ombro anterior', 'Cotovelos levemente flexionados, abra os braços em arco e traga de volta.'],
  ['Peito', 'Crossover na polia', 'https://youtu.be/Ae7h9tzL3hU', 'polia', 'intermediario', 'Ombro anterior', 'Puxe os cabos à frente cruzando levemente as mãos; contraia o peito.'],
  ['Peito', 'Flexão de braço', 'https://www.youtube.com/watch?v=TbVWMhyax2U', 'peso corporal', 'iniciante', 'Tríceps, core', 'Corpo alinhado, desça até o peito quase tocar o chão e empurre.'],
  ['Peito', 'Flexão inclinada (mãos elevadas)', '', 'peso corporal', 'iniciante', 'Tríceps', 'Mãos num banco; versão mais fácil da flexão, boa para iniciantes.'],
  ['Peito', 'Peck deck (voador)', 'https://youtu.be/tA6YPnouT-A', 'máquina', 'iniciante', 'Ombro anterior', 'Sentado, junte os braços à frente pela almofada; movimento guiado.'],
  ['Peito', 'Crucifixo voador', 'https://youtu.be/DQ5H0WIVUd8', 'máquina', 'iniciante', 'Ombro anterior', 'Sentado na máquina, abra os braços e junte à frente controlando o movimento.'],
  ['Peito', 'Supino declinado com barra', 'https://www.youtube.com/watch?v=ifWEwZDWMAw', 'barra', 'intermediario', 'Tríceps, ombro anterior', 'No banco declinado, desça a barra à linha inferior do peito e empurre sem perder a retração escapular.'],
  ['Peito', 'Crucifixo inclinado com halteres', 'https://www.youtube.com/watch?v=MEouME-ymto', 'halter', 'intermediario', 'Ombro anterior', 'Banco inclinado, abra os braços em arco mantendo leve flexão dos cotovelos.'],
  ['Peito', 'Crossover polia alta', 'https://youtu.be/iXQYdp6VJng', 'polia', 'intermediario', 'Ombro anterior', 'Conduza as mãos de cima para baixo e à frente, sem projetar os ombros.'],
  ['Peito', 'Crossover polia baixa', 'https://youtu.be/NhURnlZHNhQ', 'polia', 'intermediario', 'Ombro anterior', 'Conduza as mãos de baixo para cima em direção ao centro do peito.'],
  ['Peito', 'Pullover com halter', 'https://www.youtube.com/watch?v=tN-QTbJt30Y', 'halter', 'intermediario', 'Dorsal, serrátil, tríceps', 'Deitado, leve o halter atrás da cabeça com controle e retorne sem arquear a lombar.'],
  ['Costas', 'Puxada frente na polia', 'https://youtu.be/D6MwBvZg5_M', 'polia', 'iniciante', 'Bíceps, antebraço', 'Pegada aberta, puxe a barra até a clavícula descendo as escápulas.'],
  ['Costas', 'Puxada alta fechada com pegada neutra', 'https://youtu.be/EcQ1bbA8CYk', 'polia', 'iniciante', 'Bíceps, antebraço', 'Pegada neutra fechada (triângulo), puxe até o peito conduzindo os cotovelos para baixo e para trás.'],
  ['Costas', 'Remada curvada com barra', 'https://youtu.be/TVnj2ytJeS0', 'barra', 'avancado', 'Bíceps, lombar', 'Tronco inclinado ~45°, puxe a barra ao umbigo mantendo a coluna neutra.'],
  ['Costas', 'Remada curvada com barra (pegada supinada)', 'https://youtu.be/V9j1P1whnAs', 'barra', 'intermediario', 'Bíceps, lombar', 'Pegada supinada, tronco inclinado ~45°, puxe a barra ao abdômen com os cotovelos junto ao corpo.'],
  ['Costas', 'Remada unilateral com haltere', 'https://youtu.be/cZZt37KbaCw', 'halter', 'iniciante', 'Bíceps', 'Apoie joelho e mão no banco, puxe o haltere ao quadril.'],
  ['Costas', 'Remada baixa na polia', 'https://youtu.be/iY5A3BHzVPc', 'polia', 'iniciante', 'Bíceps', 'Sentado, puxe o triângulo ao abdômen mantendo o peito aberto.'],
  ['Costas', 'Remada baixa pronada', 'https://youtu.be/FffHzhBhCH0', 'polia', 'iniciante', 'Bíceps, romboides', 'Sentado, pegada pronada, puxe a barra ao abdômen abrindo os cotovelos e juntando as escápulas.'],
  ['Costas', 'Barra fixa (pull-up)', 'https://www.youtube.com/watch?v=5q7BzjnUzNY', 'peso corporal', 'avancado', 'Bíceps, core', 'Pegada pronada, puxe o corpo até o queixo passar a barra.'],
  ['Costas', 'Remada com elástico', '', 'elástico', 'iniciante', 'Bíceps', 'Elástico preso à frente, puxe os punhos às costelas.'],
  ['Costas', 'Pulldown com corda', 'https://www.youtube.com/watch?v=G96cnVVGVCA', 'polia', 'iniciante', 'Ombro posterior', 'Com braços quase estendidos, conduza a corda até as coxas usando o grande dorsal.'],
  ['Costas', 'Levantamento terra', 'https://youtu.be/AWAhShvDxTk', 'barra', 'avancado', 'Glúteos, posterior de coxa, core', 'Barra próxima às canelas, coluna neutra; estenda joelhos e quadris em conjunto.'],
  ['Costas', 'Levantamento terra sumô', 'https://youtu.be/iRfHplWT4ZQ', 'barra', 'avancado', 'Glúteos, posterior de coxa, core', 'Pés afastados e pontas para fora, pegada por dentro das pernas, coluna neutra; estenda quadris e joelhos juntos.'],
  ['Costas', 'Barra fixa supinada', 'https://www.youtube.com/watch?v=en71b8Yy8FQ', 'peso corporal', 'avancado', 'Bíceps, antebraço', 'Palmas voltadas para você; suba sem balanço e controle a descida.'],
  ['Costas', 'Remada cavalinho', 'https://www.youtube.com/watch?v=VT2TfA4yFIs', 'barra', 'intermediario', 'Bíceps, romboides', 'Tronco estável e inclinado; puxe a carga em direção ao abdômen.'],
  ['Costas', 'Remada na máquina', 'https://www.youtube.com/watch?v=mMyxmUx9G2Q', 'máquina', 'iniciante', 'Bíceps, romboides', 'Apoie o tronco quando disponível e puxe conduzindo os cotovelos para trás.'],
  ['Costas', 'Remada unilateral na polia', 'https://www.youtube.com/watch?v=xgYWtfMBRbc', 'polia', 'intermediario', 'Bíceps, core', 'Mantenha o tronco alinhado e puxe a alça em direção à costela.'],
  ['Ombros', 'Desenvolvimento com barra', 'https://youtu.be/OX-GAShzWvE', 'barra', 'intermediario', 'Tríceps', 'Sentado ou em pé, empurre a barra acima da cabeça sem arquear a lombar.'],
  ['Ombros', 'Desenvolvimento com halteres', 'https://youtu.be/kLK5JoItOow', 'halter', 'iniciante', 'Tríceps', 'Halteres na linha das orelhas, empurre até quase estender os cotovelos.'],
  ['Ombros', 'Elevação lateral com halteres', 'https://youtu.be/uSvluHlEHHQ', 'halter', 'iniciante', 'Trapézio', 'Braços quase retos, eleve os halteres até a linha dos ombros.'],
  ['Ombros', 'Elevação frontal com halteres', 'https://youtu.be/eiRnO9t-oEw', 'halter', 'iniciante', '—', 'Eleve o haltere à frente até a altura dos olhos, alternando ou junto.'],
  ['Ombros', 'Crucifixo inverso (posterior)', 'https://youtu.be/r1efeCcUW-8', 'halter', 'intermediario', 'Trapézio, romboides', 'Tronco inclinado, abra os braços para trabalhar o deltoide posterior.'],
  ['Ombros', 'Elevação lateral na polia', 'https://youtu.be/3vbYw9xklBc', 'polia', 'intermediario', 'Trapézio', 'Tensão constante ao longo de todo o movimento.'],
  ['Ombros', 'Elevação lateral sentado', 'https://youtu.be/YsfdRrrKKcc', 'halter', 'iniciante', 'Trapézio', 'Sentado e com tronco firme, eleve os halteres sem embalo.'],
  ['Ombros', 'Elevação frontal com barra', 'https://youtu.be/o_TwtUgnAmo', 'barra', 'intermediario', 'Peitoral superior', 'Eleve a barra à frente até a linha dos ombros mantendo o abdômen firme.'],
  ['Ombros', 'Desenvolvimento na máquina', 'https://youtu.be/Q7K6DI9R-A8', 'máquina', 'iniciante', 'Tríceps', 'Ajuste o banco para as pegadas iniciarem próximas às orelhas e empurre para cima.'],
  ['Ombros', 'Rotação externa do manguito', 'https://youtu.be/oElBNT5bjhA', 'polia', 'iniciante', 'Infraespinal, redondo menor', 'Cotovelo junto ao corpo e flexionado a 90°; gire o antebraço para fora sem mover o tronco.'],
  ['Ombros', 'Rotação interna do manguito', 'https://youtu.be/NmqJRq7XUAE', 'polia', 'iniciante', 'Subescapular', 'Cotovelo junto ao corpo e flexionado a 90°; gire o antebraço para dentro com carga leve.'],
  ['Trapézio', 'Encolhimento com halteres', 'https://youtu.be/rqtfxLLuxn4', 'halter', 'iniciante', 'Antebraço', 'Eleve os ombros verticalmente sem girá-los e controle a descida.'],
  ['Trapézio', 'Remada alta com barra', 'https://youtu.be/0FOiIyUFDPE', 'barra', 'intermediario', 'Ombros', 'Puxe a barra próxima ao corpo até a altura confortável, conduzindo pelos cotovelos.'],
  ['Bíceps', 'Rosca direta com barra', 'https://youtu.be/x3HQ62nOO1g', 'barra', 'iniciante', 'Antebraço', 'Cotovelos fixos ao tronco, flexione a barra até o peito.'],
  ['Bíceps', 'Rosca alternada com halteres', 'https://youtu.be/InXSmmeY9BE', 'halter', 'iniciante', 'Antebraço', 'Alterne os braços, girando o punho na subida.'],
  ['Bíceps', 'Rosca martelo', 'https://youtu.be/TZrrBsm9CDo', 'halter', 'iniciante', 'Braquial, antebraço', 'Pegada neutra (polegar para cima) do início ao fim.'],
  ['Bíceps', 'Rosca scott', 'https://youtu.be/v-7dy0NiRts', 'máquina', 'intermediario', 'Antebraço', 'Braços apoiados no banco scott, isola o bíceps.'],
  ['Bíceps', 'Rosca com elástico', '', 'elástico', 'iniciante', 'Antebraço', 'Pise no elástico e flexione — boa opção para casa.'],
  ['Bíceps', 'Rosca concentrada', 'https://youtu.be/kZhR6K5oVys', 'halter', 'intermediario', 'Antebraço', 'Sentado, apoie o cotovelo na parte interna da coxa e flexione sem mover o ombro.'],
  ['Bíceps', 'Rosca direta na polia', 'https://youtu.be/JrdXjnUqhsQ', 'polia', 'iniciante', 'Antebraço', 'Mantenha os cotovelos fixos e flexione contra a tensão constante da polia.'],
  ['Tríceps', 'Tríceps corda na polia', 'https://youtu.be/oI8knuRet0U', 'polia', 'iniciante', '—', 'Cotovelos fixos, estenda a corda abrindo as pontas no final.'],
  ['Tríceps', 'Tríceps testa com barra', 'https://youtu.be/5FTQbDJK0lI', 'barra', 'intermediario', '—', 'Deitado, desça a barra à testa flexionando só os cotovelos.'],
  ['Tríceps', 'Mergulho entre bancos', 'https://youtu.be/pulATDGCQNI', 'peso corporal', 'iniciante', 'Ombro anterior', 'Mãos no banco atrás, desça o quadril e empurre.'],
  ['Tríceps', 'Tríceps francês com haltere', 'https://youtu.be/gB-QMYMlHLs', 'halter', 'iniciante', '—', 'Haltere acima da cabeça, desça atrás da nuca e estenda.'],
  ['Tríceps', 'Tríceps coice na polia', 'https://youtu.be/qkuOPCJcYtE', 'polia', 'iniciante', '—', 'Tronco inclinado, estenda o cotovelo para trás.'],
  ['Tríceps', 'Paralelas', 'https://youtu.be/TB0HLYUXtos', 'peso corporal', 'avancado', 'Peito, ombro anterior', 'Desça com controle até a amplitude confortável e empurre sem perder a estabilidade dos ombros.'],
  ['Tríceps', 'Supino fechado com barra', 'https://youtu.be/opAEoE-uFN8', 'barra', 'intermediario', 'Peito, ombro anterior', 'Use pegada próxima à largura dos ombros e mantenha os cotovelos mais junto ao tronco.'],
  ['Tríceps', 'Tríceps unilateral na polia', 'https://youtu.be/L3iEoqC-iUA', 'polia', 'iniciante', '—', 'Cotovelo fixo ao lado do tronco; estenda um braço por vez.'],
  ['Tríceps', 'Tríceps francês na polia', 'https://youtu.be/42a2IZARYDk', 'polia', 'intermediario', '—', 'Cotovelos fixos acima da cabeça, estenda os braços na polia sem abrir os cotovelos.'],
  ['Tríceps', 'Tríceps testa na polia', 'https://youtu.be/XL5nvBgOOoQ', 'polia', 'intermediario', '—', 'Deitado ou em pé de costas para a polia, flexione os cotovelos e estenda mantendo os braços parados.'],
  ['Tríceps', 'Tríceps pulley inverso (pegada supinada)', 'https://youtu.be/CExZraPxux8', 'polia', 'iniciante', 'Antebraço', 'Pegada supinada na barra, cotovelos junto ao corpo; estenda os braços sem mover os ombros.'],
  ['Tríceps', 'Tríceps pulley no cross', 'https://youtu.be/AaOKJaQfNIc', 'polia', 'iniciante', '—', 'Na polia do cross, cotovelos fixos, estenda os braços até o final contraindo o tríceps.'],
  ['Antebraço', 'Flexão de punho com barra', 'https://youtu.be/HH7RrtPCds8', 'barra', 'iniciante', 'Flexores dos dedos', 'Apoie os antebraços e mova somente os punhos, controlando a amplitude.'],
  ['Antebraço', 'Extensão de punho com barra', 'https://youtu.be/GNd76R9ygXY', 'barra', 'iniciante', 'Extensores dos dedos', 'Com pegada pronada, estenda os punhos sem tirar os antebraços do apoio.'],
  ['Antebraço', 'Rosca inversa com barra', 'https://youtu.be/sFgwEsJ7rDE', 'barra', 'intermediario', 'Bíceps, braquiorradial', 'Pegada pronada, cotovelos fixos; flexione a barra sem embalo.'],
  ['Antebraço', 'Hand grip', 'https://youtu.be/7c0_BDnrfC8', 'hand grip', 'iniciante', 'Flexores dos dedos', 'Feche o aparelho com controle e retorne sem soltar de uma vez.'],
  ['Pernas', 'Agachamento livre', 'https://youtu.be/qHPPFJnSgTo', 'barra', 'avancado', 'Glúteo, core', 'Barra nas costas, desça até coxas paralelas mantendo o tronco firme.'],
  ['Pernas', 'Leg press 45°', 'https://youtu.be/KfuUZw-MxaE', 'máquina', 'iniciante', 'Glúteo', 'Pés na plataforma, desça controlando e empurre sem travar os joelhos.'],
  ['Pernas', 'Leg press horizontal', 'https://youtu.be/tkXXCdIO6jc', 'máquina', 'iniciante', 'Glúteos', 'Pés na plataforma na largura dos ombros, desça controlando e empurre sem estender totalmente os joelhos.'],
  ['Pernas', 'Cadeira extensora', 'https://youtu.be/nUp2D8v9rOk', 'máquina', 'iniciante', '—', 'Isola o quadríceps; estenda os joelhos e segure 1s no topo.'],
  ['Pernas', 'Cadeira flexora', 'https://youtu.be/wbAJsXU4D2M', 'máquina', 'iniciante', 'Panturrilha', 'Isola o posterior de coxa; flexione os joelhos trazendo os calcanhares.'],
  ['Pernas', 'Stiff com barra', 'https://youtu.be/y9TCI_1LNM0', 'barra', 'intermediario', 'Glúteo, lombar', 'Joelhos semi-rígidos, desça a barra rente às pernas sentindo o posterior.'],
  ['Pernas', 'Afundo (lunges)', 'https://youtu.be/V1LGK717aVU', 'peso corporal', 'iniciante', 'Glúteo', 'Passo à frente, desça o joelho de trás em direção ao chão.'],
  ['Pernas', 'Afundo com halteres', 'https://youtu.be/UlvG0f27fPo', 'halter', 'intermediario', 'Glúteos', 'Halteres ao lado do corpo, passo à frente, desça com o tronco ereto e suba empurrando com a perna da frente.'],
  ['Pernas', 'Afundo no smith machine', 'https://youtu.be/ggmOe2eerD4', 'máquina', 'intermediario', 'Glúteos', 'Na barra guiada, um passo à frente, desça controlando o joelho de trás e suba empurrando com a perna da frente.'],
  ['Pernas', 'Agachamento goblet', 'https://youtu.be/ge1vdJRP0UA', 'halter', 'iniciante', 'Glúteo, core', 'Segure um haltere junto ao peito e agache — ótimo para aprender o padrão.'],
  ['Pernas', 'Agachamento búlgaro', 'https://youtu.be/IL4ebT8L1aQ', 'halter', 'intermediario', 'Glúteo', 'Pé de trás elevado no banco; unilateral, alto estímulo.'],
  ['Pernas', 'Agachamento frontal', 'https://youtu.be/wp0jMHgKGi8', 'barra', 'avancado', 'Glúteo, core', 'Barra apoiada à frente dos ombros; mantenha cotovelos altos e tronco firme.'],
  ['Pernas', 'Agachamento no smith', 'https://youtu.be/tOWN42yNcqg', 'máquina', 'iniciante', 'Glúteo, core', 'Posicione os pés de modo que a barra permaneça alinhada ao centro do apoio.'],
  ['Pernas', 'Agachamento no hack', 'https://youtu.be/Bkb7JjFWchQ', 'máquina', 'iniciante', 'Glúteo', 'Mantenha costas apoiadas e joelhos acompanhando a direção dos pés.'],
  ['Pernas', 'Passada com halteres', 'https://youtu.be/2bJnGeIkcIA', 'halter', 'intermediario', 'Glúteo, core', 'Caminhe com passos controlados, mantendo o joelho alinhado ao pé.'],
  ['Pernas', 'Avanço com halteres', 'https://youtu.be/LCXGqMBlKHs', 'halter', 'intermediario', 'Glúteo, core', 'Dê o passo, desça verticalmente e retorne à posição inicial.'],
  ['Pernas', 'Mesa flexora', 'https://youtu.be/3OBeC9mbJ18', 'máquina', 'iniciante', 'Panturrilha', 'Deitado, flexione os joelhos levando os calcanhares em direção aos glúteos.'],
  ['Pernas', 'Flexor vertical', 'https://youtu.be/uO7JvlaxXAk', 'máquina', 'iniciante', 'Glúteo', 'Apoie o corpo e flexione uma perna por vez, sem girar o quadril.'],
  ['Pernas', 'Cadeira adutora', 'https://youtu.be/eEuLZSzLNtM', 'máquina', 'iniciante', '—', 'Aproxime as pernas contra a resistência sem bater os pesos no retorno.'],
  ['Glúteos', 'Elevação pélvica com barra', 'https://youtu.be/YQfxtZm41eE', 'barra', 'intermediario', 'Posterior de coxa', 'Ombros no banco, barra no quadril, eleve até o corpo ficar reto.'],
  ['Glúteos', 'Abdução no cabo', 'https://youtu.be/jYnZvayVU5Q', 'polia', 'iniciante', '—', 'Tornozeleira no cabo, afaste a perna lateralmente.'],
  ['Glúteos', 'Agachamento sumô', 'https://youtu.be/v9lusLVdfAQ', 'halter', 'iniciante', 'Adutor, quadríceps', 'Pés bem afastados e apontados para fora, desça mantendo o tronco ereto.'],
  ['Glúteos', 'Coice na polia (kickback)', 'https://www.youtube.com/shorts/6bBsUzpRFYo', 'polia', 'iniciante', 'Posterior de coxa', 'Estenda o quadril levando a perna para trás.'],
  ['Glúteos', 'Abdução com elástico', '', 'elástico', 'iniciante', '—', 'Elástico acima dos joelhos, afaste as pernas — ativa glúteo médio.'],
  ['Glúteos', 'Quatro apoios com joelho flexionado', 'https://youtu.be/7UqPEd6ra8s', 'peso corporal', 'iniciante', 'Posterior de coxa', 'Em quatro apoios, eleve uma perna mantendo o joelho flexionado e o quadril estável.'],
  ['Glúteos', 'Glúteo na máquina', 'https://youtu.be/S9ucvw5GStg', 'máquina', 'iniciante', 'Posterior de coxa', 'Ajuste os apoios e estenda o quadril sem compensar com a lombar.'],
  ['Glúteos', 'Cadeira abdutora', 'https://youtu.be/B0v4O17DDsk', 'máquina', 'iniciante', '—', 'Afaste os joelhos contra a resistência e retorne de forma controlada.'],
  ['Panturrilhas', 'Panturrilha em pé', 'https://youtu.be/IC9sJ-k_rGo', 'máquina', 'iniciante', '—', 'Use amplitude confortável, suba na ponta dos pés e controle a descida.'],
  ['Panturrilhas', 'Panturrilha sentado', 'https://youtu.be/JBX-eqxcvos', 'máquina', 'iniciante', '—', 'Mantenha a carga apoiada sobre as coxas e eleve os calcanhares.'],
  ['Panturrilhas', 'Panturrilha no leg press', 'https://www.youtube.com/shorts/uKC7rx8Zfkg', 'máquina', 'intermediario', '—', 'Apoie apenas a parte anterior dos pés e mova a plataforma pelos tornozelos.'],
  ['Panturrilhas', 'Panturrilha no leg press horizontal', 'https://youtu.be/GuvhCW9kqTA', 'máquina', 'iniciante', '—', 'Apoie só a ponta dos pés na plataforma e mova pelos tornozelos, com os joelhos quase estendidos.'],
  ['Abdômen', 'Abdominal crunch', 'https://youtu.be/1KR5m7IfdIc', 'peso corporal', 'iniciante', '—', 'Eleve o tronco contraindo o abdômen, sem puxar o pescoço.'],
  ['Abdômen', 'Prancha isométrica', 'https://youtu.be/wX0lzNFbP7k', 'peso corporal', 'iniciante', 'Lombar, ombro', 'Antebraços no chão, corpo reto; segure sem deixar o quadril cair.'],
  ['Abdômen', 'Russian twist', 'https://www.youtube.com/shorts/8hnozF9z1_U', 'peso corporal', 'intermediario', 'Oblíquos', 'Sentado com o tronco inclinado, gire de um lado ao outro.'],
  ['Abdômen', 'Elevação de pernas', 'https://youtu.be/Drdp1_Dc7Ss', 'peso corporal', 'intermediario', 'Flexor do quadril', 'Deitado ou pendurado, eleve as pernas controlando a descida.'],
  ['Abdômen', 'Abdominal na polia (crunch cabo)', 'https://youtu.be/I64bjVbs7XI', 'polia', 'intermediario', '—', 'Ajoelhado, flexione o tronco puxando a corda.'],
  ['Abdômen', 'Abdominal oblíquo', 'https://youtu.be/HO693873yRo', 'peso corporal', 'iniciante', '—', 'Flexione ou gire o tronco com controle, sem puxar a cabeça.'],
  ['Abdômen', 'Extensão lombar', 'https://youtu.be/kLcjscPyLqI', 'peso corporal', 'intermediario', 'Glúteo, posterior de coxa', 'No banco, desça o tronco com a coluna neutra e retorne até alinhar o corpo.'],
  ['Abdômen', 'Vácuo abdominal', 'https://youtu.be/Q-paRVwm2ys', 'peso corporal', 'intermediario', 'Transverso do abdômen', 'Expire, recolha o abdômen e sustente sem prender tensão no pescoço.'],
  ['Cardio', 'Esteira', '', 'máquina', 'iniciante', '—', 'Caminhada ou corrida; ajuste inclinação e velocidade ao objetivo.'],
  ['Cardio', 'Bicicleta ergométrica', '', 'máquina', 'iniciante', '—', 'Baixo impacto; boa para aquecimento ou trabalho aeróbico contínuo.'],
  ['Cardio', 'Polichinelo', '', 'peso corporal', 'iniciante', '—', 'Abra e feche pernas e braços em salto — aquecimento clássico.'],
  ['Cardio', 'Burpee', '', 'peso corporal', 'avancado', 'Corpo todo', 'Agache, prancha, flexão, salto — alta intensidade.'],
  ['Cardio', 'Pular corda', '', 'peso corporal', 'intermediario', 'Panturrilha', 'Saltos curtos e ritmados; excelente condicionamento.'],
  ['Cardio', 'Remo ergômetro', '', 'máquina', 'intermediario', 'Costas, pernas', 'Empurre com as pernas, puxe com as costas em sequência.'],
];

// Corrige o video_url de exercícios já seedados em produção antes desta
// mudança (2026-08-25) — a atualização do array acima sozinha não altera
// linhas que o seedBibliotecaExercicios() já inseriu em execuções passadas
// (ele só faz INSERT quando a linha ainda não existe). Reaproveita o
// próprio BIBLIOTECA_SEED como fonte, então não duplica os 88 links em
// outro lugar — troca o vídeo genérico do Leandro Twin (que repetia o
// mesmo vídeo em vários exercícios diferentes) por um vídeo individual e
// curto por exercício. Idempotente: rodar de novo não faz nada além de
// confirmar que já está certo.
// Nome comparável: sem acento, sem maiúsculas, sem espaços e pontuação. "Supino inclinado com Barra", "supino inclinado com
// barra" e "Legpress"/"Leg press" são o mesmo exercício e não podem virar dois itens na biblioteca.
function normNome(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
}

async function atualizarVideosBibliotecaExercicios() {
  let atualizados = 0;
  const existentes = (await db.execute({ sql: 'SELECT id, nome, video_url FROM exercicio_biblioteca', args: [] })).rows;
  for (const [, nome, videoUrl] of BIBLIOTECA_SEED) {
    if (!videoUrl) continue;
    for (const e of existentes.filter((x) => normNome(x.nome) === normNome(nome))) {
      if (String(e.video_url || '') === videoUrl) continue;
      // eslint-disable-next-line no-await-in-loop
      const result = await db.execute({ sql: 'UPDATE exercicio_biblioteca SET video_url = ? WHERE id = ?', args: [videoUrl, e.id] });
      atualizados += result.rowsAffected || 0;
    }
  }
  return atualizados;
}

// Nome para detectar o MESMO exercício escrito de formas parecidas: sem acento/maiúscula, plural e singular iguais
// ("halter"/"halteres"), sem palavras de ligação ("com", "na", "no"...) e sem ordem de espaços/pontuação.
const PALAVRAS_DE_LIGACAO = new Set(['com', 'de', 'da', 'do', 'na', 'no', 'em', 'e', 'a', 'o', 'para']);
function normNomeFlex(t) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((w) => w && !PALAVRAS_DE_LIGACAO.has(w))
    .map((w) => (w.length > 4 && w.endsWith('es') ? w.slice(0, -2) : (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)))
    .join('');
}

// Une exercícios repetidos da biblioteca (mesmo grupo, nome parecido: "Desenvolvimento com halter" e "...com halteres",
// ou o mesmo nome duas vezes). Fica UM: o que tem o nome exato da lista do sistema; senão o que tem vídeo do canal; senão o
// mais antigo. Ele recebe o vídeo do canal (se algum tinha) e os campos que faltavam; fichas e modelos que apontavam para os
// outros passam para o que ficou, e os outros são apagados.
async function unificarDuplicadosDoCanal() {
  const canal = new Set([...VIDEOS_DO_CANAL, ...VIDEOS_DO_CANAL_LEVA3, ...VIDEOS_DO_CANAL_LEVA4]);
  const nomesDoSistema = new Set(BIBLIOTECA_SEED.map((r) => r[1]));
  const linhas = (await db.execute({ sql: 'SELECT rowid AS ordem, id, grupo_muscular, nome, video_url, imagem_url, equipamento, dificuldade, musculos_secundarios, instrucoes FROM exercicio_biblioteca ORDER BY rowid', args: [] })).rows;
  const grupos = new Map();
  for (const l of linhas) {
    const k = `${normNome(l.grupo_muscular)}|${normNomeFlex(l.nome)}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(l);
  }
  let unidos = 0;
  for (const itens of grupos.values()) {
    if (itens.length < 2) continue;
    const pontuacao = (i) => (nomesDoSistema.has(i.nome) ? 2 : 0) + (canal.has(idYoutube(i.video_url)) ? 1 : 0);
    const ordenados = [...itens].sort((x, y) => pontuacao(y) - pontuacao(x) || x.ordem - y.ordem);
    const fica = ordenados[0];
    const doCanal = itens.filter((i) => canal.has(idYoutube(i.video_url))).pop();
    const video = doCanal ? doCanal.video_url : (fica.video_url || itens.find((i) => i.video_url)?.video_url || null);
    const pega = (campo) => fica[campo] || itens.find((i) => i[campo])?.[campo] || null;
    for (const dup of itens.filter((i) => i.id !== fica.id)) {
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: 'UPDATE treino_exercicios SET biblioteca_id = ? WHERE biblioteca_id = ?', args: [fica.id, dup.id] });
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: 'UPDATE treino_template_exercicios SET biblioteca_id = ? WHERE biblioteca_id = ?', args: [fica.id, dup.id] });
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: 'DELETE FROM exercicio_biblioteca WHERE id = ?', args: [dup.id] });
      unidos += 1;
    }
    // eslint-disable-next-line no-await-in-loop
    await db.execute({
      sql: `UPDATE exercicio_biblioteca SET video_url = ?, imagem_url = ${doCanal ? 'NULL' : 'COALESCE(imagem_url, ?)'},
              equipamento = ?, dificuldade = ?, musculos_secundarios = ?, instrucoes = ? WHERE id = ?`,
      args: doCanal
        ? [video, pega('equipamento'), pega('dificuldade'), pega('musculos_secundarios'), pega('instrucoes'), fica.id]
        : [video, pega('imagem_url'), pega('equipamento'), pega('dificuldade'), pega('musculos_secundarios'), pega('instrucoes'), fica.id],
    });
  }
  return unidos;
}

// 2026-08-27: achado ao investigar "os vídeos novos não aparecem pro aluno"
// — atualizarVideosBibliotecaExercicios() acima só corrige a BIBLIOTECA
// (exercicio_biblioteca), que é só o catálogo de onde o professor escolhe.
// Quando um exercício é adicionado a uma ficha de treino, o video_url é
// COPIADO pra treino_exercicios naquele momento (ver herdarMidiaDaBiblioteca
// em treinos.routes.js) — não fica referenciado ao vivo. Então toda ficha
// montada ANTES da troca de vídeos continuava com a cópia antiga do Leandro
// Twin, com o mesmo bug de origem (vários exercícios diferentes
// compartilhando o mesmo vídeo de compilação, ex.: 4 variações de
// agachamento todas com o vídeo zgk71dUUt0Y).
//
// Corrige só as linhas que ainda têm um vídeo antigo CONHECIDO (a lista
// abaixo é exatamente o conjunto de URLs do Leandro Twin substituídas em
// 2026-08-25) E que têm biblioteca_id preenchido (pra saber com certeza qual
// é o vídeo novo correto, via JOIN) — nunca toca num video_url que um
// professor tenha trocado manualmente depois (esse já não está mais nessa
// lista de "antigos conhecidos", então passa batido).
const VIDEOS_LEANDRO_TWIN_ANTIGOS = new Set([
  'https://youtu.be/EZMYCLKuGow', 'https://youtu.be/WP1VLAt8hbM', 'https://youtu.be/uDMmccuPVPQ',
  'https://youtu.be/jqTlJt3JXzQ', 'https://youtu.be/dHgoYiCraCw', 'https://youtu.be/FzCnfD0gOXo',
  'https://youtu.be/J2g6qPBJfqo', 'https://youtu.be/uy9Xk3SVrms', 'https://youtu.be/-KaMXMMIVrU',
  'https://youtu.be/pJM_rHhluK8', 'https://youtu.be/TfxJMertfsw', 'https://youtu.be/m4h4jT9patY',
  'https://youtu.be/HpWWreyaBN0', 'https://youtu.be/thg6cGXSlvY', 'https://youtu.be/v6-QIOY0nW0',
  'https://youtu.be/50AkPBZwACQ', 'https://youtu.be/QyvIEdEHzHc', 'https://youtu.be/EuQAfhXBEvs',
  'https://youtu.be/IwWvZ0rlNXs', 'https://youtu.be/NxSuojHZa8k', 'https://youtu.be/5HDkxzxe400',
  'https://youtu.be/sKPJdvVvHuI', 'https://youtu.be/_ZQhDiONpZA', 'https://youtu.be/AevNFIX7lV4',
  'https://youtu.be/vN9_Bw_yZGA', 'https://youtu.be/RhGjwIUe16E', 'https://youtu.be/tm0IywBhIYM',
  'https://youtu.be/Q8TqfD8E7BU', 'https://youtu.be/S1HAcTVQVYE', 'https://youtu.be/0qkQy8V2FC0',
  'https://youtu.be/zpTK6eihdSA', 'https://youtu.be/EEpvOQAAtRo', 'https://youtu.be/dTqDKC0D6P4',
  'https://youtu.be/zznCYBVZOVA', 'https://youtu.be/TCVj8cliLNo', 'https://youtu.be/YJ4kGE3eemY',
  'https://youtu.be/PyKv23F-fVM', 'https://youtu.be/LJz40nTE_sI', 'https://youtu.be/ZiemT4r4DcU',
  'https://youtu.be/nTTTjbA0TSU', 'https://youtu.be/3PDPiCoWF-Y', 'https://youtu.be/Kx8rg0MJX_c',
  'https://youtu.be/jbSr9CzJPmA', 'https://youtu.be/XVlGHmeISEQ', 'https://youtu.be/zgk71dUUt0Y',
  'https://youtu.be/nY8UsiAqwds', 'https://youtu.be/el3oHblB5DM', 'https://youtu.be/Zss6E3VU6X0',
  'https://youtu.be/u1E3_u2gJYE', 'https://youtu.be/Umzor-_g-tQ', 'https://youtu.be/IGf9fR4Y7Iw',
  'https://youtu.be/syfDrU220FU', 'https://youtu.be/sQ5RjbpPirY', 'https://youtu.be/XBJtM2phDDM',
  'https://youtu.be/2-ULaRrQa7c', 'https://youtu.be/KomsEmm5oxA', 'https://youtu.be/Wf602gn_9zU',
  'https://youtu.be/ptK0azwOXwM', 'https://youtu.be/JdHbXlggr6Q', 'https://youtu.be/O6Cmxez6D0k',
  'https://youtu.be/e4RuZ1NVYqA', 'https://youtu.be/JhodVO0l1vw', 'https://youtu.be/e2gmqTG1OgQ',
  'https://youtu.be/824pMjvGXgc', 'https://youtu.be/jMWs_p-W9gY', 'https://youtu.be/wCXvfH_-BLg',
  'https://youtu.be/7YxVRiATugo', 'https://youtu.be/qNRqGqESAWU', 'https://youtu.be/Smr8ipkN5A0',
  'https://youtu.be/ixJcUH8AlL8', 'https://youtu.be/z0rx9swRDR0', 'https://youtu.be/qvdiga5sQvQ',
]);

// 2026-11-12: vídeos próprios do canal da academia (@Rjunior_lima) substituíram os da lista abaixo.
// Fichas e modelos que copiaram o vídeo antigo passam a usar o novo (só quando ainda estão com o antigo).
const VIDEOS_SUBSTITUIDOS_PELO_CANAL = ['https://youtu.be/V1BZ1_0oxe4', 'https://youtu.be/jannLx4RxKo', 'https://youtu.be/eufDL9MmF8A', 'https://youtu.be/yopIHJ-jr3w', 'https://youtu.be/nAqWZprW4yY', 'https://youtu.be/1-xCKLVxqqg', 'https://youtu.be/TTvOm65EKnA', 'https://youtu.be/X12n32mNBp8', 'https://youtu.be/GjKnc5UJwzo', 'https://youtu.be/M-DTY40JG9M', 'https://www.youtube.com/shorts/hISzOeaSUBI', 'https://youtu.be/rM6SDUdl9fs', 'https://www.youtube.com/watch?v=QiqUXcz2iyA', 'https://youtu.be/BHfY5-jGNDA', 'https://youtu.be/lQo21In1LZs', 'https://youtu.be/uCT5wfQIQpk', 'https://youtu.be/FM2Butrvejo', 'https://youtu.be/LmZDCe78Pb0', 'https://youtu.be/50qHGus1TZk', 'https://youtu.be/mphx1zpnyT0', 'https://youtu.be/waAxlYvtCcI', 'https://youtu.be/exLCpU7mT3g', 'https://youtu.be/e0_xHkXw350', 'https://youtu.be/UqsUaoE3SSs', 'https://www.youtube.com/watch?v=pCPyqW60Wuk', 'https://www.youtube.com/watch?v=k1gMi4IZZEA', 'https://www.youtube.com/shorts/eBT3llJhxU8', 'https://www.youtube.com/watch?v=a5XwjsD3AOI', 'https://www.youtube.com/watch?v=E3aha5zhlc0', 'https://www.youtube.com/watch?v=QUcXXwxa6hE', 'https://www.youtube.com/watch?v=o90Pm6qTeNI', 'https://www.youtube.com/watch?v=JE3XUqMyHXo', 'https://www.youtube.com/watch?v=JcaEfoMFlW8', 'https://www.youtube.com/watch?v=f8AVh4VBbos', 'https://www.youtube.com/watch?v=25XTUWnt_R4'];

async function atualizarVideosTreinosExistentes() {
  const antigos = [...new Set([...VIDEOS_LEANDRO_TWIN_ANTIGOS, ...VIDEOS_SUBSTITUIDOS_PELO_CANAL])];
  const placeholders = antigos.map(() => '?').join(', ');
  let total = 0;
  // Fichas dos alunos e modelos de treino guardam uma cópia do vídeo da biblioteca.
  for (const tabela of ['treino_exercicios', 'treino_template_exercicios']) {
    // eslint-disable-next-line no-await-in-loop
    const result = await db.execute({
      sql: `UPDATE ${tabela}
            SET video_url = (SELECT eb.video_url FROM exercicio_biblioteca eb WHERE eb.id = ${tabela}.biblioteca_id)
            WHERE biblioteca_id IS NOT NULL AND video_url IN (${placeholders})`,
      args: antigos,
    });
    total += result.rowsAffected || 0;
  }
  return total;
}

// 2026-11-13: quando o vídeo de um exercício foi trocado, a capa guardada continuava sendo a miniatura do vídeo
// ANTIGO do YouTube. Limpa só a imagem que é miniatura do YouTube de OUTRO vídeo (id diferente do vídeo atual):
// imagem própria (arquivo, foto enviada) nunca é tocada. Sem imagem, o portal usa a capa do vídeo atual.
function idYoutube(url) {
  const m = String(url || '').match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : null;
}
async function limparMiniaturasDeVideosAntigos() {
  let limpas = 0;
  for (const tabela of ['exercicio_biblioteca', 'treino_exercicios', 'treino_template_exercicios']) {
    // eslint-disable-next-line no-await-in-loop
    const r = await db.execute({
      sql: `SELECT id, video_url, imagem_url FROM ${tabela} WHERE imagem_url IS NOT NULL AND (imagem_url LIKE '%ytimg.com%' OR imagem_url LIKE '%img.youtube.com%')`,
      args: [],
    });
    for (const l of r.rows) {
      const idVideo = idYoutube(l.video_url);
      const m = String(l.imagem_url).match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,})\//);
      if (!idVideo || !m || m[1] === idVideo) continue;
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: `UPDATE ${tabela} SET imagem_url = NULL WHERE id = ?`, args: [l.id] });
      limpas += 1;
    }
  }
  return limpas;
}

// 2026-11-13, pedido do dono: nos exercícios com vídeo do canal @Rjunior_lima, a imagem guardada (inclusive foto enviada)
// é apagada UMA vez, porque a capa do próprio vídeo no YouTube é melhor. Roda só uma vez (marca em configuracoes):
// uma imagem colocada depois (ex.: o 1º quadro do vídeo) não é mais tocada.
const VIDEOS_DO_CANAL_LEVA4 = new Set(['cZZt37KbaCw', 'TVnj2ytJeS0', 'iY5A3BHzVPc', 'D6MwBvZg5_M', 'V9j1P1whnAs', 'FffHzhBhCH0', 'EcQ1bbA8CYk']); // 4ª leva (dorsal)
const VIDEOS_DO_CANAL_LEVA3 = new Set(['kv4n8GlEO5A', 'o2_r6ls0f28', '7-D5IRnR85Q', 'tA6YPnouT-A', 'iXQYdp6VJng', 'NhURnlZHNhQ', 'Ae7h9tzL3hU', '-H_RvylY91E', 'DQ5H0WIVUd8']); // 3ª leva (peitoral)
const VIDEOS_DO_CANAL = new Set(['eiRnO9t-oEw', 'uSvluHlEHHQ', 'kLK5JoItOow', '42a2IZARYDk', 'XL5nvBgOOoQ', 'CExZraPxux8', 'oI8knuRet0U', 'AaOKJaQfNIc', 'JrdXjnUqhsQ', 'InXSmmeY9BE', 'TZrrBsm9CDo', 'sFgwEsJ7rDE', 'x3HQ62nOO1g', 'v-7dy0NiRts', 'v9lusLVdfAQ', 'qHPPFJnSgTo', 'iRfHplWT4ZQ', 'AWAhShvDxTk', 'y9TCI_1LNM0', 'Bkb7JjFWchQ', 'tOWN42yNcqg', 'ggmOe2eerD4', 'V1LGK717aVU', '3OBeC9mbJ18', 'B0v4O17DDsk', 'eEuLZSzLNtM', 'KfuUZw-MxaE', 'nUp2D8v9rOk', 'wbAJsXU4D2M', 'JBX-eqxcvos', 'GuvhCW9kqTA', 'UlvG0f27fPo', 'tkXXCdIO6jc']);
async function limparImagensDosVideosDoCanal(chave = 'migracao_limpar_imagens_canal_v1', ids = VIDEOS_DO_CANAL) {
  const feita = await db.execute({ sql: 'SELECT 1 FROM configuracoes WHERE chave = ?', args: [chave] });
  if (feita.rows.length) return 0;
  let limpas = 0;
  for (const tabela of ['exercicio_biblioteca', 'treino_exercicios', 'treino_template_exercicios']) {
    // eslint-disable-next-line no-await-in-loop
    const r = await db.execute({ sql: `SELECT id, video_url FROM ${tabela} WHERE imagem_url IS NOT NULL AND imagem_url != ''`, args: [] });
    for (const l of r.rows) {
      if (!ids.has(idYoutube(l.video_url))) continue;
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: `UPDATE ${tabela} SET imagem_url = NULL WHERE id = ?`, args: [l.id] });
      limpas += 1;
    }
  }
  await db.execute({ sql: "INSERT INTO configuracoes (chave, valor) VALUES (?, datetime('now')) ON CONFLICT(chave) DO NOTHING", args: [chave] });
  return limpas;
}

// 2026-11-13, pedido do dono: os treinos JÁ EXISTENTES (fichas dos alunos e modelos salvos) passam a usar o vídeo atual da
// biblioteca nos exercícios que têm vídeo do canal @Rjunior_lima. A cópia do vídeo é trocada (mesmo que tenha sido colocada à
// mão) e a capa antiga é apagada. Também casa por NOME os exercícios sem vínculo com a biblioteca. Roda UMA vez (configuracoes).
async function sincronizarVideosDoCanalNosTreinos(chave = 'migracao_sync_videos_canal_treinos_v1', ids = VIDEOS_DO_CANAL) {
  const feita = await db.execute({ sql: 'SELECT 1 FROM configuracoes WHERE chave = ?', args: [chave] });
  if (feita.rows.length) return 0;
  const norm = normNome;
  const lib = (await db.execute({ sql: "SELECT id, nome, video_url FROM exercicio_biblioteca WHERE video_url IS NOT NULL AND video_url != ''", args: [] })).rows
    .filter((l) => ids.has(idYoutube(l.video_url)));
  let n = 0;
  for (const tabela of ['treino_exercicios', 'treino_template_exercicios']) {
    // eslint-disable-next-line no-await-in-loop
    const linhas = (await db.execute({ sql: `SELECT id, exercicio, biblioteca_id, video_url FROM ${tabela}`, args: [] })).rows;
    for (const l of linhas) {
      let alvo = l.biblioteca_id ? lib.find((x) => x.id === l.biblioteca_id) : null;
      if (!alvo && !l.biblioteca_id) alvo = lib.find((x) => norm(x.nome) === norm(l.exercicio));
      if (!alvo || String(l.video_url || '') === String(alvo.video_url)) continue;
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: `UPDATE ${tabela} SET video_url = ?, imagem_url = NULL, biblioteca_id = ? WHERE id = ?`, args: [alvo.video_url, alvo.id, l.id] });
      n += 1;
    }
  }
  await db.execute({ sql: "INSERT INTO configuracoes (chave, valor) VALUES (?, datetime('now')) ON CONFLICT(chave) DO NOTHING", args: [chave] });
  return n;
}

async function seedBibliotecaExercicios() {
  let criados = 0;
  const nomesExistentes = new Set((await db.execute({ sql: 'SELECT nome FROM exercicio_biblioteca', args: [] })).rows.map((r) => normNome(r.nome)));
  for (const [grupoMuscular, nome, videoUrl, equipamento, dificuldade, musculosSecundarios, instrucoes] of BIBLIOTECA_SEED) {
    // Já existe com o mesmo nome (ignorando maiúscula, acento e espaço)? então não cria de novo.
    if (nomesExistentes.has(normNome(nome))) continue;
    nomesExistentes.add(normNome(nome));

    // eslint-disable-next-line no-await-in-loop
    await db.execute({
      sql: `INSERT INTO exercicio_biblioteca
              (id, grupo_muscular, nome, video_url, equipamento, dificuldade, musculos_secundarios, instrucoes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [uuid(), grupoMuscular, nome, videoUrl || null, equipamento || null, dificuldade || null, musculosSecundarios || null, instrucoes || null],
    });
    criados += 1;
  }
  return criados;
}

// Corrige registros antigos de acessos_catraca gravados em formato ISO
// ("...T...Z", de `new Date().toISOString()`) em vez do formato do SQLite
// ("AAAA-MM-DD HH:MM:SS", de `datetime('now')`) — bug que fazia acessos por
// biometria da catraca (repassados em lote pelo agente local) aparecerem
// como "mais recentes" que acessos por facial/QR do mesmo dia na tela de
// Últimos Acessos, mesmo quando o facial foi depois de verdade (comparação
// de texto: 'T' é "maior" que espaço). Ver src/utils/data.js e
// acessoTerminal.service.js (2026-07-21) pro fix que evita gravar mais linha
// assim daqui pra frente — isto aqui só arruma o que já ficou torto.
// Idempotente: depois de rodar uma vez não sobra nenhuma linha com 'T' na
// posição certa, então roda de novo sem fazer nada.
async function corrigirFormatoDatasAcessosAntigos() {
  const result = await db.execute(
    `UPDATE acessos_catraca
     SET criado_em = substr(criado_em, 1, 10) || ' ' || substr(criado_em, 12, 8)
     WHERE criado_em LIKE '____-__-__T__:__:__%'`,
  );
  return result.rowsAffected || 0;
}

// 2026-11-13: padroniza os MODELOS de treino salvos: 3 séries de 12 ou 15 repetições viram "3x10".
// "3xM" e qualquer outro formato ficam como estão. Roda UMA vez (marca em configuracoes), para não desfazer
// edições futuras. Não mexe nas fichas já entregues aos alunos (treino_exercicios).
async function padronizarSeriesModelos() {
  const chave = 'migracao_series_modelos_3x10';
  const feita = await db.execute({ sql: 'SELECT 1 FROM configuracoes WHERE chave = ?', args: [chave] });
  if (feita.rows.length) return 0;
  const linhas = await db.execute({ sql: 'SELECT id, series FROM treino_template_exercicios WHERE series IS NOT NULL', args: [] });
  let alteradas = 0;
  for (const l of linhas.rows) {
    if (/^\s*3\s*[xX\u00d7]\s*(12|15)\s*$/.test(String(l.series))) {
      // eslint-disable-next-line no-await-in-loop
      await db.execute({ sql: 'UPDATE treino_template_exercicios SET series = ? WHERE id = ?', args: ['3x10', l.id] });
      alteradas += 1;
    }
  }
  await db.execute({ sql: "INSERT INTO configuracoes (chave, valor) VALUES (?, datetime('now')) ON CONFLICT(chave) DO NOTHING", args: [chave] });
  return alteradas;
}

async function migrate() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');

  const statements = dividirStatementsSQL(schema);

  // Índices (CREATE INDEX/CREATE UNIQUE INDEX) rodam DEPOIS dos ALTER TABLE
  // abaixo, de propósito: em bancos já existentes a tabela já existe (o
  // CREATE TABLE IF NOT EXISTS correspondente é ignorado), então um índice
  // sobre uma coluna nova (ex.: codigo_acesso) só pode ser criado depois que
  // o ALTER TABLE ADD COLUMN já rodou — senão dá "no such column".
  const statementsTabelas = statements.filter((s) => !/^CREATE (UNIQUE )?INDEX/i.test(s));
  const statementsIndices = statements.filter((s) => /^CREATE (UNIQUE )?INDEX/i.test(s));

  for (const statement of statementsTabelas) {
    await db.execute(statement);
  }

  let aplicadas = 0;
  for (const alteracao of ALTERACOES_INCREMENTAIS) {
    try {
      await db.execute(alteracao);
      aplicadas += 1;
    } catch (err) {
      if (!/duplicate column name/i.test(err.message)) throw err;
    }
  }

  for (const statement of statementsIndices) {
    await db.execute(statement);
  }

  await require('../services/anamnese.service').garantirTabelas(); // periodização do treino (fases + progressão) e anamnese do aluno
  await require('../services/anamnese.service').garantirTemplateAnamnese(); // modelo de mensagem "Anamnese pelo Portal do Aluno"
  const templatesSeedCriados = await seedMensagensTemplates();
  const bibliotecaSeedCriados = await seedBibliotecaExercicios();
  const acessosCorrigidos = await corrigirFormatoDatasAcessosAntigos();
  const videosAtualizados = await atualizarVideosBibliotecaExercicios();
  const duplicadosUnidos = await unificarDuplicadosDoCanal();
  if (duplicadosUnidos) console.log(`Exercícios duplicados unidos na biblioteca: ${duplicadosUnidos}`);
  const videosTreinosAtualizados = await atualizarVideosTreinosExistentes();
  const miniaturasLimpas = await limparMiniaturasDeVideosAntigos();
  if (miniaturasLimpas) console.log(`Miniaturas de vídeos antigos removidas: ${miniaturasLimpas}`);
  // Assinaturas já ativas cuja conta futura ainda mostra o valor antigo do plano: passa a mostrar o valor da assinatura.
  await db.execute(`UPDATE cobrancas SET valor_centavos = (SELECT s.valor_centavos FROM assinaturas_mp s WHERE s.cobranca_inicial_id = cobrancas.id AND s.status = 'authorized' LIMIT 1)
                    WHERE status = 'pendente' AND vencimento > date('now')
                      AND id IN (SELECT cobranca_inicial_id FROM assinaturas_mp WHERE status = 'authorized' AND cobranca_inicial_id IS NOT NULL)`).catch(() => {});
  // A avaliação do combo não gera conta à parte (a cobrança é a da recorrência): remove as de R$ 0,00 criadas por engano.
  await db.execute(`DELETE FROM cobrancas WHERE provedor = 'assinatura_mp' AND valor_centavos = 0 AND status = 'pago' AND descricao LIKE 'Serviço - %(incluída na assinatura)'`).catch(() => {});
  const imagensDoCanalLimpas = (await limparImagensDosVideosDoCanal()) + (await limparImagensDosVideosDoCanal('migracao_limpar_imagens_canal_leva3', VIDEOS_DO_CANAL_LEVA3)) + (await limparImagensDosVideosDoCanal('migracao_limpar_imagens_canal_leva4', VIDEOS_DO_CANAL_LEVA4));
  if (imagensDoCanalLimpas) console.log(`Imagens apagadas de exercícios com vídeo do canal: ${imagensDoCanalLimpas}`);
  const treinosSincronizados = (await sincronizarVideosDoCanalNosTreinos()) + (await sincronizarVideosDoCanalNosTreinos('migracao_sync_videos_canal_treinos_leva3', VIDEOS_DO_CANAL_LEVA3)) + (await sincronizarVideosDoCanalNosTreinos('migracao_sync_videos_canal_treinos_v4_todos', new Set([...VIDEOS_DO_CANAL, ...VIDEOS_DO_CANAL_LEVA3]))) + (await sincronizarVideosDoCanalNosTreinos('migracao_sync_videos_canal_treinos_leva4', VIDEOS_DO_CANAL_LEVA4));
  if (treinosSincronizados) console.log(`Exercícios de treinos atualizados com o vídeo do canal: ${treinosSincronizados}`);
  const seriesPadronizadas = await padronizarSeriesModelos();
  if (seriesPadronizadas) console.log(`Modelos de treino ajustados para 3x10: ${seriesPadronizadas}`);

  console.log(`Migração concluída: ${statements.length} statements de schema + ${aplicadas} alteração(ões) incremental(is) nova(s)${templatesSeedCriados ? ` + ${templatesSeedCriados} modelo(s) de mensagem novo(s) criado(s)` : ''}${bibliotecaSeedCriados ? ` + ${bibliotecaSeedCriados} exercício(s) novo(s) na biblioteca` : ''}${acessosCorrigidos ? ` + ${acessosCorrigidos} registro(s) de acesso com data corrigida` : ''}${videosAtualizados ? ` + ${videosAtualizados} vídeo(s) de exercício atualizado(s)` : ''}${videosTreinosAtualizados ? ` + ${videosTreinosAtualizados} vídeo(s) em fichas de treino já existentes atualizado(s)` : ''}.`);
}

migrate()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Erro ao migrar banco de dados:', err);
    process.exit(1);
  });
