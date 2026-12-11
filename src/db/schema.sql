-- Schema inicial do sistema de gestao de alunos
-- Compativel com SQLite / libSQL (Turso)

CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  usuario TEXT, -- nome de login alternativo ao e-mail (ex: sistemas sem e-mail) - unicidade garantida por indice abaixo
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'admin', -- admin | professor | recepcao
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS alunos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT,
  telefone TEXT,
  cpf TEXT,
  data_nascimento TEXT,
  foto_url TEXT,
  status TEXT NOT NULL DEFAULT 'ativo', -- ativo | inativo | trancado | inadimplente
  observacoes TEXT,
  biometria_id TEXT, -- referencia/ID do template biometrico cadastrado no leitor externo (catraca/app)
  codigo_acesso TEXT, -- codigo estavel para QR/"cartao de embarque" e fallback manual no totem
  face_descriptor TEXT, -- embedding facial (JSON, 128 floats do SFace/OpenCV Zoo, normalizado L2 — ver public/facial-sface.js) para reconhecimento facial recorrente no totem. Trocado de face-api.js em 2026-07-27 (ver scripts/zerar-face-descriptor-modelo-antigo.js) — os dois formatos NÃO são comparáveis entre si.
  treino_modo TEXT DEFAULT 'nativo', -- nativo | app_externo (ver tabela "treinos" mais abaixo)
  -- Categoria da pessoa (2026-07 — sistema de modalidades/perfis e visitantes,
  -- ver acessoTerminal.service.js e src/routes/terminal.routes.js). Chamamos
  -- de "categoria" (não "modalidade") pra não confundir com turmas.modalidade,
  -- que é outro conceito (tipo de aula). Valores: aluno | professor | visitante
  -- | colaborador | bolsista. colaborador e bolsista têm acesso livre (não
  -- dependem de mensalidade em dia) — ver CATEGORIA_ACESSO_LIVRE. visitante
  -- tem um período de acesso gratuito contado em DIAS corridos a partir da
  -- primeira liberação (configuracoes.chave = 'visitante_limite_dias', padrão
  -- 1 dia) — ver visitante_liberado_em logo abaixo. aluno e professor seguem a
  -- regra normal de mensalidade/status.
  categoria TEXT NOT NULL DEFAULT 'aluno',
  -- Preenchido só quando categoria = 'visitante' e o cadastro foi feito por um
  -- aluno indicando um amigo pelo totem (ver POST /api/terminal/auto-cadastro
  -- e o botão "Cadastrar visitante/amigo"). Usado tanto pro relatório de
  -- visitantes (quem indicou quem) quanto pro limite mensal de indicações por
  -- aluno (configuracoes.chave = 'indicacao_limite_mensal').
  indicado_por_aluno_id TEXT REFERENCES alunos(id) ON DELETE SET NULL,
  -- Data/hora (UTC, mesmo formato de criado_em) da PRIMEIRA liberação de
  -- acesso deste visitante (2026-07 — antes o limite era contado por número
  -- de acessos; agora é por dias corridos a partir desta data, ver
  -- acessoTerminal.service.js/verificarAutorizacaoAluno). NULL até a primeira
  -- liberação — nesse estado o visitante ainda está dentro do período
  -- gratuito, mesmo sem nunca ter entrado. Só se aplica a categoria='visitante'.
  visitante_liberado_em TEXT,
  -- Senha do portal remoto (2026-07): a partir do 1o acesso do aluno ao
  -- portal (GET /api/portal/aluno), ele passa a precisar de CPF + biometria_id
  -- (o mesmo codigo sequencial da catraca) pra entrar. Esta flag marca se
  -- esse codigo ja foi revelado pra ele alguma vez - antes disso, so o CPF
  -- basta (e o codigo e gerado/mostrado nesse momento, se ainda nao existir).
  -- Ver src/routes/portal.routes.js e acessoTerminal.service.js.
  portal_senha_revelada INTEGER NOT NULL DEFAULT 0,
  -- Identificador da PESSOA no Secullum Academia.Net (campo "Nº Identificador"
  -- na tela de Contas a Receber). NULL para alunos cadastrados direto aqui,
  -- nunca importados. Usado pela migracao pra decidir "ja existe, so
  -- atualiza" em vez de criar duplicata a cada nova tentativa de migracao.
  secullum_id TEXT,
  -- Preferência de notificação de vencimento pelo portal (2026-08-13, ver
  -- src/routes/portal.routes.js). NULL = nunca perguntado ainda (o portal
  -- mostra o convite de opt-in na próxima vez que o aluno acessar) — 0 =
  -- perguntado e recusou — 1 = perguntado e aceitou (ver webPush.service.js
  -- e o job de aviso de vencimento). Usar NULL como terceiro estado evita
  -- precisar de uma coluna "ja_perguntado" separada.
  notificar_vencimento INTEGER,
  -- Quantos dias antes do vencimento o aviso por push deve começar a chegar
  -- (só importa quando notificar_vencimento = 1). Padrão 3 pra bater com o
  -- mesmo limiar já usado no aviso visual da home do portal.
  notificar_vencimento_dias_antes INTEGER NOT NULL DEFAULT 3,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  -- Última modificação do cadastro (UTC, mesmo formato de criado_em). NULL =
  -- nunca modificado desde o cadastro. Preenchido pelas rotas de alunos.routes.js
  -- e pelo portal quando o aluno edita os próprios dados.
  atualizado_em TEXT
);

