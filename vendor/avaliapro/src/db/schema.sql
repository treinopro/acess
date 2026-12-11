-- ─────────────────────────────────────────────────────────────────
-- AvaliaPro — schema
--
-- Derivado do schema do TreinoPro, reduzido ao domínio de avaliação
-- física. Fora daqui, de propósito: treinos, exercícios, planos,
-- financeiro, chat, mural, push, IA de treino, multi-personal.
--
-- Três diferenças deliberadas em relação ao TreinoPro:
--
--  1. Mídia não é base64 dentro do banco. O TreinoPro guarda a foto
--     postural inteira em `assessment_photos.image_data` porque roda
--     em host de disco efêmero e não tem onde salvar arquivo. Aqui o
--     app roda no notebook, com disco de verdade: o arquivo vai para
--     a pasta de mídia e o banco guarda só o caminho. É isso que
--     torna viável guardar VÍDEO — base64 em linha de tabela não
--     escala para vídeo, e o TreinoPro já sofre com isso nas fotos.
--
--  2. O vídeo funcional é preservado. O protocolo do TreinoPro diz,
--     textualmente, que o vídeo "não é enviado nem armazenado" — só
--     ficam medidas e uma miniatura. Aqui o original fica guardado,
--     com política de retenção configurável.
--
--  3. Existe rastro de extração por foto (tabela `extracoes`): o que
--     o modelo leu, com que confiança, e o que o profissional
--     corrigiu depois. Sem isso não dá para auditar um número que
--     entrou na ficha sem ninguém ter digitado.
-- ─────────────────────────────────────────────────────────────────