-- Anamnese / avaliacao de saude inicial (dado sensivel - ver LGPD no README)
CREATE TABLE IF NOT EXISTS anamneses (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  historico_saude TEXT,
  restricoes TEXT,
  peso_kg REAL,
  altura_cm REAL,
  observacoes_medicas TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Avaliacoes fisicas periodicas (historico de evolucao - peso, medidas, percentual de gordura)
CREATE TABLE IF NOT EXISTS avaliacoes_fisicas (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  data_avaliacao TEXT NOT NULL,
  idade INTEGER, -- calculada a partir da data de nascimento do aluno na data desta avaliacao (preenchida pelo front, nao recalculada aqui - guarda a idade de entao mesmo que a data de nascimento seja corrigida depois)
  peso_kg REAL,
  altura_cm REAL,
  percentual_gordura REAL,
  medida_cintura_cm REAL,
  medida_quadril_cm REAL,
  medida_peito_cm REAL,
  medida_braco_cm REAL,
  medida_coxa_cm REAL,
  medida_panturrilha_cm REAL,
  imc_atual REAL,
  imc_ideal REAL,
  iac REAL,
  massa_magra_kg REAL,
  perfil_morfologico TEXT, -- ex: grande | media | delgada
  dados_extras TEXT, -- JSON livre para valores secundarios (dobras cutaneas, classificacoes, achados de avaliacao etc.)
  objetivo TEXT,
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Passo a passo de cada avaliação física (2026-08-14) — criado
-- automaticamente sempre que um novo grupo de avaliação é registrado (ver
-- POST /api/alunos/:id/avaliacoes). "Avaliação criada" é o próprio
-- criado_em; os três passos seguintes são marcados manualmente pelo
-- professor. A avaliação MAIS RECENTE de um aluno (por data_avaliacao) que
-- já passou da cadência de 90 dias (mesmo limiar usado no portal, ver
-- portal.js/CADENCIA_AVALIACAO_DIAS) vira uma pendência de renovação — sem
-- precisar de coluna própria de "resolvida": assim que uma avaliação NOVA é
-- criada pro mesmo aluno, ela passa a ser a "mais recente" e a pendência
-- desaparece sozinha.
CREATE TABLE IF NOT EXISTS avaliacao_pipeline (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  data_avaliacao TEXT NOT NULL,
  etapa_realizada_em TEXT,
  etapa_prescrever_treino_em TEXT,
  -- Teste de força (2026-08-19): 4ª etapa do passo a passo, entre prescrever
  -- treino e confirmar treino aplicado. Só vira pendência a partir de
  -- TESTE_FORCA_DIAS_ESPERA dias depois de etapa_prescrever_treino_em (ver
  -- pendencias.routes.js) — antes disso o pipeline fica "esperando" sem
  -- incomodar o professor.
  etapa_teste_forca_em TEXT,
  etapa_treino_ok_em TEXT,
  -- Aviso automático (push) pro ALUNO de que a avaliação está vencendo, X
  -- dias antes de completar a cadência de 90 dias — ver
  -- src/jobs/avisoRenovacaoAvaliacao.js. Um envio só por pipeline, igual ao
  -- padrão de cobrancas.aviso_vencimento_enviado.
  aviso_renovacao_enviado INTEGER NOT NULL DEFAULT 0,
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_avaliacao_pipeline_aluno ON avaliacao_pipeline(aluno_id);

-- Perguntas configuraveis de anamnese (sim/nao ou texto curto), pensadas para
-- preenchimento rapido (inclusive futuramente no totem/autoatendimento).
CREATE TABLE IF NOT EXISTS anamnese_perguntas (
  id TEXT PRIMARY KEY,
  texto TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'sim_nao', -- sim_nao | texto
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS anamnese_respostas (
  id TEXT PRIMARY KEY,
  anamnese_id TEXT NOT NULL REFERENCES anamneses(id) ON DELETE CASCADE,
  pergunta_id TEXT NOT NULL REFERENCES anamnese_perguntas(id),
  resposta_sim_nao INTEGER, -- 1=sim, 0=nao, NULL se a pergunta for do tipo texto
  resposta_texto TEXT, -- usado quando tipo=texto, ou como complemento de uma resposta "sim"
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS planos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL, -- mensal | trimestral | semestral | anual | avulso | pacote_aulas
  valor_centavos INTEGER NOT NULL,
  duracao_dias INTEGER,
  aulas_incluidas INTEGER,
  ativo INTEGER NOT NULL DEFAULT 1,
  -- Desconto opcional por forma de pagamento (ex: "desconto pagamento em
  -- dinheiro"). desconto_tipo é NULL quando o plano não tem desconto.
  desconto_tipo TEXT, -- 'percentual' | 'valor' | NULL
  desconto_percentual REAL, -- preenchido só quando desconto_tipo = 'percentual'
  desconto_valor_centavos INTEGER, -- preenchido só quando desconto_tipo = 'valor'
  desconto_forma_pagamento TEXT, -- dinheiro | pix | cartao_credito | cartao_debito | transferencia | boleto | outro
  -- Identificador do "servico" no Secullum (tabela servicos.id). NULL para
  -- planos cadastrados direto aqui. Evita duplicar plano a cada nova
  -- tentativa de migracao.
  secullum_id TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Produtos e Serviços (2026-08-14) — catálogo separado de "planos" de
-- propósito: plano é a mensalidade/matrícula que CONTROLA acesso (mensalidade
-- em atraso bloqueia a catraca); produto/serviço é uma venda avulsa (ex.:
-- avaliação extra, pacote de massagem, suplemento) que gera cobrança em
-- Contas a Receber normalmente, mas NUNCA bloqueia acesso — a cobrança criada
-- pela venda (ver vendas_produtos_servicos abaixo) sempre tem matricula_id
-- NULL, e toda a lógica de bloqueio por atraso (verificarAutorizacaoAluno,
-- listarAutorizacoesBiometricas) já filtra "matricula_id IS NOT NULL" hoje —
-- então isso funciona sem precisar tocar em nenhuma regra de autorização.
CREATE TABLE IF NOT EXISTS produtos_servicos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'produto', -- produto | servico
  valor_centavos INTEGER NOT NULL,
  -- Só faz sentido pra tipo='servico' (ex.: pacote de 30 dias de personal).
  -- NULL = sem vencimento (típico de produto físico, comprado e pronto).
  duracao_dias INTEGER,
  -- Quando marcado (2026-08-19), vender este item também abre um pipeline de
  -- avaliação física (avaliacao_pipeline) pro aluno, com as mesmas etapas
  -- (realizada -> prescrever treino -> treino ok) que aparecem em Pendências
  -- — pensado pra itens tipo "Avaliação adipometria" venderem já disparando
  -- o passo a passo, em vez de só o lembrete simples de vencimento. Ver
  -- POST /api/produtos-servicos/vender.
  inicia_avaliacao_fisica INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Uma venda de um item do catálogo pra um aluno específico. Guarda o NOME
-- num snapshot próprio (nome_produto_servico) pra não mudar retroativamente
-- se o catálogo for editado depois. Quando data_vencimento passa e
-- pendencia_resolvida_em continua NULL, vira uma pendência pro professor
-- (ver tela de Pendências) — não bloqueia acesso, é só um lembrete interno
-- de "hora de conversar sobre renovar isso".
CREATE TABLE IF NOT EXISTS vendas_produtos_servicos (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  produto_servico_id TEXT REFERENCES produtos_servicos(id) ON DELETE SET NULL,
  nome_produto_servico TEXT NOT NULL,
  cobranca_id TEXT REFERENCES cobrancas(id) ON DELETE SET NULL,
  data_inicio TEXT NOT NULL,
  data_vencimento TEXT, -- NULL = sem vencimento (produto sem duração)
  pendencia_resolvida_em TEXT,
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vendas_produtos_servicos_aluno ON vendas_produtos_servicos(aluno_id);
CREATE INDEX IF NOT EXISTS idx_vendas_produtos_servicos_vencimento ON vendas_produtos_servicos(data_vencimento);

CREATE TABLE IF NOT EXISTS matriculas (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  plano_id TEXT NOT NULL REFERENCES planos(id),
  data_inicio TEXT NOT NULL,
  data_fim TEXT,
  status TEXT NOT NULL DEFAULT 'ativa', -- ativa | cancelada | trancada | expirada | pendente (auto cadastro no totem, aguardando 1o pagamento)
  renovacao_automatica INTEGER NOT NULL DEFAULT 1,
  -- Identificador do vinculo pessoa+servico no Secullum (tabela
  -- pessoas_servicos.id, ou uma chave sintetica pessoa+servico+data_inicio
  -- quando o export nao tem id). NULL para matriculas criadas direto aqui.
  secullum_id TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS turmas (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  modalidade TEXT,
  professor_id TEXT REFERENCES usuarios(id),
  capacidade_maxima INTEGER NOT NULL DEFAULT 20,
  dia_semana INTEGER NOT NULL, -- 0=domingo ... 6=sabado
  horario_inicio TEXT NOT NULL, -- HH:MM
  horario_fim TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agendamentos (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  turma_id TEXT NOT NULL REFERENCES turmas(id) ON DELETE CASCADE,
  data_aula TEXT NOT NULL, -- YYYY-MM-DD
  status TEXT NOT NULL DEFAULT 'marcada', -- marcada | cancelada | realizada | falta
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  agendamento_id TEXT REFERENCES agendamentos(id),
  metodo TEXT NOT NULL DEFAULT 'qrcode', -- qrcode | catraca | biometria | app | manual
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cobrancas (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  matricula_id TEXT REFERENCES matriculas(id),
  valor_centavos INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | pago | atrasado | cancelado | estornado
  provedor TEXT NOT NULL, -- mercadopago (único suportado hoje) | manual (contas sem gateway) | infinitepay (valores antigos podem existir em cobrancas históricas)
  provedor_referencia TEXT, -- id/slug da cobranca no provedor
  metodo_pagamento TEXT, -- pix | credit_card | boleto
  descricao TEXT,
  vencimento TEXT,
  pago_em TEXT,
  -- Numero da conta no Secullum (coluna "Número" na tela Contas a Receber,
  -- tabela contas_receber.id). NULL para cobrancas lancadas direto aqui.
  -- Chave usada pela migracao pra nunca duplicar a mesma conta em duas
  -- tentativas de importacao.
  secullum_numero TEXT,
  -- Marca que já foi mandado (ou não é mais o caso de mandar) o aviso de
  -- vencimento por push pra esta cobrança específica (2026-08-13, ver
  -- src/jobs/avisoVencimento.js) — evita reenviar todo dia enquanto a conta
  -- ficar dentro da janela configurada pelo aluno (notificar_vencimento_
  -- dias_antes em alunos). Uma cobrança só recebe UM aviso na vida.
  aviso_vencimento_enviado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Contas a Pagar (2026-07-28): despesas da própria academia (aluguel, contas
-- fixas, fornecedores, folha, etc.) — espelha Contas a Receber, só que do
-- lado de saída do caixa. Usada pelo relatório de Balanço (ver
-- src/routes/contasPagar.routes.js, GET /relatorio/balanco) junto com
-- pagamentos_cobranca (entradas) e o saldo inicial configurável (guardado em
-- configuracoes: saldo_inicial_centavos/saldo_inicial_data).
CREATE TABLE IF NOT EXISTS contas_pagar (
  id TEXT PRIMARY KEY,
  credor TEXT NOT NULL,
  descricao TEXT,
  valor_centavos INTEGER NOT NULL,
  vencimento TEXT,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | pago | atrasado | cancelado
  forma_pagamento TEXT, -- dinheiro | pix | cartao_credito | cartao_debito | transferencia | boleto | outro
  pago_em TEXT,
  valor_pago_centavos INTEGER,
  -- Id da conta_pagar no Secullum (tabela contas_pagar.id lá). NULL para
  -- contas lançadas direto aqui. Chave usada por scripts/migrar-contas-
  -- pagar-secullum.js pra nunca duplicar a mesma conta em duas tentativas.
  secullum_id TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Log de tentativas de acesso pelo totem/catraca (facial, QR, CPF, biometria da catraca)
CREATE TABLE IF NOT EXISTS acessos_catraca (
  id TEXT PRIMARY KEY,
  aluno_id TEXT REFERENCES alunos(id) ON DELETE SET NULL,
  metodo TEXT NOT NULL, -- cpf | qrcode | facial | biometria_catraca | cadastro
  resultado TEXT NOT NULL, -- liberado | negado
  mensagem TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Amostras de rosto aprendidas nos acessos pelo totem (2026-10-07) — até 4 por
-- aluno além do rosto do cadastro (alunos.face_descriptor). Tabela à parte e não
-- coluna em `alunos` de propósito: o espelho offline (syncOfflineCache.js) copia
-- `alunos` coluna a coluna. Também é criada sozinha pelo servidor ao subir
-- (src/services/faceGaleria.service.js).
CREATE TABLE IF NOT EXISTS face_amostras (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL,
  descriptor TEXT NOT NULL,
  similaridade REAL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_face_amostras_aluno ON face_amostras(aluno_id);

-- Pagamentos individuais de uma conta a receber. Permite pagamento parcial/parcelado:
-- cada conta pode ter varios registros aqui, e quando a soma bate o valor total da
-- conta ela e marcada como quitada automaticamente (fluxo inspirado no Secullum).
CREATE TABLE IF NOT EXISTS pagamentos_cobranca (
  id TEXT PRIMARY KEY,
  cobranca_id TEXT NOT NULL REFERENCES cobrancas(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  tipo TEXT, -- dinheiro | pix | cartao_credito | cartao_debito | transferencia | boleto | outro
  conta_corrente TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Pagamento agregado de contas em atraso feito pelo totem (consulta por CPF):
-- uma única transação Pix pode quitar VÁRIAS cobranças ao mesmo tempo (ex:
-- aluno com 2 mensalidades vencidas paga tudo de uma vez). cobranca_ids guarda
-- o array JSON dos IDs das cobrancas cobertas por este pagamento, e quando o
-- provedor confirma, cada cobranca listada é marcada como paga (ver
-- terminal.routes.js). liberar_acesso indica se, ao confirmar, deve tentar
-- abrir a catraca também (true no totem físico, false num futuro portal
-- remoto, que nunca deve liberar catraca).
CREATE TABLE IF NOT EXISTS pagamentos_totem (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  cobranca_ids TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL,
  provedor TEXT NOT NULL,
  provedor_referencia TEXT,
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | pago
  liberar_acesso INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configurações gerais do app (par chave/valor) — nome do app, "licenciado para", etc.
-- Tabela pequena e genérica de propósito: permite adicionar novas configs no futuro
-- sem precisar de ALTER TABLE.
CREATE TABLE IF NOT EXISTS configuracoes (
  chave TEXT PRIMARY KEY,
  valor TEXT
);

-- Módulo de treino: cada aluno pode ter vários treinos (ex: "Treino A", "Treino
-- B"), cada um associado a um ou mais dias da semana, com uma lista de
-- exercícios própria. Só é usado quando alunos.treino_modo = 'nativo' — no modo
-- 'app_externo' o aluno acompanha o treino em outro aplicativo (vínculo feito
-- por CPF/e-mail no primeiro acesso desse app, fora do nosso banco).
CREATE TABLE IF NOT EXISTS treinos (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  nome TEXT NOT NULL, -- ex: "Treino A" (editável/renomeável)
  dias_semana TEXT, -- JSON array de inteiros 0-6 (0=domingo ... 6=sabado)
  ordem INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  -- Visibilidade no portal do aluno (2026-08-15). visivel_portal é um botão
  -- manual do professor pra ocultar ESTE treino específico do aluno a
  -- qualquer momento, sem excluir (ele continua no painel do professor,
  -- filtrado só por `ativo` como sempre). data_fim é o fim do "período" do
  -- treino (opcional): quando a data passa, o treino some sozinho do portal
  -- do aluno (ver GET /api/portal/treino) mas continua aparecendo pro
  -- professor aqui (histórico) — nenhum dos dois mexe em `ativo`/exclusão.
  -- Estas duas regras são a ÚNICA coisa que esconde um treino do aluno: desde
  -- 2026-10-13 mensalidade em atraso NÃO bloqueia mais a aba de treino (entre
  -- 15/08 e 13/10/2026 bloqueava, com a mesma regra da catraca).
  visivel_portal INTEGER NOT NULL DEFAULT 1,
  data_fim TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS treino_exercicios (
  id TEXT PRIMARY KEY,
  treino_id TEXT NOT NULL REFERENCES treinos(id) ON DELETE CASCADE,
  exercicio TEXT NOT NULL,
  series TEXT, -- texto livre (ex: "4x12", "3 séries até a falha")
  carga TEXT, -- texto livre (ex: "20kg", "peso corporal")
  intervalo TEXT, -- ex: "60s", "1min30"
  observacao TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  -- Campos abaixo (2026-08, port do módulo de treinos do TreinoPro): permitem
  -- vincular o exercício a um item da biblioteca (herdando vídeo/imagem) ou
  -- informar vídeo/imagem próprios, método de treino e uma dica do
  -- instrutor separada da observação (que é a mensagem visível ao aluno).
  -- Ver também ALTERACOES_INCREMENTAIS em src/db/migrate.js (bancos que já
  -- existiam antes desta mudança precisam do ALTER TABLE, não só do CREATE
  -- TABLE IF NOT EXISTS acima).
  biblioteca_id TEXT REFERENCES exercicio_biblioteca(id),
  video_url TEXT,
  imagem_url TEXT,
  metodo TEXT, -- ex: Bi-set, Tri-set, Superset, Pirâmide, Drop-set, Rest-pause, Circuito
  dica TEXT, -- dica do instrutor sobre a execução (distinta da "observacao")
  -- concluido/concluido_em (2026-08-24): o aluno marca/desmarca no portal, mas
  -- essa marcação é só um indicador VISUAL do dia (ver GET /api/portal/treino
  -- em portal.routes.js, que só devolve concluido=1 pro front se
  -- date(concluido_em) = date('now')) — sem isso, o check ficava "preso"
  -- marcado pra sempre, mesmo dias depois. O registro permanente de que o
  -- aluno treinou (pro professor ver) mora em `treino_execucoes` abaixo, que
  -- nunca é apagado por esse reset visual.
  concluido INTEGER NOT NULL DEFAULT 0,
  concluido_em TEXT,
  -- ultimo_peso_usado/ultimo_repeticoes_max (2026-08-27): o que o aluno
  -- reportou na última vez que marcou este exercício como feito no portal —
  -- mostrado direto na aba Treinos do perfil pro professor bater o olho sem
  -- precisar consultar o histórico em treino_execucoes (mesmo padrão de
  -- concluido/concluido_em acima: campo "último valor" na própria linha,
  -- histórico completo fica no log). precisa_ajuste_carga liga sozinho
  -- quando o aluno reporta mais de 13 repetições (sinal de que a carga
  -- ficou fácil demais — ver POST /treino/exercicio/:id/concluir em
  -- portal.routes.js) e desliga quando o professor atualiza a carga desse
  -- exercício (ver PUT /exercicios/:id em treinos.routes.js); é o que
  -- alimenta a pendência "ajustar carga" em GET /api/pendencias.
  ultimo_peso_usado TEXT,
  ultimo_repeticoes_max INTEGER,
  precisa_ajuste_carga INTEGER NOT NULL DEFAULT 0
);

-- Log permanente (nunca apagado pelo reset visual do check de "concluído" nem
-- pelo botão "Concluir treino") de que o aluno interagiu com o treino — um
-- exercício marcado como feito, ou o treino inteiro finalizado. É o que
-- garante que o professor continua enxergando que o aluno treinou mesmo
-- depois do check da tela ter sumido no dia seguinte (ou sido limpo pelo
-- botão "Concluir treino"). Ver POST /treino/exercicio/:id/concluir e POST
-- /treino/:id/concluir-treino em portal.routes.js.
CREATE TABLE IF NOT EXISTS treino_execucoes (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  treino_id TEXT NOT NULL REFERENCES treinos(id) ON DELETE CASCADE,
  treino_exercicio_id TEXT REFERENCES treino_exercicios(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'exercicio', -- 'exercicio' (marcou 1 exercício) | 'treino_concluido' (clicou "Concluir treino")
  -- peso_usado/repeticoes_max (2026-08-27): só preenchidos quando tipo =
  -- 'exercicio' — o que o aluno reportou nessa marcação específica (ver
  -- comentário de ultimo_peso_usado/ultimo_repeticoes_max acima).
  peso_usado TEXT,
  repeticoes_max INTEGER,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Conquistas do aluno (2026-09-02, port do TreinoPro — ver
-- src/services/gamificacao.service.js). Streak (semanas seguidas treinando)
-- e total de treinos são calculados em tempo real a partir de
-- treino_execucoes (nunca gravados aqui, sempre a fonte da verdade); esta
-- tabela só guarda QUAL badge já foi desbloqueada e QUANDO, pra nunca
-- re-desbloquear/re-comemorar a mesma de novo (UNIQUE cuida disso).
CREATE TABLE IF NOT EXISTS aluno_conquistas (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  badge_key TEXT NOT NULL,
  desbloqueada_em TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(aluno_id, badge_key)
);
CREATE INDEX IF NOT EXISTS idx_aluno_conquistas_aluno ON aluno_conquistas(aluno_id);

-- Biblioteca de exercícios (2026-08, port do TreinoPro) — catálogo único e
-- global (este sistema não é multi-tenant como o TreinoPro: uma só
-- academia, um só catálogo, gerenciado pelo admin). Usada tanto para montar
-- treinos rapidamente (herdando vídeo/imagem/instruções) quanto como
-- referência de execução consultável pelo aluno no portal.
CREATE TABLE IF NOT EXISTS exercicio_biblioteca (
  id TEXT PRIMARY KEY,
  grupo_muscular TEXT NOT NULL,
  nome TEXT NOT NULL,
  video_url TEXT, -- link do YouTube (embed automático) ou outro link externo
  imagem_url TEXT,
  notas TEXT,
  equipamento TEXT, -- ex: barra, halter, máquina, polia, peso corporal, elástico, kettlebell
  dificuldade TEXT, -- iniciante | intermediario | avancado
  instrucoes TEXT, -- passo a passo curto de execução
  musculos_secundarios TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Treinos salvos ("modelos"), reutilizáveis entre alunos — não pertencem a
-- nenhum aluno específico. O botão "Salvar como modelo" (na aba Treino do
-- perfil) copia os exercícios de um treino real pra cá; "Aplicar modelo" ao
-- criar um novo treino faz o caminho inverso (copia daqui pro aluno).
CREATE TABLE IF NOT EXISTS treino_templates (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  categoria TEXT, -- pasta/categoria opcional pra organizar a lista (NULL = "Sem categoria")
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS treino_template_exercicios (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES treino_templates(id) ON DELETE CASCADE,
  biblioteca_id TEXT REFERENCES exercicio_biblioteca(id),
  exercicio TEXT NOT NULL,
  series TEXT,
  carga TEXT,
  intervalo TEXT,
  metodo TEXT,
  observacao TEXT,
  dica TEXT,
  video_url TEXT,
  imagem_url TEXT,
  ordem INTEGER NOT NULL DEFAULT 0
);

-- ================= Recuperação de clientes / prevenção de evasão (2026-07) =================
-- Ver STATUS-PROJETO.md, seção "Recuperação de clientes / prevenção de evasão".

-- Modelos reutilizáveis de mensagem (e-mail e/ou WhatsApp manual), usados na
-- tela "Recuperação de Clientes" pra não redigitar o texto toda vez. {nome} na
-- saudação é substituído pelo nome do aluno no momento do envio.
CREATE TABLE IF NOT EXISTS mensagens_templates (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL, -- nome interno pra identificar o modelo na lista (ex: "Oferta 5 dias grátis")
  saudacao TEXT NOT NULL DEFAULT 'Olá {nome}!',
  corpo TEXT NOT NULL,
  link_tipo TEXT NOT NULL DEFAULT 'portal', -- portal (link de acesso do aluno) | oferta (url customizada) | nenhum
  link_oferta_url TEXT, -- usado só quando link_tipo = 'oferta'
  link_oferta_texto TEXT, -- texto do link/botão quando link_tipo = 'oferta' (ex: "Aproveitar oferta")
  conceder_dias_gratis INTEGER, -- se preenchido, ENVIAR este modelo também concede N dias de acesso grátis (ver concessoes_acesso) — admin confirma isso na hora do envio
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Concessões de acesso especial/gratuito (ex: "5 dias grátis pra retomar os
-- treinos"). Libera a catraca/totem temporariamente mesmo com mensalidade em
-- atraso, SEM mexer no cadastro financeiro real (nenhuma cobrança é criada,
-- alterada ou marcada como paga). Ver acessoTerminal.service.js
-- (verificarAutorizacaoAluno/listarAutorizacoesBiometricas): uma concessão
-- ativa só ignora bloqueio por INADIMPLÊNCIA (status='inadimplente' ou
-- cobrança vencida) — cadastro trancado ou inativo continua bloqueando mesmo
-- com concessão ativa, porque essas são decisões manuais do admin, não
-- relacionadas a pagamento.
CREATE TABLE IF NOT EXISTS concessoes_acesso (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  dias INTEGER NOT NULL,
  valido_de TEXT NOT NULL, -- YYYY-MM-DD
  valido_ate TEXT NOT NULL, -- YYYY-MM-DD (inclusive)
  motivo TEXT,
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Histórico de mensagens enviadas/geradas: e-mail de verdade (via SMTP) tem
-- status enviado/erro; WhatsApp é sempre "manual" (só gera o link wa.me pro
-- admin clicar e mandar ele mesmo), então status fica 'link_gerado' — não há
-- confirmação de entrega nesse canal.
CREATE TABLE IF NOT EXISTS mensagens_enviadas (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  canal TEXT NOT NULL, -- email | whatsapp
  template_id TEXT REFERENCES mensagens_templates(id) ON DELETE SET NULL,
  assunto TEXT,
  mensagem TEXT NOT NULL, -- texto final, já com {nome}/link substituídos
  destino TEXT, -- e-mail ou telefone usado no envio
  status TEXT NOT NULL DEFAULT 'enviado', -- enviado | erro | link_gerado
  erro TEXT,
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Agendamento de envio de mensagens (2026-07-21): mesma origem de dados de
-- mensagens_enviadas/mensagens_templates, mas pra disparo numa data/hora
-- futura em vez de imediato. E-mail é enviado sozinho pelo job
-- src/jobs/mensagensAgendadas.js quando `agendado_para` chega. WhatsApp NUNCA
-- é enviado sozinho (mesma limitação do envio imediato — ver
-- src/routes/recuperacao.routes.js): quando `agendado_para` chega, o item só
-- vira uma notificação na tela pro admin abrir e finalizar clicando um por
-- um (GET /agendadas/:id/preparar-whatsapp + POST .../concluir-whatsapp).
-- O conteúdo final (saudação/corpo/etc.) é resolvido e GRAVADO aqui no
-- momento de agendar, não no momento de disparar — assim editar/apagar o
-- modelo depois de agendado não muda o que já foi programado pra enviar.
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id TEXT PRIMARY KEY,
  aluno_ids_json TEXT NOT NULL, -- JSON: array de ids de alunos deste lote
  canal TEXT NOT NULL, -- email | whatsapp
  template_id TEXT REFERENCES mensagens_templates(id) ON DELETE SET NULL,
  saudacao TEXT,
  corpo TEXT NOT NULL,
  assunto TEXT,
  link_tipo TEXT NOT NULL DEFAULT 'portal',
  link_oferta_url TEXT,
  link_oferta_texto TEXT,
  conceder_dias_gratis INTEGER,
  agendado_para TEXT NOT NULL, -- AAAA-MM-DD HH:MM:SS, UTC (mesmo formato de datetime('now'))
  status TEXT NOT NULL DEFAULT 'pendente', -- pendente | enviado | cancelado | erro
  resultado_json TEXT, -- snapshot de `resultados` depois de processado (email automático ou whatsapp concluído manualmente)
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  processado_em TEXT
);

-- Web Push (2026-08-13): assinaturas de notificação push do portal do aluno
-- (mesmo padrão validado no TreinoPro/Entregaí — ver web-push-setup skill).
-- Uma linha por dispositivo/navegador que o aluno autorizou (PushSubscription
-- do navegador, endpoint é único por dispositivo). `endpoint` é a própria
-- chave de idempotência: reassinar no mesmo aparelho faz UPSERT em vez de
-- duplicar. Guarda o user_agent só pra o aluno identificar "qual aparelho é
-- esse" numa eventual lista de dispositivos (não usado pra nada funcional).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_aluno ON push_subscriptions(aluno_id);

-- Mesma ideia acima, só que pro STAFF (usuarios) em vez do aluno — usada
-- pelo botão "Chamar professor" do portal (2026-09-02): em vez de Telegram
-- (que precisa de bot/chat_id configurados à parte, nunca chegou a ser
-- configurado em produção), reaproveita a MESMA infraestrutura de Web Push
-- já validada e funcionando pros avisos de vencimento do aluno (mesmas
-- chaves VAPID, mesmo service worker). Sem professor_id específico de
-- propósito — academia pequena, todo usuário do painel que ativar recebe
-- (fan-out simples, sem roteamento por professor/aluno).
CREATE TABLE IF NOT EXISTS push_subscriptions_staff (
  id TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_staff_usuario ON push_subscriptions_staff(usuario_id);

-- Banners/avisos do admin pro portal do aluno (2026-08-14, ver Recuperação
-- de Clientes > Banners). Mostrado como um "feed" no topo do dashboard do
-- portal — aluno_ids_json NULL = todo mundo, senão só quem está na lista
-- (mesmo padrão de mensagens_agendadas.aluno_ids_json, reaproveitando a
-- mesma ideia de "lote com destinatários fixos no momento do envio"). O
-- "some sozinho 1h depois de aberto" é resolvido inteiramente no CLIENTE
-- (localStorage, por banner id) — não tem coluna de "visualizado_em" aqui
-- de propósito, o portal não tem sessão/estado de servidor por aluno.
CREATE TABLE IF NOT EXISTS banners_portal (
  id TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  texto TEXT NOT NULL,
  imagem_url TEXT,
  aluno_ids_json TEXT, -- NULL = todos os alunos
  enviar_push INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_por TEXT REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_banners_portal_ativo ON banners_portal(ativo);
CREATE INDEX IF NOT EXISTS idx_alunos_status ON alunos(status);
CREATE INDEX IF NOT EXISTS idx_alunos_categoria ON alunos(categoria);
CREATE INDEX IF NOT EXISTS idx_alunos_indicado_por ON alunos(indicado_por_aluno_id);
CREATE INDEX IF NOT EXISTS idx_matriculas_aluno ON matriculas(aluno_id);
CREATE INDEX IF NOT EXISTS idx_agendamentos_turma_data ON agendamentos(turma_id, data_aula);
CREATE INDEX IF NOT EXISTS idx_cobrancas_status ON cobrancas(status);
CREATE INDEX IF NOT EXISTS idx_cobrancas_aluno ON cobrancas(aluno_id);
CREATE INDEX IF NOT EXISTS idx_contas_pagar_status ON contas_pagar(status);
CREATE INDEX IF NOT EXISTS idx_contas_pagar_vencimento ON contas_pagar(vencimento);
CREATE UNIQUE INDEX IF NOT EXISTS idx_contas_pagar_secullum_id ON contas_pagar(secullum_id) WHERE secullum_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_avaliacoes_aluno ON avaliacoes_fisicas(aluno_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_codigo_acesso ON alunos(codigo_acesso);
-- Parcial (so quando preenchido) porque a maioria dos alunos ainda nao tem
-- biometria_id - e agora que ele tambem serve de senha do portal, precisa
-- ser unico de verdade pra nunca duas pessoas caírem no mesmo login/cartao.
CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_biometria_id ON alunos(biometria_id) WHERE biometria_id IS NOT NULL;
-- 2026-08-04: barreira definitiva contra cadastro duplicado do mesmo CPF
-- (complementa a trava em memória de acessoTerminal.service.js, que só
-- cobre o processo do servidor de aplicação — esta aqui vale pra qualquer
-- caminho de escrita, incluindo scripts/migrações futuras). Parcial (só
-- quando preenchido) porque cadastros antigos podem estar sem CPF.
CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_cpf ON alunos(cpf) WHERE cpf IS NOT NULL AND cpf != '';
CREATE INDEX IF NOT EXISTS idx_acessos_catraca_aluno ON acessos_catraca(aluno_id);
-- 2026-09-08: GET /api/terminal/acessos (painel "Acessos recentes" do admin,
-- que fica se auto-atualizando a cada 8s enquanto a janela estiver aberta —
-- ver acessosRecentesTimer em app.js) faz ORDER BY criado_em DESC LIMIT 500
-- sem filtro nenhum na chamada mais comum. Sem índice em criado_em, isso
-- varria a tabela INTEIRA (que só cresce — todo acesso de catraca, todo dia,
-- desde que a academia abriu) a cada 8 segundos, mesmo pra pegar só os 500
-- mais recentes. Achado investigando o banco (Turso) bloquear leituras por
-- estourar a cota do plano com um uso real baixo — este scan repetido era o
-- principal suspeito. Com o índice, SQLite anda pra trás por ele e para nos
-- primeiros 500, sem tocar no resto da tabela.
CREATE INDEX IF NOT EXISTS idx_acessos_catraca_criado_em ON acessos_catraca(criado_em);
-- Lista de acessos dentro do cadastro do aluno (GET /api/alunos/:id/acessos):
-- "mais recentes" e "por período" filtram por aluno_id e ordenam/filtram por
-- criado_em — este índice composto evita varrer todos os acessos do aluno.
CREATE INDEX IF NOT EXISTS idx_acessos_catraca_aluno_criado_em ON acessos_catraca(aluno_id, criado_em);
CREATE INDEX IF NOT EXISTS idx_mensagens_agendadas_status_data ON mensagens_agendadas(status, agendado_para);
CREATE INDEX IF NOT EXISTS idx_pagamentos_cobranca_cobranca ON pagamentos_cobranca(cobranca_id);
CREATE INDEX IF NOT EXISTS idx_anamnese_respostas_anamnese ON anamnese_respostas(anamnese_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_usuario ON usuarios(usuario);
CREATE INDEX IF NOT EXISTS idx_treinos_aluno ON treinos(aluno_id);
CREATE INDEX IF NOT EXISTS idx_treino_exercicios_treino ON treino_exercicios(treino_id);
CREATE INDEX IF NOT EXISTS idx_exercicio_biblioteca_grupo ON exercicio_biblioteca(grupo_muscular);
CREATE INDEX IF NOT EXISTS idx_treino_template_exercicios_template ON treino_template_exercicios(template_id);
CREATE INDEX IF NOT EXISTS idx_treino_execucoes_aluno ON treino_execucoes(aluno_id, criado_em);
-- Trava em nível de banco contra corrida entre execuções sobrepostas de
-- gerarCobrancasRecorrentes (ex.: dois reinícios do servidor muito próximos)
-- -- a checagem em código já evita isso no caminho normal, esse índice é o
-- reforço que faz o segundo INSERT falhar/ser ignorado em vez de duplicar.
CREATE UNIQUE INDEX IF NOT EXISTS idx_cobrancas_recorrencia_matricula_vencimento ON cobrancas(matricula_id, vencimento) WHERE provedor = 'recorrencia';
-- Chaves de idempotencia da migracao do Secullum: com estes indices, rodar
-- scripts/migrar-secullum-v2.js mais de uma vez (ex.: apos uma interrupcao)
-- nunca mais cria linhas duplicadas para a mesma pessoa/plano/matricula/conta
-- - o script consulta esses indices antes de inserir e reaproveita o id
-- existente em vez de gerar um novo uuid.
CREATE UNIQUE INDEX IF NOT EXISTS idx_alunos_secullum_id ON alunos(secullum_id) WHERE secullum_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_planos_secullum_id ON planos(secullum_id) WHERE secullum_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_matriculas_secullum_id ON matriculas(secullum_id) WHERE secullum_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cobrancas_secullum_numero ON cobrancas(secullum_numero) WHERE secullum_numero IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_concessoes_acesso_aluno ON concessoes_acesso(aluno_id);
CREATE INDEX IF NOT EXISTS idx_concessoes_acesso_validade ON concessoes_acesso(aluno_id, valido_ate);
CREATE INDEX IF NOT EXISTS idx_mensagens_enviadas_aluno ON mensagens_enviadas(aluno_id);
CREATE INDEX IF NOT EXISTS idx_mensagens_enviadas_criado_em ON mensagens_enviadas(criado_em);

-- Assinaturas do Mercado Pago (cobrança recorrente no cartão) — 2026-11. Recurso
-- OPCIONAL: só é usado com MERCADOPAGO_ASSINATURAS=1 (ver
-- src/services/assinaturas.service.js). id é o external_reference enviado ao MP.
CREATE TABLE IF NOT EXISTS assinaturas_mp (
  id TEXT PRIMARY KEY,
  matricula_id TEXT NOT NULL REFERENCES matriculas(id) ON DELETE CASCADE,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  preapproval_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | authorized | paused | cancelled
  valor_centavos INTEGER NOT NULL, -- valor COBRADO por ciclo (já com desconto, se houver)
  valor_cheio_centavos INTEGER,    -- valor do plano sem desconto (NULL em assinaturas antigas)
  desconto_centavos INTEGER NOT NULL DEFAULT 0, -- desconto por ciclo travado na criação
  frequencia_meses INTEGER NOT NULL,
  init_point TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Parcelas já processadas (idempotência: o MP reenvia webhook). cobranca_id fica
-- NULL e baixa = 'sem_cobranca' quando o pagamento chegou antes de existir uma
-- conta em aberto da matrícula — fica registrado para conferência manual.
CREATE TABLE IF NOT EXISTS assinaturas_mp_pagamentos (
  payment_id TEXT PRIMARY KEY,
  assinatura_id TEXT NOT NULL REFERENCES assinaturas_mp(id) ON DELETE CASCADE,
  cobranca_id TEXT REFERENCES cobrancas(id),
  valor_centavos INTEGER,
  baixa TEXT NOT NULL, -- baixada | sem_cobranca
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assinaturas_mp_matricula ON assinaturas_mp(matricula_id, status);

-- Periodização do aluno (2026-12, port do TreinoPro) — macrociclo dividido em
-- fases (mesociclos). 100% ADITIVO: tabelas novas, nenhuma existente é alterada.
-- "observacoes_internas" é anotação do professor e NUNCA vai pro portal do aluno.
CREATE TABLE IF NOT EXISTS periodizacoes (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  objetivo TEXT,
  data_inicio TEXT NOT NULL,            -- YYYY-MM-DD
  visivel_portal INTEGER NOT NULL DEFAULT 1,
  observacoes_internas TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_periodizacoes_aluno ON periodizacoes(aluno_id);

CREATE TABLE IF NOT EXISTS periodizacao_fases (
  id TEXT PRIMARY KEY,
  periodizacao_id TEXT NOT NULL REFERENCES periodizacoes(id) ON DELETE CASCADE,
  ordem INTEGER NOT NULL DEFAULT 0,
  nome TEXT NOT NULL,                   -- ex.: Adaptação, Hipertrofia, Força, Deload
  foco TEXT,
  semanas INTEGER NOT NULL DEFAULT 4,
  series_repeticoes TEXT,               -- ex.: 3x12
  intensidade TEXT                      -- ex.: moderada, RPE 7
);
CREATE INDEX IF NOT EXISTS idx_periodizacao_fases_per ON periodizacao_fases(periodizacao_id);

-- Testes físicos de resistência do tronco (2026-12, port do TreinoPro) — tabela
-- própria; NÃO mexe em avaliacoes_fisicas.
CREATE TABLE IF NOT EXISTS testes_fisicos (
  id TEXT PRIMARY KEY,
  aluno_id TEXT NOT NULL REFERENCES alunos(id) ON DELETE CASCADE,
  data TEXT NOT NULL,                   -- YYYY-MM-DD
  tipo TEXT NOT NULL,                   -- prancha | prancha_lateral_d | prancha_lateral_e | sorensen | flexao_tronco
  segundos INTEGER NOT NULL,
  observacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_testes_fisicos_aluno ON testes_fisicos(aluno_id, data);