-- Pessoa avaliada. Em modo `standalone` esta tabela é o cadastro do
-- app. Em modo `academia` ela vira um espelho fino: `externo_id`
-- aponta para `alunos.id` do academia-gestao e os dados cadastrais
-- vêm de lá — ver src/adapters/.
CREATE TABLE IF NOT EXISTS avaliandos (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT,
  telefone TEXT,
  nascimento TEXT,                 -- ISO YYYY-MM-DD
  sexo TEXT CHECK(sexo IN ('F','M') OR sexo IS NULL),
  objetivo TEXT,
  observacoes TEXT,
  -- Origem e vínculo externo. `origem` registra de onde a pessoa veio
  -- ('manual', 'treinopro', 'academia'); `externo_id` guarda o id no
  -- sistema de origem para não duplicar em reimportações.
  origem TEXT NOT NULL DEFAULT 'manual',
  externo_id TEXT,
  arquivado INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_avaliandos_externo
  ON avaliandos(origem, externo_id) WHERE externo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_avaliandos_nome ON avaliandos(nome);

-- Avaliação. `fields_json` são os valores medidos/digitados;
-- `computed_json` são os valores derivados por fórmula (IMC, %BF,
-- RCQ...). Mesma separação do TreinoPro, mantida de propósito: o
-- recálculo nunca sobrescreve o que o avaliador mediu.
CREATE TABLE IF NOT EXISTS avaliacoes (
  id TEXT PRIMARY KEY,
  avaliando_id TEXT NOT NULL REFERENCES avaliandos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK(tipo IN (
    'Antropometria','Adipometria','Perimetria','Bioimpedância',
    'Autoavaliação','Par-Q','Anamnese','Postural','Funcional',
    'Resistência do tronco'
  )),
  protocolo TEXT,                  -- '3dobras' | '5dobras' | '7dobras'
  data TEXT NOT NULL,              -- ISO YYYY-MM-DD
  fields_json TEXT NOT NULL DEFAULT '{}',
  computed_json TEXT NOT NULL DEFAULT '{}',
  -- Como os dados entraram: digitado à mão, lido de foto e conferido,
  -- ou trazido do TreinoPro. Aparece na tela e no PDF — um número que
  -- veio de leitura automática precisa ser identificável como tal.
  origem TEXT NOT NULL DEFAULT 'manual'
    CHECK(origem IN ('manual','foto','importado')),
  observacoes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_avaliacoes_avaliando
  ON avaliacoes(avaliando_id, data DESC);
CREATE INDEX IF NOT EXISTS idx_avaliacoes_tipo
  ON avaliacoes(avaliando_id, tipo, data DESC);

-- Arquivos vinculados a uma avaliação: fotos posturais, vídeos dos
-- testes funcionais e as fotos das anotações que alimentaram a
-- extração. `caminho` é relativo à pasta de mídia (MEDIA_DIR), nunca
-- absoluto — assim a pasta inteira pode ser movida ou copiada para
-- outro notebook sem quebrar nenhum registro.
CREATE TABLE IF NOT EXISTS midias (
  id TEXT PRIMARY KEY,
  avaliacao_id TEXT NOT NULL REFERENCES avaliacoes(id) ON DELETE CASCADE,
  categoria TEXT NOT NULL CHECK(categoria IN (
    'foto_postural','video_funcional','video_marcado','miniatura','anotacao'
  )),
  -- Para foto postural: frontal|posterior|lateral_dir|lateral_esq.
  -- Para vídeo funcional: a chave do teste (agachamento_frontal, etc).
  chave TEXT,
  caminho TEXT NOT NULL,
  mime TEXT,
  bytes INTEGER,
  largura INTEGER,
  altura INTEGER,
  -- Quando o original é liberado pela política de retenção, a linha
  -- permanece com `liberado_em` preenchido: o histórico continua
  -- mostrando que o vídeo existiu e quando foi descartado, em vez de
  -- o registro sumir sem explicação.
  liberado_em TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_midias_avaliacao
  ON midias(avaliacao_id, categoria);

-- Bytes das mídias quando o app roda na nuvem (MIDIA_ARMAZENAMENTO=banco).
-- Mesmo modelo do TreinoPro (assessment_photos.image_data): a imagem fica
-- em base64 no banco remoto, que persiste, em vez de em arquivo num disco
-- que a hospedagem apaga a cada deploy. Em `midias.caminho` a linha
-- guarda 'banco:<id>'. Tabela separada de `midias` para que listar
-- avaliações nunca arraste a imagem junto.
CREATE TABLE IF NOT EXISTS midias_dados (
  midia_id TEXT PRIMARY KEY REFERENCES midias(id) ON DELETE CASCADE,
  dados_base64 TEXT NOT NULL
);

-- Rastro da leitura por foto. Uma linha por tentativa de extração,
-- guardada mesmo quando o profissional descarta o resultado.
-- `campos_json` é o que o modelo propôs (com confiança por campo);
-- `aceito_json` é o que ficou depois da conferência humana. Ter os
-- dois lado a lado é o que permite responder "de onde veio esse 12,4?"
-- meses depois, e também medir se a leitura está piorando.
CREATE TABLE IF NOT EXISTS extracoes (
  id TEXT PRIMARY KEY,
  avaliacao_id TEXT REFERENCES avaliacoes(id) ON DELETE CASCADE,
  midia_id TEXT REFERENCES midias(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL,              -- tipo de avaliação alvo
  protocolo TEXT,
  modelo TEXT NOT NULL,            -- ex: gemini-2.0-flash
  status TEXT NOT NULL DEFAULT 'proposto'
    CHECK(status IN ('proposto','aceito','descartado','erro')),
  campos_json TEXT NOT NULL DEFAULT '{}',
  aceito_json TEXT,
  erro TEXT,
  ms INTEGER,                      -- tempo da chamada, para diagnóstico
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decidido_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_extracoes_avaliacao
  ON extracoes(avaliacao_id, created_at DESC);

-- Análise postural (protocolo TP-POSTURE-3.1). Uma por avaliação.
CREATE TABLE IF NOT EXISTS analises_posturais (
  id TEXT PRIMARY KEY,
  avaliacao_id TEXT NOT NULL UNIQUE REFERENCES avaliacoes(id) ON DELETE CASCADE,
  protocolo_versao TEXT NOT NULL,
  modelo_nome TEXT NOT NULL,
  modelo_versao TEXT,
  medidas_json TEXT NOT NULL DEFAULT '{}',
  achados_json TEXT NOT NULL DEFAULT '[]',
  qualidade_json TEXT NOT NULL DEFAULT '{}',
  -- Revisão assinada pelo profissional. Enquanto `revisado_em` for
  -- nulo o app exibe o aviso de análise não revisada — regra do
  -- TreinoPro que é mantida integralmente, por ser o que separa
  -- triagem de laudo.
  revisado_por TEXT,
  revisao_notas TEXT,
  revisado_em TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Marcação manual do tronco (vista posterior) e índice POTSI. Uma por
-- avaliação; independente de analises_posturais para sobreviver a uma
-- reanálise automática (que reescreve medidas_json). `pontos_json` guarda
-- as 8 marcações NORMALIZADAS (0-1), então não depende do tamanho da foto;
-- o total é recalculado no servidor a partir delas.
CREATE TABLE IF NOT EXISTS marcacoes_potsi (
  id TEXT PRIMARY KEY,
  avaliacao_id TEXT NOT NULL UNIQUE REFERENCES avaliacoes(id) ON DELETE CASCADE,
  pontos_json TEXT NOT NULL,
  total REAL NOT NULL,
  partes_json TEXT NOT NULL DEFAULT '{}',
  limiar REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Análise funcional (protocolo TP-FUNC-1.3). Uma por teste.
CREATE TABLE IF NOT EXISTS analises_funcionais (
  id TEXT PRIMARY KEY,
  avaliacao_id TEXT NOT NULL REFERENCES avaliacoes(id) ON DELETE CASCADE,
  teste_chave TEXT NOT NULL,
  teste_label TEXT NOT NULL,
  vista TEXT NOT NULL,
  protocolo_versao TEXT NOT NULL,
  modelo_nome TEXT NOT NULL,
  modelo_versao TEXT,
  medidas_json TEXT NOT NULL DEFAULT '{}',
  achados_json TEXT NOT NULL DEFAULT '[]',
  qualidade_json TEXT NOT NULL DEFAULT '{}',
  serie_json TEXT NOT NULL DEFAULT '[]',   -- série temporal reduzida
  revisado_por TEXT,
  revisao_notas TEXT,
  revisado_em TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(avaliacao_id, teste_chave)
);
CREATE INDEX IF NOT EXISTS idx_analises_funcionais_avaliacao
  ON analises_funcionais(avaliacao_id, updated_at);

-- Configuração do app (identidade do profissional para o PDF,
-- política de retenção de vídeo, data do último backup...).
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Log de auditoria (LGPD). Dado de saúde de pessoa identificada exige
-- saber quem viu, quem alterou e quem exportou.
CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ator TEXT,
  acao TEXT NOT NULL,
  entidade TEXT,
  entidade_id TEXT,
  detalhe TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auditoria_created ON auditoria(created_at DESC);
