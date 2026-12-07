// Assinaturas do Mercado Pago: cobrança recorrente no cartão com baixa automática.
//
// Recurso OPCIONAL e desligado por padrão (MERCADOPAGO_ASSINATURAS=1 liga). Não
// substitui o fluxo atual — "Gerar Contas a Receber" continua sendo quem cria as
// cobranças de cada ciclo (decisão do dono: geração de cobrança é ação
// financeira manual). Aqui o MP só COBRA o cartão do aluno a cada ciclo e, quando
// a parcela é aprovada, damos baixa na conta em aberto mais antiga da matrícula.
//
// Fluxo:
//   1. admin (ou o próprio aluno, no portal) gera a assinatura → link da página de
//      oferta (/assinar/:id), que leva ao cadastro do cartão no Mercado Pago;
//   2. MP cobra a cada ciclo e avisa por webhook (subscription_authorized_payment,
//      subscription_preapproval e payment) → processarEvento() dá baixa.
//
// Desconto para quem assina (configurável na tela Configurações > Pagamento
// automático): é TRAVADO na criação da assinatura — o valor cobrado pelo MP já é o
// com desconto — e, na baixa, segue a convenção do sistema para descontos: o valor
// da conta é reduzido pelo desconto e o pagamento é registrado pelo valor real.
//
// Idempotência: o MP reenvia webhook; cada parcela (payment_id) só baixa uma vez
// (tabela assinaturas_mp_pagamentos).

const { v4: uuid } = require('uuid');
const db = require('../db/client');
const mercadopago = require('./payment/mercadopago.service');
const { MESES_POR_TIPO, TIPOS_RECORRENTES, primeiroVencimento } = require('./cobrancas.service');

const VALOR_MINIMO_CENTAVOS = 100; // nunca cobra menos de R$ 1,00 por ciclo (desconto absurdo = erro de digitação)

function habilitado() {
  return process.env.MERCADOPAGO_ASSINATURAS === '1';
}

function erro(mensagem, status) {
  return Object.assign(new Error(mensagem), { status });
}

// ── Endereços, telefone, nome ───────────────────────────────────────────────

// Endereço público do sistema (para montar o link da página de oferta). Prefere
// PUBLIC_BASE_URL (recomendado: o painel pode rodar em localhost apontando pro
// banco de produção — sem a variável o link sairia como http://localhost). Sem ela,
// usa o host da própria requisição (respeitando o proxy da hospedagem).
function baseUrlDaRequisicao(req) {
  const env = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
  if (env) return env;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

function urlOferta(baseUrl, assinaturaId) {
  return `${baseUrl}/assinar/${assinaturaId}`;
}

// O MP exige back_url https; fora disso (ex.: teste em localhost) cai no site do MP.
function urlRetorno(baseUrl, assinaturaId) {
  // Depois do cartão, o aluno volta ao PORTAL, que confirma o pagamento e mostra o aviso (ver portal.js: retorno do cartão).
  return /^https:\/\//i.test(baseUrl || '') ? `${String(baseUrl).replace(/\/+$/, '')}/portal.html?cartao=${encodeURIComponent(assinaturaId)}` : 'https://www.mercadopago.com.br';
}

function normalizarTelefone(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (!digitos) return null;
  return digitos.length >= 12 ? digitos : `55${digitos}`;
}

function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

// ── Configuração da oferta (textos, argumentos, desconto) ───────────────────
// Guardada como JSON na chave `assinatura_oferta` de `configuracoes` e editada em
// Configurações > Pagamento automático. Só afirmam o que o sistema realmente faz —
// o dono pode trocar os textos, então a responsabilidade pelo que promete é dele.
const OFERTA_PADRAO = {
  selo: '⚡ Oferta para alunos',
  // *palavra* vira destaque verde; {nome} vira o primeiro nome do aluno.
  titulo: 'Deixe sua mensalidade no *automático*, {nome}!',
  subtitulo: 'Treine sem pensar em vencimento: a cobrança é feita sozinha no seu cartão, todo ciclo.',
  beneficios: [
    'Pagamento automático: nunca mais esquece o vencimento',
    'Sem fila no totem e sem Pix pra copiar todo mês',
    'Acesso sempre em dia, sem susto na catraca',
    'Cartão cadastrado direto no Mercado Pago — a academia não vê nem guarda seus dados',
    'Acompanhe a confirmação dos pagamentos pelo portal do aluno',
  ],
  botao: 'Ativar pagamento automático →',
  microtexto: '🔒 Pagamento seguro pelo Mercado Pago · leva cerca de 1 minuto',
  faq: [
    { p: 'Posso cancelar?', r: 'Sim. Basta avisar a recepção que a assinatura é cancelada.' },
    { p: 'A academia guarda os dados do meu cartão?', r: 'Não. O cartão é cadastrado direto no Mercado Pago; a academia só recebe a confirmação do pagamento.' },
    { p: 'E se meu cartão for recusado?', r: 'O Mercado Pago tenta cobrar novamente de forma automática por alguns dias antes de desistir.' },
  ],
  // Desconto por ciclo para quem opta pela assinatura. Vale enquanto a assinatura
  // estiver ativa (o valor é travado quando o aluno assina).
  desconto: { ativo: false, tipo: 'percentual', percentual: 0, valor_centavos: 0 },
};

const LIMITES = { texto: 160, subtitulo: 300, beneficio: 160, resposta: 400, beneficios: 8, faq: 6 };

function textoLimpo(v, padrao, max) {
  const t = typeof v === 'string' ? v.trim() : '';
  return (t || padrao).slice(0, max);
}

// Valida e normaliza (usado ao ler do banco e ao salvar). Nunca lança: entrada
// inválida cai no padrão — a página pública não pode quebrar por um JSON ruim.
function normalizarOferta(bruto, legadoBeneficios) {
  const b = bruto && typeof bruto === 'object' ? bruto : {};
  const beneficios = (Array.isArray(b.beneficios) ? b.beneficios : legadoBeneficios || [])
    .map((x) => String(x || '').trim().slice(0, LIMITES.beneficio)).filter(Boolean).slice(0, LIMITES.beneficios);
  const faq = (Array.isArray(b.faq) ? b.faq : OFERTA_PADRAO.faq)
    .map((x) => ({ p: String(x?.p || '').trim().slice(0, LIMITES.texto), r: String(x?.r || '').trim().slice(0, LIMITES.resposta) }))
    .filter((x) => x.p && x.r).slice(0, LIMITES.faq);
  const d = b.desconto && typeof b.desconto === 'object' ? b.desconto : {};
  const tipo = d.tipo === 'valor' ? 'valor' : 'percentual';
  const percentual = Math.min(Math.max(Number(d.percentual) || 0, 0), 90);
  const valorCentavos = Math.max(Math.round(Number(d.valor_centavos) || 0), 0);
  return {
    selo: textoLimpo(b.selo, OFERTA_PADRAO.selo, 60),
    titulo: textoLimpo(b.titulo, OFERTA_PADRAO.titulo, LIMITES.texto),
    subtitulo: textoLimpo(b.subtitulo, OFERTA_PADRAO.subtitulo, LIMITES.subtitulo),
    beneficios: beneficios.length ? beneficios : OFERTA_PADRAO.beneficios,
    botao: textoLimpo(b.botao, OFERTA_PADRAO.botao, 60),
    microtexto: textoLimpo(b.microtexto, OFERTA_PADRAO.microtexto, 120),
    faq: faq.length || Array.isArray(b.faq) ? faq : OFERTA_PADRAO.faq,
    desconto: {
      ativo: d.ativo === true && (tipo === 'percentual' ? percentual > 0 : valorCentavos > 0),
      tipo, percentual, valor_centavos: valorCentavos,
    },
  };
}

async function lerConfig(chaves) {
  const out = {};
  try {
    const r = await db.execute({
      sql: `SELECT chave, valor FROM configuracoes WHERE chave IN (${chaves.map(() => '?').join(', ')})`,
      args: chaves,
    });
    for (const row of r.rows) out[row.chave] = row.valor;
  } catch (e) { /* tabela/chave ausente: usa padrões */ }
  return out;
}

async function obterOferta() {
  const cfg = await lerConfig(['assinatura_oferta', 'assinatura_beneficios']);
  let bruto = null;
  try { bruto = cfg.assinatura_oferta ? JSON.parse(cfg.assinatura_oferta) : null; } catch (e) { bruto = null; }
  // Compatibilidade: a versão anterior guardava só os benefícios, um por linha.
  const legado = String(cfg.assinatura_beneficios || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return normalizarOferta(bruto, legado.length ? legado : OFERTA_PADRAO.beneficios);
}

async function salvarOferta(dados) {
  const oferta = normalizarOferta(dados, OFERTA_PADRAO.beneficios);
  await db.execute({
    sql: `INSERT INTO configuracoes (chave, valor) VALUES ('assinatura_oferta', ?)
          ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`,
    args: [JSON.stringify(oferta)],
  });
  return oferta;
}

// Desconto (centavos) por ciclo sobre o valor cheio. Sempre deixa pelo menos R$ 1,00.
function calcularDescontoCentavos(valorCheioCentavos, desconto) {
  if (!desconto?.ativo) return 0;
  const bruto = desconto.tipo === 'valor'
    ? Number(desconto.valor_centavos) || 0
    : Math.round(valorCheioCentavos * ((Number(desconto.percentual) || 0) / 100));
  return Math.max(0, Math.min(bruto, valorCheioCentavos - VALOR_MINIMO_CENTAVOS));
}

// Aceita o objeto de desconto direto ({ativo,tipo,...}) ou a oferta legada ({desconto:{...}}).
function precoDaOferta(valorCheioCentavos, descontoOuOferta) {
  const cfg = descontoOuOferta && descontoOuOferta.desconto && typeof descontoOuOferta.desconto === 'object' ? descontoOuOferta.desconto : descontoOuOferta;
  const desconto = calcularDescontoCentavos(valorCheioCentavos, cfg);
  return { valor_cheio_centavos: valorCheioCentavos, desconto_centavos: desconto, valor_centavos: valorCheioCentavos - desconto };
}


// Modalidades oferecidas somente no cadastro de novos alunos. Os valores ficam
// no banco; ao contratar, valor, desconto e limite são copiados para a assinatura.
const CATEGORIAS_ALUNO = ['aluno', 'professor', 'visitante', 'colaborador', 'bolsista'];
const PLANOS_CADASTRO_PADRAO = [
  { id: '12_meses', nome: 'Compromisso de 12 meses', valor_centavos: 6500, limite_cobrancas: 12, ativo: true, desconto: { ativo: false, tipo: 'percentual', percentual: 0, valor_centavos: 0 } },
  { id: 'mensal_livre', nome: 'Mensal sem fidelidade', valor_centavos: 7000, limite_cobrancas: null, ativo: true, desconto: { ativo: false, tipo: 'percentual', percentual: 0, valor_centavos: 0 } },
];

function normalizarPlanosCadastro(bruto) {
  const lista = Array.isArray(bruto) ? bruto : PLANOS_CADASTRO_PADRAO;
  const ids = new Set();
  return lista.map((p) => {
    const id = String(p?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const nome = String(p?.nome || '').trim().slice(0, 80);
    const valor = Math.round(Number(p?.valor_centavos) || 0);
    const limiteRaw = p?.limite_cobrancas;
    const limite = limiteRaw == null || limiteRaw === '' || Number(limiteRaw) === 0 ? null : Math.max(1, Math.min(120, Math.round(Number(limiteRaw))));
    const d = p?.desconto && typeof p.desconto === 'object' ? p.desconto : {};
    const tipo = d.tipo === 'valor' ? 'valor' : 'percentual';
    const percentual = Math.max(0, Math.min(90, Number(d.percentual) || 0));
    const valorDesconto = Math.max(0, Math.round(Number(d.valor_centavos) || 0));
    if (!id || !nome || valor < VALOR_MINIMO_CENTAVOS || ids.has(id)) return null;
    ids.add(id);
    // Visibilidade: restrita = só os CPFs listados enxergam/contratam (ex.: aluno de teste). Lista vazia = ninguém
    // além do painel enxerga (rascunho).
    const cpfs = [...new Set((Array.isArray(p?.cpfs_permitidos) ? p.cpfs_permitidos : []).map((x) => String(x).replace(/\D/g, '')).filter((x) => x.length === 11))].slice(0, 50);
    return { id, nome, valor_centavos: valor, limite_cobrancas: limite, ativo: p?.ativo !== false,
      restrito: p?.restrito === true, cpfs_permitidos: cpfs,
      categorias_permitidas: [...new Set((Array.isArray(p?.categorias_permitidas) ? p.categorias_permitidas : []).map((x) => String(x).toLowerCase()).filter((x) => CATEGORIAS_ALUNO.includes(x)))],
      desconto: { ativo: d.ativo === true && (tipo === 'percentual' ? percentual > 0 : valorDesconto > 0), tipo, percentual, valor_centavos: valorDesconto } };
  }).filter(Boolean).slice(0, 12);
}

async function obterPlanosCadastro() {
  const cfg = await lerConfig(['assinatura_planos_cadastro']);
  try { return normalizarPlanosCadastro(cfg.assinatura_planos_cadastro ? JSON.parse(cfg.assinatura_planos_cadastro) : null); }
  catch { return normalizarPlanosCadastro(null); }
}

async function salvarPlanosCadastro(planos) {
  const normalizados = normalizarPlanosCadastro(planos);
  if (!normalizados.length) throw erro('Cadastre ao menos uma modalidade válida.', 400);
  await db.execute({
    sql: "INSERT INTO configuracoes (chave, valor) VALUES ('assinatura_planos_cadastro', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
    args: [JSON.stringify(normalizados)],
  });
  return normalizados;
}

// Uma modalidade restrita só é visível/contratável por quem tem o CPF na lista OU pertence a uma das
// categorias liberadas (ex.: só "professor"). O painel (admin=true) enxerga todas.
function modalidadeVisivelPara(p, { cpf = null, categoria = null, admin = false } = {}) {
  if (!p.ativo && !admin) return false;
  if (admin || !p.restrito) return true;
  const digitos = String(cpf || '').replace(/\D/g, '');
  if (digitos.length === 11 && (p.cpfs_permitidos || []).includes(digitos)) return true;
  return !!categoria && (p.categorias_permitidas || []).includes(String(categoria).toLowerCase());
}

// CPF e categoria do aluno, por id ou por CPF (só dígitos). Sem aluno → valores nulos.
async function identidadeDoAluno({ alunoId = null, cpf = null } = {}) {
  try {
    if (alunoId) {
      const r = await db.execute({ sql: 'SELECT cpf, categoria FROM alunos WHERE id = ?', args: [alunoId] });
      return { cpf: r.rows[0]?.cpf || null, categoria: r.rows[0]?.categoria || null };
    }
    const digitos = String(cpf || '').replace(/\D/g, '');
    if (digitos.length !== 11) return { cpf: null, categoria: null };
    const r = await db.execute({
      sql: "SELECT cpf, categoria FROM alunos WHERE replace(replace(replace(cpf, '.', ''), '-', ''), ' ', '') = ? LIMIT 1",
      args: [digitos],
    });
    return { cpf: digitos, categoria: r.rows[0]?.categoria || null };
  } catch { return { cpf: null, categoria: null }; }
}

// ── Combos (adicional mensal embutido na assinatura, ex.: avaliação física a cada 90 dias) ─────────────────
// Configuráveis em Configurações (chave `assinatura_combos`). O valor do combo é o adicional por mês somado ao da
// modalidade: ex. avaliação de R$ 120 em 3 meses = +R$ 40/mês. Ao contratar, id, nome e adicional ficam gravados na
// assinatura; mudar o combo depois não altera contratos existentes.
const COMBOS_PADRAO = [
  { id: 'avaliacao', nome: 'Plano + avaliação física', adicional_centavos: 4000, ativo: true },
  { id: 'avaliacao_completa', nome: 'Plano + avaliação completa', adicional_centavos: 5000, ativo: true },
];

function normalizarCombos(bruto) {
  const lista = Array.isArray(bruto) ? bruto : COMBOS_PADRAO;
  const ids = new Set();
  return lista.map((c) => {
    const id = String(c?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const nome = String(c?.nome || '').trim().slice(0, 80);
    const adicional = Math.round(Number(c?.adicional_centavos) || 0);
    if (!id || !nome || adicional < 0 || adicional > 1000000 || ids.has(id) || id === 'nenhum') return null;
    ids.add(id);
    // Mesma regra das modalidades: restrito = só os CPFs/categorias listados enxergam e contratam (ex.: teste, professores).
    const cpfs = [...new Set((Array.isArray(c?.cpfs_permitidos) ? c.cpfs_permitidos : []).map((x) => String(x).replace(/\D/g, '')).filter((x) => x.length === 11))].slice(0, 50);
    const categorias = [...new Set((Array.isArray(c?.categorias_permitidas) ? c.categorias_permitidas : []).map((x) => String(x).toLowerCase()).filter((x) => CATEGORIAS_ALUNO.includes(x)))];
    return { id, nome, adicional_centavos: adicional, ativo: c?.ativo !== false, restrito: c?.restrito === true, cpfs_permitidos: cpfs, categorias_permitidas: categorias };
  }).filter(Boolean).slice(0, 6);
}

async function obterCombos() {
  const cfg = await lerConfig(['assinatura_combos']);
  try { return normalizarCombos(cfg.assinatura_combos ? JSON.parse(cfg.assinatura_combos) : null); }
  catch { return normalizarCombos(null); }
}

async function salvarCombos(combos) {
  const normalizados = normalizarCombos(combos);
  await db.execute({
    sql: "INSERT INTO configuracoes (chave, valor) VALUES ('assinatura_combos', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor",
    args: [JSON.stringify(normalizados)],
  });
  return normalizados;
}

// Combo escolhido ('' / 'nenhum' / ausente = só o plano). Lança 404 se não existir, estiver desativado ou for restrito
// a outras pessoas (admin=true, no painel, enxerga todos).
async function buscarCombo(id, { alunoId = null, cpf = null, admin = false } = {}) {
  const chave = String(id || '').trim().toLowerCase();
  if (!chave || chave === 'nenhum') return null;
  const c = (await obterCombos()).find((x) => x.id === chave && (x.ativo || admin));
  const identidade = c && c.restrito && !admin ? await identidadeDoAluno({ alunoId, cpf }) : { cpf, categoria: null };
  if (!c || !modalidadeVisivelPara(c, { ...identidade, admin })) throw erro('Este combo não está disponível. Atualize a página e escolha outra opção.', 404);
  return c;
}

async function listarCombosPublicos({ alunoId = null, cpf = null } = {}) {
  const combos = (await obterCombos()).filter((c) => c.ativo);
  const identidade = combos.some((c) => c.restrito) ? await identidadeDoAluno({ alunoId, cpf }) : { cpf, categoria: null };
  return combos.filter((c) => modalidadeVisivelPara(c, identidade)).map((c) => ({ id: c.id, nome: c.nome, adicional_centavos: c.adicional_centavos }));
}

async function listarPlanosCadastroPublicos({ cpf = null, alunoId = null } = {}) {
  // Recurso desligado (MERCADOPAGO_ASSINATURAS != 1): não oferece nada ao aluno.
  if (!habilitado()) return [];
  const planos = await obterPlanosCadastro();
  const identidade = planos.some((p) => p.ativo && p.restrito) ? await identidadeDoAluno({ alunoId, cpf }) : { cpf, categoria: null };
  const combosAtivos = await listarCombosPublicos({ alunoId, cpf });
  return planos.filter((p) => p.ativo && modalidadeVisivelPara(p, identidade)).map(p => {
    const preco = precoDaOferta(p.valor_centavos, p.desconto);
    return { id: p.id, nome: p.nome, valor_centavos: p.valor_centavos, valor_final_centavos: preco.valor_centavos,
      desconto_centavos: preco.desconto_centavos, limite_cobrancas: p.limite_cobrancas,
      combos: combosAtivos.map((c) => ({ id: c.id, nome: c.nome, adicional_centavos: c.adicional_centavos, valor_total_centavos: preco.valor_centavos + c.adicional_centavos })) };
  });
}

async function buscarPlanoCadastro(id, { alunoId = null, cpf = null, admin = false } = {}) {
  const p = (await obterPlanosCadastro()).find(x => x.id === id && (x.ativo || admin));
  const identidade = p && p.restrito && !admin ? await identidadeDoAluno({ alunoId, cpf }) : { cpf, categoria: null };
  if (!p || !modalidadeVisivelPara(p, { ...identidade, admin })) throw erro('Esta modalidade de recorrência não está disponível. Atualize a página e escolha outra opção.', 404);
  return p;
}

function formatarValorParaDescricao(centavos) {
  return 'R$ ' + (Number(centavos || 0) / 100).toFixed(2).replace('.', ',');
}

// ── Criar / listar / cancelar ───────────────────────────────────────────────

// Nome da assinatura no Mercado Pago: o MP recusa mais de 60 caracteres ("reason has more than 60 characters").
// Escolhe a versão mais completa que cabe; se nem a mais curta couber, corta com reticências.
const LIMITE_RAZAO_MP = 60;
function razaoDaAssinatura({ plano = '', modalidade = null, combo = null, valorCentavos = null, aluno = null }) {
  const limpo = (x) => String(x || '').replace(/[\s-]+$/g, '').trim();
  const comboCurto = combo ? limpo(String(combo).replace(/^Plano \+ /i, '')) : null;
  const preco = valorCentavos != null ? formatarValorParaDescricao(valorCentavos) + '/mês' : null;
  const candidatos = modalidade
    ? [
      [limpo(plano), limpo(modalidade), comboCurto && '+ ' + comboCurto, preco && '— ' + preco],
      [limpo(modalidade), comboCurto && '+ ' + comboCurto, preco && '— ' + preco],
      [limpo(modalidade), comboCurto && '+ ' + comboCurto],
      [limpo(modalidade)],
    ]
    : [[limpo(plano), aluno && '— ' + limpo(aluno)], [limpo(plano)]];
  const montar = (partes) => partes.filter(Boolean).join(' ').replace(/ — — /g, ' — ');
  for (const c of candidatos) { const t = montar(c); if (t && t.length <= LIMITE_RAZAO_MP) return t; }
  const ultimo = montar(candidatos[candidatos.length - 1]) || 'Mensalidade';
  return ultimo.length <= LIMITE_RAZAO_MP ? ultimo : ultimo.slice(0, LIMITE_RAZAO_MP - 1) + '…';
}

async function criarAssinatura({ matriculaId, baseUrl, modalidade = null, dataPrimeiraCobranca = null, cobrancaInicialId = null, valorAnteriorCentavos = null, statusAnteriorCobranca = null, vencimentoAnterior = null, cobrancaInicialCriada = false, permitirMatriculaPendente = false, combo = null, origem = 'painel' }) {
  if (!habilitado()) throw erro('Assinaturas do Mercado Pago estão desligadas (MERCADOPAGO_ASSINATURAS).', 503);

  const r = await db.execute({
    sql: `SELECT m.id, m.status, m.aluno_id, p.nome AS plano_nome, p.tipo, p.valor_centavos,
                 a.nome AS aluno_nome, a.email, a.telefone
          FROM matriculas m
          JOIN planos p ON p.id = m.plano_id
          JOIN alunos a ON a.id = m.aluno_id
          WHERE m.id = ?`,
    args: [matriculaId],
  });
  const m = r.rows[0];
  if (!m) throw erro('Matrícula não encontrada.', 404);
  if (m.status !== 'ativa' && !(permitirMatriculaPendente && modalidade && m.status === 'pendente')) throw erro('Só matrícula ativa pode ter assinatura.', 409);
  if (!modalidade && !TIPOS_RECORRENTES.includes(m.tipo)) throw erro('O plano desta matrícula não é recorrente.', 409);
  if (!m.email) throw erro('O aluno precisa ter e-mail cadastrado — o Mercado Pago exige.', 400);

  const existente = await db.execute({
    sql: `SELECT id FROM assinaturas_mp WHERE matricula_id = ? AND status IN ('pending', 'authorized', 'paused')`,
    args: [matriculaId],
  });
  if (existente.rows.length) throw erro('Esta matrícula já tem uma assinatura ativa ou aguardando o cartão.', 409);

  const oferta = await obterOferta();
  // Só o fluxo de NOVO cadastro usa a tabela configurável. A oferta de migração
  // para alunos existentes mantém as condições antigas e independentes.
  const planoCadastro = modalidade ? await buscarPlanoCadastro(modalidade, { admin: true }) : null; // quem chama já validou a visibilidade
  const precoBase = planoCadastro
    ? precoDaOferta(Number(planoCadastro.valor_centavos), planoCadastro.desconto)
    : precoDaOferta(Number(m.valor_centavos), oferta);
  // Combo (ex.: avaliação física): o adicional entra no valor mensal cobrado (o desconto da modalidade vale só para a base).
  const adicionalCombo = planoCadastro && combo ? Number(combo.adicional_centavos) : 0;
  const preco = { ...precoBase, valor_centavos: precoBase.valor_centavos + adicionalCombo, valor_cheio_centavos: precoBase.valor_cheio_centavos + adicionalCombo };

  const id = uuid();
  const frequenciaMeses = modalidade ? 1 : MESES_POR_TIPO[m.tipo];
  const limiteCobrancas = planoCadastro ? planoCadastro.limite_cobrancas : null;
  const hojeCobranca = new Date().toISOString().slice(0, 10);
  const dataInicioMP = dataPrimeiraCobranca && dataPrimeiraCobranca > hojeCobranca
    ? `${dataPrimeiraCobranca}T12:00:00.000-03:00` // meio-dia de Brasília: o dia não "escorrega" para o anterior se o MP converter o fuso
    : null;
  console.log('[assinaturas] criando assinatura no MP:', { modalidade: modalidade || 'legado', valor_centavos: preco.valor_centavos, primeira_cobranca_pedida: dataPrimeiraCobranca, start_date_enviado: dataInicioMP || 'nenhum (cobra ao cadastrar o cartão)' });
  const mp = await mercadopago.criarAssinaturaPendente({
    razao: modalidade
      ? razaoDaAssinatura({ plano: m.plano_nome, modalidade: planoCadastro.nome, combo: adicionalCombo ? combo.nome : null, valorCentavos: preco.valor_centavos })
      : razaoDaAssinatura({ plano: m.plano_nome, aluno: m.aluno_nome }),
    valorCentavos: preco.valor_centavos,
    frequenciaMeses,
    emailPagador: m.email,
    referenciaExterna: id,
    urlRetorno: urlRetorno(baseUrl, id),
    dataInicio: dataInicioMP,
    limiteCobrancas,
  });
  if (!mp?.id) throw erro('Mercado Pago não devolveu o id da assinatura.', 502);

  await db.execute({
    sql: `INSERT INTO assinaturas_mp (id, matricula_id, aluno_id, preapproval_id, status, valor_centavos, valor_cheio_centavos, desconto_centavos, frequencia_meses, modalidade, limite_cobrancas, cobrancas_processadas, data_primeira_cobranca, cobranca_inicial_id, valor_anterior_centavos, status_anterior_cobranca, vencimento_anterior, cobranca_inicial_criada, init_point, combo_id, combo_nome, adicional_centavos, origem)
          VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, matriculaId, m.aluno_id, String(mp.id), preco.valor_centavos, preco.valor_cheio_centavos, preco.desconto_centavos, frequenciaMeses, modalidade || 'legado', limiteCobrancas, dataPrimeiraCobranca, cobrancaInicialId, valorAnteriorCentavos, statusAnteriorCobranca, vencimentoAnterior, cobrancaInicialCriada ? 1 : 0, mp.init_point || null, adicionalCombo ? combo.id : null, adicionalCombo ? combo.nome : null, adicionalCombo, origem === 'portal' ? 'portal' : 'painel'],
  });

  const oUrl = urlOferta(baseUrl, id);
  const telefone = normalizarTelefone(m.telefone);
  const mensagem = `Oi, ${primeiroNome(m.aluno_nome)}! 💪 Deixe sua mensalidade no automático${preco.desconto_centavos ? ' e ganhe desconto' : ''}. Veja como é rápido: ${oUrl}`;
  return {
    id,
    preapproval_id: String(mp.id),
    init_point: mp.init_point || null,
    oferta_url: oUrl,
    whatsapp_link: telefone ? `https://wa.me/${telefone}?text=${encodeURIComponent(mensagem)}` : null,
    status: 'pending',
    ...preco,
  };
}

async function listar({ matriculaId }) {
  const r = await db.execute({
    sql: `SELECT id, matricula_id, aluno_id, preapproval_id, status, valor_centavos, valor_cheio_centavos, desconto_centavos,
                 frequencia_meses, modalidade, combo_id, combo_nome, limite_cobrancas, cobrancas_processadas, init_point, criado_em, atualizado_em
          FROM assinaturas_mp WHERE matricula_id = ? ORDER BY criado_em DESC`,
    args: [matriculaId],
  });
  return r.rows;
}

// Descrição das contas geradas pela assinatura: usa o NOME da modalidade (e não o código interno).
async function descricaoDaRecorrencia(modalidade, comboNome = null) {
  let nome = String(modalidade || 'mensal');
  try { nome = (await obterPlanosCadastro()).find((p) => p.id === modalidade)?.nome || nome; } catch { /* usa o código */ }
  return 'Recorrência - ' + nome + (comboNome ? ' + ' + comboNome : '');
}

// Devolve a cobrança do cadastro ao estado de antes do checkout (valor, status e
// vencimento originais — regra normal 10/20). Usado em cancelamento, recusa e expiração.
async function restaurarCobrancaInicial(a) {
  if (!a?.cobranca_inicial_id) return;
  if (Number(a.cobranca_inicial_criada) === 1) {
    await db.execute({ sql: `UPDATE cobrancas SET status = 'cancelado' WHERE id = ? AND status IN ('pendente','atrasado')`, args: [a.cobranca_inicial_id] });
    return;
  }
  if (a.valor_anterior_centavos == null) return;
  await db.execute({
    sql: `UPDATE cobrancas SET valor_centavos = ?, status = ?, vencimento = COALESCE(?, vencimento)
          WHERE id = ? AND status IN ('pendente','atrasado')`,
    args: [a.valor_anterior_centavos, a.status_anterior_cobranca || 'pendente', a.vencimento_anterior || null, a.cobranca_inicial_id],
  });
}

// Marca (em `row.recorrencia`) as linhas que pertencem a uma matrícula com assinatura no cartão,
// para o painel distinguir "recorrência" de "plano normal". `campoMatricula` = nome da coluna do id.
// Se a tabela ainda não existe (migração pendente) ou o recurso falha, devolve as linhas sem marca.
async function anexarRecorrencia(rows, campoMatricula = 'matricula_id') {
  if (!rows?.length) return rows;
  let subs;
  try {
    subs = await db.execute({
      sql: `SELECT matricula_id, modalidade, combo_nome, status, limite_cobrancas, cobrancas_processadas
            FROM assinaturas_mp WHERE status IN ('pending', 'authorized', 'paused', 'completed') ORDER BY criado_em ASC`,
      args: [], // o cliente do Turso exige `args`, mesmo vazio
    });
  } catch (err) {
    if (/no such table: assinaturas_mp/i.test(String(err.message))) return rows;
    throw err;
  }
  if (!subs.rows.length) return rows;
  const nomes = {};
  try { for (const p of await obterPlanosCadastro()) nomes[p.id] = p.nome; } catch { /* sem nomes: usa o id */ }
  const porMatricula = new Map(); // a mais recente vence (ORDER BY criado_em ASC)
  for (const x of subs.rows) {
    porMatricula.set(x.matricula_id, {
      modalidade: x.modalidade,
      combo_nome: x.combo_nome || null,
      nome: x.modalidade === 'legado' ? 'Cartão automático' : (nomes[x.modalidade] || x.modalidade),
      status: x.status,
      limite_cobrancas: x.limite_cobrancas == null ? null : Number(x.limite_cobrancas),
      cobrancas_processadas: Number(x.cobrancas_processadas || 0),
    });
  }
  for (const row of rows) row.recorrencia = porMatricula.get(row[campoMatricula]) || null;
  return rows;
}

// Antes de excluir uma conta que já teve pagamento de assinatura: solta o vínculo do registro do pagamento
// (que referencia a conta) para o banco aceitar a exclusão. O registro do pagamento é mantido (idempotência).
async function desvincularCobranca(cobrancaId) {
  try {
    await db.execute({ sql: 'UPDATE assinaturas_mp_pagamentos SET cobranca_id = NULL WHERE cobranca_id = ?', args: [cobrancaId] });
    await db.execute({ sql: 'UPDATE assinaturas_mp SET cobranca_inicial_id = NULL WHERE cobranca_inicial_id = ?', args: [cobrancaId] });
  } catch (err) {
    if (/no such table: assinaturas_mp/i.test(String(err.message))) return; // recurso nunca migrado
    throw err;
  }
}

// O aluno escolheu pagar em Pix: cancela a tentativa de cartão que estava pendente (sem cobrar nada).
async function cancelarPendentesDasMatriculas(matriculaIds) {
  if (!habilitado() || !matriculaIds?.length) return 0;
  let n = 0;
  for (const matriculaId of new Set(matriculaIds.filter(Boolean))) {
    let r;
    try {
      r = await db.execute({ sql: `SELECT id FROM assinaturas_mp WHERE matricula_id = ? AND status = 'pending'`, args: [matriculaId] });
    } catch (err) {
      if (/no such table: assinaturas_mp/i.test(String(err.message))) return 0;
      throw err;
    }
    for (const a of r.rows) {
      try { await cancelar({ assinaturaId: a.id }); n++; }
      catch (err) { console.error('[assinaturas] não foi possível cancelar checkout pendente', a.id, err.message); }
    }
  }
  return n;
}

// O aluno voltou ao portal sem terminar o cartão: cancela a tentativa pendente dele (origem portal) parada há mais de
// `minutos` e devolve tudo ao normal. Não mexe em links gerados pela recepção.
async function cancelarPendentesOciosasDoAluno(alunoId, minutos = 15) {
  if (!habilitado() || !alunoId) return 0;
  let r;
  try {
    r = await db.execute({
      sql: `SELECT id FROM assinaturas_mp WHERE aluno_id = ? AND status = 'pending' AND origem = 'portal' AND criado_em <= datetime('now', ?)`,
      args: [alunoId, `-${Math.max(1, Number(minutos) || 15)} minutes`],
    });
  } catch (err) {
    if (/no such (table|column)/i.test(String(err.message))) return 0;
    throw err;
  }
  let n = 0;
  for (const a of r.rows) {
    try { await cancelar({ assinaturaId: a.id }); n++; }
    catch (err) { console.error('[assinaturas] não foi possível cancelar checkout ocioso', a.id, err.message); }
  }
  return n;
}

// Recorrência encerrada com a matrícula seguindo: volta a valer a regra normal
// (renovação automática do sistema, vencimentos dia 10/20, pagamento Pix/balcão).
// Apaga só as contas em aberto criadas pela assinatura (provedor 'assinatura_mp');
// as pagas ficam no histórico e o gerador normal retoma a partir da última paga.
async function reverterParaPlanoNormal(a) {
  await db.execute({
    sql: `DELETE FROM cobrancas WHERE matricula_id = ? AND provedor = 'assinatura_mp' AND status IN ('pendente','atrasado')`,
    args: [a.matricula_id],
  });
  await db.execute({ sql: `UPDATE matriculas SET renovacao_automatica = 1 WHERE id = ? AND status = 'ativa'`, args: [a.matricula_id] });
}

// Cancela no MP de forma idempotente: se o MP diz que a assinatura JÁ está cancelada (ex.: ele mesmo a cancelou
// depois de um pagamento recusado), isso é o resultado desejado — segue limpando o lado do sistema.
async function cancelarNoMp(preapprovalId) {
  try {
    return await mercadopago.cancelarAssinatura(preapprovalId);
  } catch (err) {
    if (/cancelled preapproval|already cancel|can not modify a cancel/i.test(String(err?.message || ''))) {
      console.warn('[assinaturas] já estava cancelada no Mercado Pago:', preapprovalId);
      return { status: 'cancelled' };
    }
    throw err;
  }
}

// ── Fidelidade e direito à avaliação (combos) ───────────────────────────────

const DIAS_ARREPENDIMENTO = 7;
const CADENCIA_AVALIACAO_DIAS = 90;
// A renovação pode acontecer um pouco antes de completar os 90 dias: a nova avaliação já pode abrir nos últimos 15 dias
// (mesma janela de aviso do portal), para a recepção acompanhar.
const ANTECEDENCIA_AVALIACAO_DIAS = 15;

function somarDiasISO(iso, dias) {
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function ehFidelidade(a) { return Number(a.limite_cobrancas) >= 12; }

// O SQLite grava datetime('now') em UTC ("YYYY-MM-DD HH:MM:SS"). Entre 21:00 e 23:59 em Brasília a data UTC já é a do dia
// seguinte, e comparar essa data com "hoje em Brasília" fazia uma recorrência ativada hoje parecer de amanhã (o direito à
// avaliação só aparecia depois da meia-noite). Converte para a data de Brasília antes de comparar.
function dataBrasiliaDeUtc(valor) {
  const t = String(valor || '').trim();
  if (t.length <= 10) return t;                                   // já é só uma data
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(t) ? t : `${t.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? t.slice(0, 10) : new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

async function datasDosPagamentos(assinaturaId) {
  const r = await db.execute({
    sql: 'SELECT criado_em FROM assinaturas_mp_pagamentos WHERE assinatura_id = ? ORDER BY criado_em ASC, rowid ASC',
    args: [assinaturaId],
  });
  return r.rows.map((x) => dataBrasiliaDeUtc(x.criado_em));
}

// Multa de cancelamento do compromisso de 12 meses: devolver o desconto recebido (desconto por mês x meses
// cobrados). Sem multa: sem fidelidade, nada cobrado ainda, contrato concluído ou até 7 dias da 1ª cobrança.
async function previaCancelamento(a) {
  const base = { fidelidade: ehFidelidade(a), multa_centavos: 0, meses_cobrados: Number(a.cobrancas_processadas) || 0, desconto_mensal_centavos: Number(a.desconto_centavos) || 0, motivo: null };
  if (!base.fidelidade) return { ...base, motivo: 'sem_fidelidade' };
  if (['pending', 'cancelled'].includes(a.status)) return { ...base, motivo: 'sem_cobranca' };
  if (base.meses_cobrados >= Number(a.limite_cobrancas)) return { ...base, motivo: 'contrato_concluido' };
  const datas = await datasDosPagamentos(a.id);
  if (!datas.length) return { ...base, motivo: 'sem_cobranca' };
  if (hojeBrasilia() <= somarDiasISO(datas[0], DIAS_ARREPENDIMENTO)) return { ...base, motivo: 'arrependimento', arrependimento_ate: somarDiasISO(datas[0], DIAS_ARREPENDIMENTO) };
  return { ...base, multa_centavos: base.desconto_mensal_centavos * base.meses_cobrados, motivo: 'devolucao_desconto' };
}

// Direito à avaliação física a cada 90 dias, para quem contratou combo.
// Liberado: 12 meses → na adesão; sem fidelidade → após a 3ª cobrança paga.
// Avaliação ainda válida (feita há menos de 90 dias) só libera ao vencer.
async function direitoAvaliacao({ alunoId }) {
  const r = await db.execute({
    sql: `SELECT * FROM assinaturas_mp WHERE aluno_id = ? AND combo_id IS NOT NULL AND status IN ('authorized','paused') ORDER BY criado_em DESC LIMIT 1`,
    args: [alunoId],
  });
  const a = r.rows[0];
  if (!a) return { tem_combo: false };
  const datas = await datasDosPagamentos(a.id);
  let liberadoEm = null;
  // 12 meses: libera na adesão (cartão cadastrado e assinatura ativa), mesmo que a 1ª cobrança esteja agendada para depois.
  if (ehFidelidade(a)) liberadoEm = datas[0] || dataBrasiliaDeUtc(a.atualizado_em || a.criado_em) || hojeBrasilia();
  else if (datas.length >= 3) liberadoEm = datas[2];
  const resp = { tem_combo: true, combo_nome: a.combo_nome, fidelidade: ehFidelidade(a), cobrancas_pagas: datas.length, liberado_em: liberadoEm, disponivel: false, disponivel_em: null, motivo: null };
  if (!liberadoEm) { resp.motivo = 'aguardando_terceira_cobranca'; resp.faltam_cobrancas = Math.max(0, 3 - datas.length); return resp; }
  let ultima = null;
  try {
    const u = await db.execute({
      sql: `SELECT MAX(av.data) AS data FROM avaliacoes av JOIN avaliandos a2 ON a2.id = av.avaliando_id WHERE a2.origem = 'academia' AND a2.externo_id = ?`,
      args: [alunoId],
    });
    ultima = u.rows[0]?.data ? String(u.rows[0].data).slice(0, 10) : null;
  } catch { /* AvaliaPro ausente: ignora */ }
  if (!ultima) {
    const u2 = await db.execute({ sql: 'SELECT MAX(data_avaliacao) AS data FROM avaliacoes_fisicas WHERE aluno_id = ?', args: [alunoId] });
    ultima = u2.rows[0]?.data ? String(u2.rows[0].data).slice(0, 10) : null;
  }
  const vencimentoDaUltima = ultima ? somarDiasISO(ultima, CADENCIA_AVALIACAO_DIAS) : null;
  const abreEm = vencimentoDaUltima ? somarDiasISO(vencimentoDaUltima, -ANTECEDENCIA_AVALIACAO_DIAS) : null;
  const disponivelEm = abreEm && abreEm > liberadoEm ? abreEm : liberadoEm;
  resp.disponivel_em = disponivelEm;
  resp.ultima_avaliacao = ultima;
  resp.disponivel = hojeBrasilia() >= disponivelEm;
  resp.motivo = resp.disponivel ? null : 'avaliacao_vigente';
  return resp;
}

// Quando o direito à avaliação do combo está liberado, abre o passo a passo que o sistema já usa para avaliações
// (Pendências: avaliação realizada, treino prescrito, teste de força, treino aplicado). A cobrança continua sendo uma só, a
// da recorrência (plano + avaliação): não cria conta à parte. Uma vez por ciclo de 90 dias, e nunca se esse aluno já tem
// um passo a passo recente (de qualquer origem).
async function gerarAvaliacaoDoCombo(alunoId) {
  try {
    const d = await direitoAvaliacao({ alunoId });
    if (!d.tem_combo || !d.disponivel) return null;
    const recente = await db.execute({
      sql: `SELECT 1 FROM avaliacao_pipeline WHERE aluno_id = ? AND data_avaliacao > date('now', '-${CADENCIA_AVALIACAO_DIAS - ANTECEDENCIA_AVALIACAO_DIAS} days') LIMIT 1`,
      args: [alunoId],
    });
    if (recente.rows.length) return null;
    const hoje = hojeBrasilia();
    await db.execute({
      sql: 'INSERT INTO avaliacao_pipeline (id, aluno_id, data_avaliacao, criado_por) VALUES (?, ?, ?, NULL)',
      args: [uuid(), alunoId, hoje],
    });
    return { data: hoje };
  } catch (err) {
    console.error('[assinaturas] falha ao gerar a avaliação do combo:', err.message);
    return null;
  }
}

// Varre quem tem combo ativo e gera a avaliação de quem acabou de ficar liberado (adesão, 3ª cobrança, nova janela de 90 dias).
async function gerarAvaliacoesPendentesDosCombos() {
  const r = await db.execute({
    sql: `SELECT DISTINCT aluno_id FROM assinaturas_mp WHERE combo_id IS NOT NULL AND status IN ('authorized', 'paused')`,
    args: [],
  }).catch(() => ({ rows: [] }));
  let geradas = 0;
  for (const l of r.rows) if (await gerarAvaliacaoDoCombo(l.aluno_id)) geradas += 1;
  return geradas;
}

async function previaCancelamentoPorId(assinaturaId) {
  const r = await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE id = ?', args: [assinaturaId] });
  if (!r.rows[0]) throw erro('Assinatura não encontrada.', 404);
  return previaCancelamento(r.rows[0]);
}

async function lancarMultaDeFidelidade(a, multaCentavos) {
  const id = require('crypto').randomUUID();
  await db.execute({
    sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, status, provedor, descricao, vencimento)
          VALUES (?, ?, ?, ?, 'pendente', 'manual', ?, ?)`,
    args: [id, a.aluno_id, a.matricula_id, multaCentavos, 'Serviço - Devolução do desconto da fidelidade (' + a.cobrancas_processadas + ' meses)', somarDiasISO(hojeBrasilia(), 7)],
  });
  return id;
}


async function cancelar({ assinaturaId, encerrarMatricula = false, isentarMulta = false }) {
  if (!habilitado()) throw erro('Assinaturas do Mercado Pago estão desligadas (MERCADOPAGO_ASSINATURAS).', 503);
  const r = await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE id = ?', args: [assinaturaId] });
  const a = r.rows[0];
  if (!a) throw erro('Assinatura não encontrada.', 404);
  if (a.status === 'cancelled' || a.status === 'completed') return { id: a.id, status: a.status };
  const previa = await previaCancelamento(a);
  await cancelarNoMp(a.preapproval_id);
  await atualizarStatus(a.preapproval_id, 'cancelled');
  let multa = null;
  if (previa.multa_centavos > 0 && !isentarMulta) multa = { cobranca_id: await lancarMultaDeFidelidade(a, previa.multa_centavos), valor_centavos: previa.multa_centavos };
  // Checkout pendente ainda não migrou a matrícula nem encerrou a modalidade atual.
  if (a.status === 'pending') {
    await restaurarCobrancaInicial(a);
    return { id: a.id, status: 'cancelled' };
  }
  // Recorrência de novo cadastro: cancelar = voltar ao plano normal (a matrícula segue
  // ativa pela regra de hoje). Só encerra o acesso se pedirem explicitamente.
  if (a.modalidade && a.modalidade !== 'legado' && !encerrarMatricula) {
    await reverterParaPlanoNormal(a);
    return { id: a.id, status: 'cancelled', voltou_plano_normal: true, multa };
  }
  const ultimaPaga = await db.execute({
    sql: `SELECT vencimento FROM cobrancas WHERE matricula_id = ? AND status = 'pago' ORDER BY vencimento DESC, pago_em DESC LIMIT 1`,
    args: [a.matricula_id],
  });
  const hoje = new Date().toISOString().slice(0, 10);
  const fimAcesso = ultimaPaga.rows[0]?.vencimento
    ? somarMesesISO(String(ultimaPaga.rows[0].vencimento), 1)
    : hoje;
  await db.execute({
    sql: `UPDATE matriculas SET data_fim = ?, renovacao_automatica = 0 WHERE id = ?`,
    args: [fimAcesso, a.matricula_id],
  });
  await db.execute({
    sql: `UPDATE cobrancas SET status = 'cancelado' WHERE matricula_id = ? AND status IN ('pendente', 'atrasado') AND vencimento >= date('now')`,
    args: [a.matricula_id],
  });
  return { id: a.id, status: 'cancelled', acesso_ate: fimAcesso, multa };
}

async function atualizarStatus(preapprovalId, status) {
  const permitido = ['pending', 'authorized', 'paused', 'cancelled', 'completed'];
  if (!permitido.includes(status)) return;
  await db.execute({
    sql: `UPDATE assinaturas_mp SET status = ?, atualizado_em = datetime('now') WHERE preapproval_id = ? AND (status != 'completed' OR ? = 'completed')`,
    args: [status, String(preapprovalId), status],
  });
  // Cartão cadastrado (assinatura ativa): a conta que ele vai cobrar passa a mostrar o valor da assinatura, e não o
  // valor antigo do plano. Só mexe em conta ainda pendente com vencimento futuro (a de hoje segue a regra da baixa).
  if (status === 'authorized') {
    await db.execute({
      sql: `UPDATE cobrancas SET valor_centavos = (SELECT s.valor_centavos FROM assinaturas_mp s WHERE s.preapproval_id = ?)
            WHERE id = (SELECT s.cobranca_inicial_id FROM assinaturas_mp s WHERE s.preapproval_id = ?)
              AND status = 'pendente' AND vencimento > date('now')`,
      args: [String(preapprovalId), String(preapprovalId)],
    }).catch(() => {});
    // combo com direito liberado (ex.: 12 meses na adesão): abre a avaliação e o passo a passo em Pendências
    const quem = await db.execute({ sql: 'SELECT aluno_id FROM assinaturas_mp WHERE preapproval_id = ?', args: [String(preapprovalId)] }).catch(() => ({ rows: [] }));
    if (quem.rows[0]) await gerarAvaliacaoDoCombo(quem.rows[0].aluno_id);
  }
}

// ── Baixa automática ────────────────────────────────────────────────────────

// Dá baixa na conta em aberto MAIS ANTIGA da matrícula. Só chamada com pagamento
// já confirmado como aprovado na API do MP (nunca direto do corpo do webhook).
//
// Valor pago x valor da conta:
//   • pago >= conta                         → baixa normal;
//   • pago = conta − desconto da assinatura → reduz o valor da conta pelo desconto
//     (mesma convenção do pagamento manual com desconto) e baixa;
//   • qualquer outra diferença              → NÃO baixa: registra "valor_divergente"
//     para conferência humana (ex.: plano reajustado depois de assinar).
async function baixarParcela({ assinatura, paymentId, valorCentavos, metodo }) {
  const ja = await db.execute({
    sql: 'SELECT 1 FROM assinaturas_mp_pagamentos WHERE payment_id = ?',
    args: [String(paymentId)],
  });
  if (ja.rows.length) return { duplicado: true };

  const aberta = await db.execute({
    sql: `SELECT id, aluno_id, valor_centavos, vencimento FROM cobrancas
          WHERE matricula_id = ? AND status IN ('pendente', 'atrasado') AND ${SQL_SO_MENSALIDADE}
          ORDER BY vencimento ASC, criado_em ASC LIMIT 1`,
    args: [assinatura.matricula_id],
  });
  let conta = aberta.rows[0] || null;
  const pago = Number(valorCentavos ?? assinatura.valor_centavos);
  // Adesão sem conta em aberto (a conta não é criada ao abrir a oferta): cria agora, vencendo hoje, para receber esta baixa.
  if (!conta && assinatura.modalidade && assinatura.modalidade !== 'legado') {
    const idNova = uuid();
    const hojeAdesao = new Date().toISOString().slice(0, 10);
    await db.execute({
      sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, status, provedor, descricao, vencimento)
            VALUES (?, ?, ?, ?, 'pendente', 'assinatura_mp', ?, ?)`,
      args: [idNova, assinatura.aluno_id, assinatura.matricula_id, Number(assinatura.valor_centavos), await descricaoDaRecorrencia(assinatura.modalidade, assinatura.combo_nome), hojeAdesao],
    });
    conta = { id: idNova, aluno_id: assinatura.aluno_id, valor_centavos: Number(assinatura.valor_centavos), vencimento: hojeAdesao };
  }

  let baixa = 'sem_cobranca';
  let novoValorConta = null;
  if (conta) {
    const valorConta = Number(conta.valor_centavos);
    const desconto = Number(assinatura.desconto_centavos || 0);
    if (assinatura.modalidade && assinatura.modalidade !== 'legado' && pago === Number(assinatura.valor_centavos)) { baixa = 'baixada'; novoValorConta = pago; }
    else if (pago >= valorConta) baixa = 'baixada';
    else if (desconto > 0 && pago === valorConta - desconto) { baixa = 'baixada'; novoValorConta = pago; }
    else baixa = 'valor_divergente';
  }

  // INSERT OR IGNORE: duas entregas simultâneas do mesmo webhook não baixam duas contas.
  const ins = await db.execute({
    sql: `INSERT OR IGNORE INTO assinaturas_mp_pagamentos (payment_id, assinatura_id, cobranca_id, valor_centavos, baixa)
          VALUES (?, ?, ?, ?, ?)`,
    args: [String(paymentId), assinatura.id, conta?.id || null, pago, baixa],
  });
  if (!ins.rowsAffected) return { duplicado: true };

  if (baixa === 'baixada') {
    if (novoValorConta !== null) {
      await db.execute({ sql: 'UPDATE cobrancas SET valor_centavos = ? WHERE id = ?', args: [novoValorConta, conta.id] });
    }
    // Novo cadastro no cartão: a 1ª conta passa a vencer no dia da adesão (e as seguintes no mesmo dia),
    // sem seguir o 10/20 — isso só volta a valer se a recorrência for cancelada.
    if (assinatura.modalidade && assinatura.modalidade !== 'legado' && !assinatura.data_primeira_cobranca && conta.id === assinatura.cobranca_inicial_id) {
      const hojeAdesao = new Date().toISOString().slice(0, 10);
      await db.execute({ sql: 'UPDATE cobrancas SET vencimento = ? WHERE id = ?', args: [hojeAdesao, conta.id] });
      conta.vencimento = hojeAdesao; // a próxima conta (registrarProximaCobranca) parte da data da adesão
    }
    await db.execute({
      sql: `UPDATE cobrancas SET status = 'pago', metodo_pagamento = ?, pago_em = datetime('now') WHERE id = ?`,
      args: [metodo || 'credit_card', conta.id],
    });
    // Histórico/relatórios financeiros leem pagamentos_cobranca: registra o valor REAL cobrado.
    await db.execute({
      sql: `INSERT INTO pagamentos_cobranca (id, cobranca_id, data, valor_centavos, tipo, conta_corrente)
            VALUES (?, ?, date('now', 'localtime'), ?, 'cartao_credito', NULL)`,
      args: [uuid(), conta.id, pago],
    });
    if (assinatura.modalidade && assinatura.modalidade !== 'legado') {
      await registrarProximaCobranca(assinatura, conta);
    }
  } else if (baixa === 'sem_cobranca') {
    // Primeira cobrança aprovada sem conta aberta: ainda assim ativa a matrícula e agenda o ciclo seguinte.
    if (assinatura.modalidade && assinatura.modalidade !== 'legado') {
      await registrarProximaCobranca(assinatura, { vencimento: new Date().toISOString().slice(0, 10) });
    }
    console.warn(`[assinaturas] parcela ${paymentId} aprovada mas a matrícula ${assinatura.matricula_id} não tem conta em aberto — registrada como "sem_cobranca" para conferência.`);
  } else {
    console.warn(`[assinaturas] parcela ${paymentId} de ${pago} centavos não bate com a conta ${conta.id} (${conta.valor_centavos}) — NÃO baixada, conferir manualmente.`);
  }
  if (!(assinatura.limite_cobrancas && Number(assinatura.cobrancas_processadas || 0) + 1 >= Number(assinatura.limite_cobrancas))) {
    await atualizarStatus(assinatura.preapproval_id, 'authorized');
  }
  return { baixada: baixa === 'baixada', cobrancaId: conta?.id || null, alunoId: assinatura.aluno_id };
}

async function registrarProximaCobranca(assinatura, cobrancaAtual) {
  await db.execute({
    sql: `UPDATE assinaturas_mp SET cobrancas_processadas = cobrancas_processadas + 1, atualizado_em = datetime('now') WHERE id = ?`,
    args: [assinatura.id],
  });
  const lida = await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE id = ?', args: [assinatura.id] });
  const a = lida.rows[0];
  if (!a) return;
  await db.execute({ sql: 'UPDATE matriculas SET renovacao_automatica = 0 WHERE id = ?', args: [a.matricula_id] });
  const quantidade = Number(a.cobrancas_processadas || 0);
  const limite = a.limite_cobrancas == null ? null : Number(a.limite_cobrancas);
  const hoje = new Date().toISOString().slice(0, 10);
  const baseVencimento = String(cobrancaAtual.vencimento || hoje).slice(0, 10);
  let proximoVencimento = somarMesesISO(baseVencimento < hoje ? hoje : baseVencimento, 1);
  // A assinatura substitui a geração automática tradicional de cobranças
  // (renovacao_automatica fica desligada). Portanto, cada parcela aprovada
  // precisa estender a validade da matrícula até o próximo vencimento.
  await db.execute({
    sql: `UPDATE matriculas SET data_fim = ?, status = CASE WHEN status = 'pendente' THEN 'ativa' ELSE status END WHERE id = ?`,
    args: [proximoVencimento, a.matricula_id],
  });
  if (limite && quantidade >= limite) {
    await db.execute({
      sql: `UPDATE cobrancas SET status = 'cancelado' WHERE matricula_id = ? AND status IN ('pendente','atrasado') AND vencimento > ?`,
      args: [a.matricula_id, baseVencimento],
    });
    // Fecha a assinatura limitada após a última cobrança aprovada. Marca 'completed' ANTES
    // de cancelar no MP, para o webhook de cancelamento não tratar como cancelamento do aluno.
    await db.execute({
      sql: `UPDATE assinaturas_mp SET status = 'completed', atualizado_em = datetime('now') WHERE id = ?`,
      args: [a.id],
    });
    try { await mercadopago.cancelarAssinatura(a.preapproval_id); }
    catch (err) { console.error('[assinaturas] não foi possível encerrar no Mercado Pago após o último ciclo:', err.message); }
    await db.execute({
      sql: `UPDATE matriculas SET data_fim = ?, renovacao_automatica = 0 WHERE id = ?`,
      args: [proximoVencimento, a.matricula_id],
    });
    return;
  }
  let proximaExistente = await db.execute({
    sql: `SELECT id, status FROM cobrancas WHERE matricula_id = ? AND vencimento = ? LIMIT 1`,
    args: [a.matricula_id, proximoVencimento],
  });
  // Se a próxima competência já foi quitada manualmente, não cobre de novo:
  // avança até a primeira competência ainda não paga.
  while (proximaExistente.rows[0]?.status === 'pago') {
    proximoVencimento = somarMesesISO(proximoVencimento, 1);
    proximaExistente = await db.execute({
      sql: `SELECT id, status FROM cobrancas WHERE matricula_id = ? AND vencimento = ? LIMIT 1`,
      args: [a.matricula_id, proximoVencimento],
    });
  }
  const descricao = await descricaoDaRecorrencia(a.modalidade, a.combo_nome);
  // Cancela somente competências futuras além da próxima. Reutiliza a linha
  // já pré-gerada para a próxima competência, respeitando o índice único.
  await db.execute({
    sql: `UPDATE cobrancas SET status = 'cancelado'
          WHERE matricula_id = ? AND status IN ('pendente','atrasado') AND vencimento > ?`,
    args: [a.matricula_id, proximoVencimento],
  });
  if (proximaExistente.rows[0]) {
    if (proximaExistente.rows[0].status !== 'pago') {
      await db.execute({
        sql: `UPDATE cobrancas SET aluno_id = ?, valor_centavos = ?, status = 'pendente', provedor = 'assinatura_mp', descricao = ?, pago_em = NULL, metodo_pagamento = NULL WHERE id = ?`,
        args: [a.aluno_id, a.valor_centavos, descricao, proximaExistente.rows[0].id],
      });
    }
  } else {
    await db.execute({
      sql: `INSERT INTO cobrancas (id, aluno_id, matricula_id, valor_centavos, status, provedor, descricao, vencimento)
            VALUES (?, ?, ?, ?, 'pendente', 'assinatura_mp', ?, ?)`,
      args: [uuid(), a.aluno_id, a.matricula_id, a.valor_centavos, descricao, proximoVencimento],
    });
  }
}

/**
 * Encerra checkouts recorrentes abandonados (aluno nunca cadastrou o cartão ou a
 * 1ª cobrança não foi aprovada) com mais de `horas` horas. Antes de cancelar,
 * confere o status real no MP: se já estiver autorizada, só sincroniza (webhook
 * perdido). Ao cancelar, cancelar() restaura a cobrança tradicional original.
 */
async function expirarCheckoutsAbandonados({ horas = 48, minutosPortal = 60 } = {}) {
  if (!habilitado()) return { cancelados: 0, sincronizados: 0 };
  // Aluno que escolheu sozinho no portal e não terminou: cancela em poucos minutos (a conta volta ao normal). Link gerado
  // pela recepção (enviado por WhatsApp) tem prazo maior, porque o aluno pode demorar para pagar.
  const r = await db.execute({
    sql: `SELECT id, preapproval_id FROM assinaturas_mp
          WHERE status = 'pending'
            AND ((origem = 'portal' AND criado_em <= datetime('now', ?))
              OR (COALESCE(origem, 'painel') = 'painel' AND criado_em <= datetime('now', ?)))`,
    args: [`-${Math.max(5, Number(minutosPortal) || 60)} minutes`, `-${Math.max(1, Number(horas) || 48)} hours`],
  });
  let cancelados = 0, sincronizados = 0;
  for (const a of r.rows) {
    try {
      const mp = await mercadopago.consultarAssinatura(a.preapproval_id);
      if (mp?.status && mp.status !== 'pending') {
        await atualizarStatus(a.preapproval_id, mp.status);
        sincronizados++;
        if (mp.status !== 'cancelled') continue;
      }
      if (mp?.status !== 'cancelled') { await cancelar({ assinaturaId: a.id }); cancelados++; }
      else {
        // Já cancelada no MP: só restaura a cobrança original (status local ainda era pending).
        const x = (await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE id = ?', args: [a.id] })).rows[0];
        await restaurarCobrancaInicial(x);
      }
    } catch (err) {
      console.error('[assinaturas] falha ao expirar checkout', a.id, err.message);
    }
  }
  return { cancelados, sincronizados };
}

// Sincroniza UMA assinatura com o MP: status + cobranças aprovadas ainda não processadas.
// Procura o pagamento por DOIS caminhos (lista de cobranças da assinatura e busca de pagamentos pelo
// external_reference) — a baixa é idempotente por payment_id, então achar nos dois não duplica.
// Devolve também o que o MP respondeu (para o painel mostrar quando nada for baixado).
async function reconciliarUmaAssinatura(preapprovalId, { leve = false } = {}) {
  const r = { baixas: 0, alunosAtualizados: [], status_mp: null, cobrancas_vistas: [], pagamentos_vistos: [] };
  await processarEvento({ type: 'subscription_preapproval', dataId: preapprovalId });
  if (!leve) { try { r.status_mp = (await mercadopago.consultarAssinatura(preapprovalId))?.status || null; } catch { /* informativo */ } }

  const aplicar = async (paymentId, valorCentavos, metodo) => {
    const assinatura = await buscarPorPreapproval(preapprovalId); // recarrega: o contador muda a cada baixa
    if (!assinatura || assinatura.status === 'completed') return;
    const b = await baixarParcela({ assinatura, paymentId, valorCentavos: valorCentavos ?? assinatura.valor_centavos, metodo });
    if (b.baixada) { r.baixas++; r.alunosAtualizados.push(b.alunoId); }
  };

  let erroCobrancas = null;
  try {
    const cobrancas = await mercadopago.listarCobrancasDaAssinatura(preapprovalId);
    r.cobrancas_vistas = cobrancas.map((c) => ({ status: c.status || null, debit_date: c.debit_date || null, pagamento: c.payment?.status || null, valor: c.transaction_amount ?? null }));
    for (const parcela of cobrancas) {
      const pagamento = parcela.payment || {};
      if (pagamento.status !== 'approved' || !pagamento.id) continue;
      await aplicar(pagamento.id, parcela.transaction_amount != null ? Math.round(Number(parcela.transaction_amount) * 100) : null, 'credit_card');
    }
  } catch (err) { erroCobrancas = err; console.error('[assinaturas] lista de cobranças falhou:', err.message); }

  const local = await buscarPorPreapproval(preapprovalId);
  if (local) {
    try {
      const pagamentos = await mercadopago.buscarPagamentosPorReferencia(local.id);
      r.pagamentos_vistos = pagamentos.map((p) => ({ id: p.id, status: p.status || null, valor: p.transaction_amount ?? null }));
      for (const pg of pagamentos) {
        if (pg.status !== 'approved' || !pg.id) continue;
        await aplicar(pg.id, pg.transaction_amount != null ? Math.round(Number(pg.transaction_amount) * 100) : null, pg.payment_type_id || 'credit_card');
      }
    } catch (err) {
      console.error('[assinaturas] busca de pagamentos por referência falhou:', err.message);
      if (erroCobrancas) throw erroCobrancas; // as duas formas falharam: mostra o erro no painel
    }
  } else if (erroCobrancas) throw erroCobrancas;
  return r;
}

/**
 * Reconciliação ativa (rede de segurança para webhook que não chega): para cada
 * assinatura ainda viva, sincroniza o status e dá baixa nas cobranças aprovadas
 * no MP que ainda não foram processadas. Idempotente — usa a mesma baixarParcela
 * (INSERT OR IGNORE por payment_id), então rodar junto com o webhook não duplica.
 * Devolve { assinaturas, baixas, alunosAtualizados[] }.
 */
async function reconciliarAssinaturas({ somentePendentes = false } = {}) {
  const resultado = { assinaturas: 0, baixas: 0, alunosAtualizados: [] };
  if (!habilitado()) return resultado;
  // Modo rápido (a cada 2 min): só quem aguarda o 1º pagamento — 'pending' ou 'authorized' sem nenhuma cobrança baixada,
  // criada nos últimos 3 dias (assinaturas com 1ª cobrança futura ficam por conta do job geral).
  const filtro = somentePendentes
    ? "(status = 'pending' OR (status = 'authorized' AND COALESCE(cobrancas_processadas, 0) = 0 AND criado_em >= datetime('now', '-3 days')))"
    : "status IN ('pending', 'authorized', 'paused')";
  const vivas = await db.execute({
    sql: `SELECT id, preapproval_id FROM assinaturas_mp WHERE ${filtro} ORDER BY criado_em ASC LIMIT 200`,
    args: [], // o cliente do Turso exige `args`, mesmo vazio
  });
  for (const v of vivas.rows) {
    try {
      resultado.assinaturas++;
      const r = await reconciliarUmaAssinatura(v.preapproval_id);
      resultado.baixas += r.baixas;
      resultado.alunosAtualizados.push(...r.alunosAtualizados);
    } catch (err) {
      console.error('[assinaturas] falha ao reconciliar', v.id, err.message);
    }
  }
  if (!somentePendentes) await gerarAvaliacoesPendentesDosCombos();
  return resultado;
}

// Chamada pela página pública /assinar/:id quando o aluno volta do Mercado Pago: confirma NA HORA no MP (sem esperar
// o webhook nem o job) e devolve a oferta atualizada. Limita a 1 consulta ao MP a cada 3s por assinatura.
const ultimaVerificacao = new Map();
async function verificarOferta(id, { preapprovalId = null } = {}) {
  // Acha pelo código da página; se não existir, tenta pelo preapproval_id que o próprio MP devolve na URL de retorno.
  let a = await buscarPorId(id);
  if (!a && preapprovalId) a = await buscarPorPreapproval(preapprovalId);
  if (!a) {
    console.warn(`[assinaturas] verificação ao voltar do MP: assinatura NÃO encontrada (id=${String(id).slice(0, 40)}, preapproval_id=${preapprovalId || 'ausente'})`);
    return null;
  }
  id = a.id;
  let alunosAtualizados = [];
  // Aguardando o 1º pagamento: 'pending' OU já 'authorized' mas a 1ª cobrança ainda não foi baixada (o MP
  // autoriza a assinatura alguns segundos ANTES de o pagamento aparecer como aprovado).
  const aguardandoPrimeiroPagamento = a.status === 'pending' || (a.status === 'authorized' && Number(a.cobrancas_processadas || 0) === 0);
  if (habilitado() && aguardandoPrimeiroPagamento) {
    const agora = Date.now();
    if (agora - (ultimaVerificacao.get(a.id) || 0) >= 3000) {
      ultimaVerificacao.set(a.id, agora);
      const inicio = Date.now();
      try { alunosAtualizados = (await reconciliarUmaAssinatura(a.preapproval_id, { leve: true })).alunosAtualizados; }
      catch (err) { console.error('[assinaturas] verificação ao voltar do MP falhou:', err.message); }
      console.log(`[assinaturas] verificação ao voltar do MP: ${a.id} status=${a.status} baixas=${alunosAtualizados.length} em ${Date.now() - inicio}ms`);
      if (ultimaVerificacao.size > 500) ultimaVerificacao.clear();
    }
  }
  return { oferta: await ofertaPublica(id), alunosAtualizados };
}

// Botão "Atualizar status" do painel: sincroniza uma assinatura agora.
async function sincronizarAgora({ assinaturaId }) {
  if (!habilitado()) throw erro('Assinaturas do Mercado Pago estão desligadas (MERCADOPAGO_ASSINATURAS).', 503);
  const a = await buscarPorId(assinaturaId);
  if (!a) throw erro('Assinatura não encontrada.', 404);
  const r = await reconciliarUmaAssinatura(a.preapproval_id);
  const atual = await buscarPorId(assinaturaId);
  return { status: atual.status, baixas: r.baixas, alunosAtualizados: r.alunosAtualizados, status_mp: r.status_mp, cobrancas_vistas: r.cobrancas_vistas, pagamentos_vistos: r.pagamentos_vistos };
}

async function buscarPorPreapproval(preapprovalId) {
  const r = await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE preapproval_id = ?', args: [String(preapprovalId)] });
  return r.rows[0] || null;
}

async function buscarPorId(id) {
  const r = await db.execute({ sql: 'SELECT * FROM assinaturas_mp WHERE id = ?', args: [String(id)] });
  return r.rows[0] || null;
}

/**
 * Trata um evento do webhook do MP. `type` e `dataId` vêm do corpo notificado.
 * Devolve { alunoId } quando alguma conta foi baixada (pra avisar o agente da
 * catraca), ou null. Eventos que não são de assinatura retornam null sem erro.
 * Sempre confirma o dado na API do MP — o corpo do webhook não prova nada.
 */
async function processarEvento({ type, dataId }) {
  if (!habilitado() || !dataId) return null;

  if (type === 'subscription_preapproval') {
    const mp = await mercadopago.consultarAssinatura(dataId);
    if (mp?.id) {
      const assinaturaAntes = await buscarPorPreapproval(mp.id);
      await atualizarStatus(mp.id, mp.status);
      if (mp.status === 'authorized') {
        if (assinaturaAntes?.modalidade && assinaturaAntes.modalidade !== 'legado') {
          await db.execute({ sql: 'UPDATE matriculas SET renovacao_automatica = 0 WHERE id = ?', args: [assinaturaAntes.matricula_id] });
        }
      } else if (mp.status === 'cancelled' && assinaturaAntes?.status === 'pending') {
        await restaurarCobrancaInicial(assinaturaAntes);
      } else if (mp.status === 'cancelled' && ['authorized', 'paused'].includes(assinaturaAntes?.status) && assinaturaAntes.modalidade && assinaturaAntes.modalidade !== 'legado') {
        // Cancelada do lado do Mercado Pago (ex.: aluno cancelou no app do banco): volta ao plano normal.
        await reverterParaPlanoNormal(assinaturaAntes);
      }
    }
    return null;
  }

  if (type === 'subscription_authorized_payment') {
    const parcela = await mercadopago.consultarPagamentoAutorizado(dataId);
    const assinatura = parcela?.preapproval_id ? await buscarPorPreapproval(parcela.preapproval_id) : null;
    if (!assinatura) return null;
    const pagamento = parcela.payment || {};
    if (pagamento.status !== 'approved' || !pagamento.id) return null;
    const valor = parcela.transaction_amount != null ? Math.round(Number(parcela.transaction_amount) * 100) : assinatura.valor_centavos;
    const r = await baixarParcela({ assinatura, paymentId: pagamento.id, valorCentavos: valor, metodo: 'credit_card' });
    return r.baixada ? { alunoId: r.alunoId } : null;
  }

  return null;
}

/**
 * Atalho para o tópico "payment": se o pagamento aprovado veio de uma assinatura
 * (external_reference = id local da assinatura), dá a baixa pela mesma via.
 * `pagamento` é o objeto já consultado em GET /v1/payments/{id}.
 */
async function processarPagamentoAprovado(pagamento) {
  if (!habilitado() || pagamento?.status !== 'approved' || !pagamento.external_reference) return null;
  const assinatura = await buscarPorId(pagamento.external_reference);
  if (!assinatura) return null;
  const r = await baixarParcela({
    assinatura,
    paymentId: pagamento.id,
    valorCentavos: pagamento.transaction_amount != null ? Math.round(Number(pagamento.transaction_amount) * 100) : assinatura.valor_centavos,
    metodo: pagamento.payment_type_id || 'credit_card',
  });
  return r.baixada ? { alunoId: r.alunoId } : null;
}

// ── Página de oferta e portal do aluno ──────────────────────────────────────

// Plano recorrente usado como exemplo na prévia da página (o mais barato ativo).
async function planoDeExemplo() {
  const r = await db.execute({
    sql: `SELECT nome, valor_centavos, tipo FROM planos
          WHERE ativo = 1 AND tipo IN (${TIPOS_RECORRENTES.map(() => '?').join(', ')})
          ORDER BY valor_centavos ASC LIMIT 1`,
    args: TIPOS_RECORRENTES,
  });
  return r.rows[0] || null;
}

function montarOferta(base, oferta, extras) {
  return {
    selo: oferta.selo, titulo: oferta.titulo, subtitulo: oferta.subtitulo,
    beneficios: oferta.beneficios, botao: oferta.botao, microtexto: oferta.microtexto, faq: oferta.faq,
    ...base, ...extras,
  };
}

// Dados públicos da página (GET /api/pagamentos/assinaturas/oferta/:id). O id é um
// UUID aleatório. Não expõe e-mail, CPF nem telefone do aluno. `id = 'preview'` monta
// uma prévia com as configurações atuais (sem criar nada, sem link de pagamento).
async function ofertaPublica(id) {
  const [oferta, cfg] = await Promise.all([obterOferta(), lerConfig(['nome_app', 'whatsapp_contato'])]);
  const base = { academia: cfg.nome_app || 'Academia', whatsapp_contato: normalizarTelefone(cfg.whatsapp_contato) };

  if (id === 'preview') {
    const plano = await planoDeExemplo();
    const cheio = plano ? Number(plano.valor_centavos) : 9900;
    return montarOferta(base, oferta, {
      preview: true, aluno: 'Maria', plano: plano?.nome || 'Plano Mensal', status: 'pending', init_point: '#',
      frequencia_meses: plano ? (MESES_POR_TIPO[plano.tipo] || 1) : 1,
      ...precoDaOferta(cheio, oferta),
    });
  }

  const r = await db.execute({
    sql: `SELECT s.status, s.valor_centavos, s.valor_cheio_centavos, s.desconto_centavos, s.frequencia_meses, s.modalidade, s.combo_nome, s.adicional_centavos, s.limite_cobrancas, s.cobrancas_processadas, s.data_primeira_cobranca, s.init_point,
                 a.nome AS aluno_nome, p.nome AS plano_nome
          FROM assinaturas_mp s
          JOIN alunos a ON a.id = s.aluno_id
          JOIN matriculas m ON m.id = s.matricula_id
          JOIN planos p ON p.id = m.plano_id
          WHERE s.id = ?`,
    args: [String(id)],
  });
  const o = r.rows[0];
  if (!o) return null;
  const desconto = Number(o.desconto_centavos || 0);
  const modalidadeConfigurada = o.modalidade && o.modalidade !== 'legado';
  const valorMensal = Number(o.valor_centavos || 0);
  const limiteContratado = o.limite_cobrancas == null ? null : Number(o.limite_cobrancas);
  const resumoCondicao = modalidadeConfigurada
    ? (limiteContratado ? 'Compromisso de ' + limiteContratado + ' cobranças mensais de ' + formatarValorParaDescricao(valorMensal) : 'Cobrança mensal de ' + formatarValorParaDescricao(valorMensal) + ', sem permanência mínima')
    : null;
  const adicionalCombo = Number(o.adicional_centavos || 0);
  const beneficiosModalidade = [
    ...oferta.beneficios.filter((b) => !/cancele quando quiser|sem fidelidade|permanência mínima/i.test(b)),
    resumoCondicao,
    adicionalCombo > 0 && o.combo_nome ? 'Inclui: ' + String(o.combo_nome).replace(/^Plano \+ /i, '') + ' (' + formatarValorParaDescricao(adicionalCombo) + ' por mês já somados ao valor)' : null,
  ].filter(Boolean).slice(0, LIMITES.beneficios);
  const faqModalidade = modalidadeConfigurada
    ? [
      { p: 'Quais são as condições?', r: resumoCondicao + '. O valor e a quantidade de cobranças ficam registrados no contrato no momento da adesão.' },
      { p: 'A academia guarda os dados do cartão?', r: 'Não. O cartão é cadastrado diretamente no Mercado Pago.' },
      { p: 'E se o cartão for recusado?', r: 'O Mercado Pago poderá tentar processar novamente. A situação da cobrança será atualizada após a confirmação.' },
    ]
    : oferta.faq;
  return montarOferta(base, oferta, {
    subtitulo: modalidadeConfigurada
      ? 'Plano ' + o.plano_nome + ': ' + resumoCondicao.toLowerCase() + '.'
      : oferta.subtitulo,
    faq: faqModalidade,
    beneficios: beneficiosModalidade,
    aluno: primeiroNome(o.aluno_nome),
    plano: o.plano_nome,
    status: o.status,
    init_point: ['cancelled', 'completed'].includes(o.status) ? null : o.init_point,
    frequencia_meses: Number(o.frequencia_meses),
    modalidade: o.modalidade || 'legado',
    combo_nome: o.combo_nome || null,
    adicional_centavos: Number(o.adicional_centavos || 0),
    limite_cobrancas: o.limite_cobrancas == null ? null : Number(o.limite_cobrancas),
    cobrancas_processadas: Number(o.cobrancas_processadas || 0),
    total_contratado_centavos: o.limite_cobrancas == null ? null : Number(o.valor_centavos) * Number(o.limite_cobrancas),
    valor_centavos: Number(o.valor_centavos),
    desconto_centavos: desconto,
    primeira_cobranca: o.data_primeira_cobranca || null, // data futura da 1ª cobrança (vazio = cobra ao cadastrar o cartão)
    // Assinaturas antigas (sem valor cheio gravado) não exibem "de/por".
    valor_cheio_centavos: o.valor_cheio_centavos != null ? Number(o.valor_cheio_centavos) : Number(o.valor_centavos) + desconto,
  });
}

// Matrícula do aluno que pode virar assinatura (ativa + plano recorrente).
async function matriculaElegivel(alunoId) {
  // A oferta migra matrículas ativas de planos com ciclo recorrente (mensal,
  // trimestral, semestral ou anual), independentemente do ciclo tradicional atual.
  const r = await db.execute({
    sql: `SELECT m.id, m.data_inicio, p.nome AS plano_nome, p.valor_centavos, p.tipo AS plano_tipo
          FROM matriculas m JOIN planos p ON p.id = m.plano_id
          WHERE m.aluno_id = ? AND m.status = 'ativa'
            AND (m.data_fim IS NULL OR m.data_fim >= date('now')
                 -- aluno com mensalidade em aberto/atrasada ainda é aluno: a matrícula pode estar com a validade vencida
                 OR EXISTS (SELECT 1 FROM cobrancas c WHERE c.matricula_id = m.id AND c.status IN ('pendente', 'atrasado')))
            -- Só plano MENSAL: as modalidades de recorrência são mensais. Quem tem plano trimestral/semestral/anual já pagou
            -- adiantado e não pode receber uma conta mensal nova (isso gerou cobrança indevida de R$ 539,84 numa aluna anual).
            AND p.tipo = 'mensal'
            AND NOT EXISTS (SELECT 1 FROM assinaturas_mp s WHERE s.matricula_id = m.id AND s.status = 'completed')
          ORDER BY m.data_inicio DESC LIMIT 1`,
    args: [alunoId],
  });
  return r.rows[0] || null;
}

function somarMesesISO(dataISO, meses) {
  const [ano, mes, dia] = dataISO.slice(0, 10).split('-').map(Number);
  const alvo = new Date(Date.UTC(ano, mes - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return `${alvo.getUTCFullYear()}-${String(alvo.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dia, ultimoDia)).padStart(2, '0')}`;
}

// Cobrança automática de NOVO cadastro: a 1ª é feita na hora em que o cartão é cadastrado
// (a matrícula ativa na hora) e as seguintes caem no mesmo dia dos meses seguintes. Não segue
// o dia 10/20 das mensalidades normais — isso só volta a valer se a recorrência for cancelada.
function cronogramaCobrancaAutomatica(hoje = new Date().toISOString().slice(0, 10)) {
  return { primeira_cobranca: hoje, primeira_ao_cadastrar: true, proxima_cobranca: somarMesesISO(hoje, 1) };
}

// Na migração: reaproveita a primeira mensalidade em aberto. Se a competência
// atual já foi quitada, inicia no próximo vencimento mensal; não cria segunda
// cobrança para a mesma competência.
async function prepararCobrancaInicial({ matricula, valorCentavos, modalidade, comboNome = null }) {
  const abertas = await db.execute({
    sql: `SELECT id, vencimento, valor_centavos, status FROM cobrancas
          WHERE matricula_id = ? AND status IN ('pendente', 'atrasado') AND ${SQL_SO_MENSALIDADE}
          ORDER BY vencimento ASC, criado_em ASC`,
    args: [matricula.id],
  });
  const hoje = new Date().toISOString().slice(0, 10);
  let vencimento;
  let cobrancaId;
  let valorAnteriorCentavos = null;
  let statusAnteriorCobranca = null;
  let cobrancaCriada = false;
  if (abertas.rows.length) {
    vencimento = String(abertas.rows[0].vencimento || hoje).slice(0, 10);
    cobrancaId = abertas.rows[0].id;
    valorAnteriorCentavos = Number(abertas.rows[0].valor_centavos);
    statusAnteriorCobranca = abertas.rows[0].status;
    // O valor da conta só muda quando o cartão for aprovado (ver baixarParcela): até lá, quem
    // preferir pagar em Pix continua vendo e pagando o valor original do plano.
  } else {
    // Sem conta em aberto: NÃO cria conta agora. Só abrir a oferta não pode lançar cobrança no Financeiro (se ela vencesse no
    // passado, bloquearia o aluno). A conta nasce já PAGA quando o cartão for aprovado (ver baixarParcela).
    const ultima = await db.execute({
      sql: `SELECT vencimento FROM cobrancas WHERE matricula_id = ? AND status = 'pago' ORDER BY vencimento DESC, criado_em DESC LIMIT 1`,
      args: [matricula.id],
    });
    const passoMeses = MESES_POR_TIPO[matricula.plano_tipo] || 1;
    vencimento = ultima.rows[0]?.vencimento
      ? somarMesesISO(String(ultima.rows[0].vencimento), passoMeses)
      : primeiroVencimento(matricula.data_inicio || hoje);
    if (vencimento < hoje) vencimento = hoje;
    cobrancaId = null;
  }
  return { vencimento, cobrancaId, valorAnteriorCentavos, statusAnteriorCobranca, cobrancaCriada };
}

async function assinaturaAbertaDaMatricula(matriculaId) {
  const r = await db.execute({
    sql: `SELECT id, status, valor_centavos, modalidade, combo_id FROM assinaturas_mp WHERE matricula_id = ? AND status IN ('pending', 'authorized', 'paused')
          ORDER BY criado_em DESC LIMIT 1`,
    args: [matriculaId],
  });
  return r.rows[0] || null;
}

// Para o portal do aluno: mostra o card "pague no automático"? Nunca mostra se o
// recurso está desligado, se não há matrícula elegível ou se já está autorizada.
// O preço exibido é o ATUAL (com o desconto vigente), não o de uma assinatura antiga.
// ── Regra do mês corrente ────────────────────────────────────────────────────────────────────────────────────
// A assinatura do Mercado Pago cobra todo mês no MESMO DIA da 1ª cobrança. Se a 1ª cobrança pagasse a mensalidade de um
// mês anterior, a do mês corrente ficaria aberta e seria paga só no ciclo seguinte. Por isso o cartão automático cobre
// apenas a mensalidade do mês corrente: as de meses anteriores o aluno paga por Pix. Contas de serviço e de produto
// ("Serviço - …" / "Produto - …") nunca entram nessa conta e nunca são baixadas pela assinatura.
const SQL_SO_MENSALIDADE = "COALESCE(descricao, '') NOT LIKE 'Serviço - %' AND COALESCE(descricao, '') NOT LIKE 'Produto - %'";
function hojeBrasilia() { return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); }

async function mensalidadesAnterioresEmAberto(matriculaId) {
  const inicioMes = hojeBrasilia().slice(0, 8) + '01';
  const r = await db.execute({
    sql: `SELECT id, descricao, valor_centavos, vencimento FROM cobrancas
          WHERE matricula_id = ? AND status IN ('pendente', 'atrasado') AND vencimento < ? AND ${SQL_SO_MENSALIDADE}
          ORDER BY vencimento ASC`,
    args: [matriculaId, inicioMes],
  });
  return r.rows;
}

async function disponibilidadeParaAluno({ alunoId, baseUrl }) {
  if (!habilitado()) return { disponivel: false };
  const m = await matriculaElegivel(alunoId);
  if (!m) return { disponivel: false };
  const existente = await assinaturaAbertaDaMatricula(m.id);
  if (existente && ['authorized', 'paused'].includes(existente.status)) {
    return { disponivel: false, status: existente.status };
  }
  const anteriores = await mensalidadesAnterioresEmAberto(m.id);
  if (anteriores.length) {
    return {
      disponivel: false, motivo: 'mensalidades_anteriores',
      mensalidades_anteriores: anteriores.map((c) => ({ id: c.id, descricao: c.descricao, vencimento: c.vencimento, valor_centavos: Number(c.valor_centavos) })),
      total_anteriores_centavos: anteriores.reduce((a, c) => a + Number(c.valor_centavos), 0),
    };
  }
  return {
    disponivel: true,
    plano_atual: m.plano_nome,
    opcoes: (await listarPlanosCadastroPublicos({ alunoId })).map((p) => ({
      modalidade: p.id, titulo: p.nome, valor_centavos: p.valor_final_centavos, limite_cobrancas: p.limite_cobrancas,
      total_centavos: p.limite_cobrancas ? p.valor_final_centavos * p.limite_cobrancas : null,
      descricao: p.limite_cobrancas ? `${p.limite_cobrancas} cobranças mensais de ${formatarValorParaDescricao(p.valor_final_centavos)}.` : `${formatarValorParaDescricao(p.valor_final_centavos)} por mês, sem permanência mínima.`,
    })),
    assinatura_pendente: existente ? { id: existente.id, modalidade: existente.modalidade } : null,
  };
}

// Reaproveita assinatura pendente da mesma modalidade. Uma assinatura ativa impede
// criar outra, para não manter duas cobranças automáticas simultâneas.
async function obterOuCriarParaAluno({ alunoId, baseUrl, modalidade, admin = false, combo: comboId = null }) {
  if (typeof modalidade !== 'string' || !modalidade.trim()) throw erro('Escolha uma das modalidades disponíveis.', 400);
  const disp = await disponibilidadeParaAluno({ alunoId, baseUrl });
  if (disp.motivo === 'mensalidades_anteriores') throw erro('Há mensalidade de mês anterior em aberto. Ela precisa ser paga por Pix antes de ativar o cartão automático, que cobre a mensalidade do mês corrente.', 409);
  if (!disp.disponivel) throw erro('Pagamento automático não está disponível para este aluno.', 409);
  const m = await matriculaElegivel(alunoId);
  const pendente = await assinaturaAbertaDaMatricula(m.id);
  const combo = await buscarCombo(comboId, { alunoId, admin });
  if (pendente && pendente.modalidade === modalidade && String(pendente.combo_id || '') === String(combo?.id || '')) {
    return { id: pendente.id, status: 'pending', oferta_url: urlOferta(baseUrl, pendente.id) };
  }
  const planoCadastro = await buscarPlanoCadastro(modalidade, { alunoId, admin }); // valida antes de cancelar a pendente
  if (pendente) await cancelar({ assinaturaId: pendente.id });
  const precoCadastro = precoDaOferta(Number(planoCadastro.valor_centavos), planoCadastro.desconto);
  const ciclo = await prepararCobrancaInicial({ matricula: { ...m, aluno_id: alunoId }, valorCentavos: precoCadastro.valor_centavos + (combo ? combo.adicional_centavos : 0), modalidade, comboNome: combo ? combo.nome : null });
  // Matrícula SEM nenhuma conta paga (aluno criado do zero, ainda não pagou o plano): cobra NA ADESÃO, como no
  // cadastro novo. Só adia a 1ª cobrança para o próximo vencimento quando já existe pagamento nessa matrícula
  // (o ciclo atual já foi pago e o aluno não deve pagar duas vezes).
  const jaPagou = (await db.execute({ sql: `SELECT 1 FROM cobrancas WHERE matricula_id = ? AND status = 'pago' LIMIT 1`, args: [m.id] })).rows.length > 0;
  try {
    const criada = await criarAssinatura({
      matriculaId: m.id, baseUrl, modalidade, combo, origem: admin ? 'painel' : 'portal', dataPrimeiraCobranca: jaPagou ? ciclo.vencimento : null,
      cobrancaInicialId: ciclo.cobrancaId, valorAnteriorCentavos: ciclo.valorAnteriorCentavos,
      statusAnteriorCobranca: ciclo.statusAnteriorCobranca, cobrancaInicialCriada: ciclo.cobrancaCriada,
    });
    return criada;
  } catch (err) {
    if (ciclo.cobrancaCriada) {
      await db.execute({ sql: `UPDATE cobrancas SET status = 'cancelado' WHERE id = ? AND status = 'pendente'`, args: [ciclo.cobrancaId] });
    } else if (ciclo.valorAnteriorCentavos != null) {
      await db.execute({
        sql: `UPDATE cobrancas SET valor_centavos = ?, status = ? WHERE id = ? AND status IN ('pendente','atrasado')`,
        args: [ciclo.valorAnteriorCentavos, ciclo.statusAnteriorCobranca || 'pendente', ciclo.cobrancaId],
      });
    }
    throw err;
  }
}


async function obterOuCriarParaNovoCadastro({alunoId,matriculaId,baseUrl,modalidade,combo:comboId=null}){
 if(!habilitado())throw erro('Pagamento recorrente indisponível no momento.',503);
 const m=await db.execute({sql:"SELECT id FROM matriculas WHERE id=? AND aluno_id=? AND status='pendente'",args:[matriculaId,alunoId]});
 if(!m.rows[0])throw erro('Matrícula pendente não encontrada.',404);
 const q=await db.execute({sql:"SELECT id,provedor_referencia,valor_centavos,vencimento,descricao,provedor FROM cobrancas WHERE matricula_id=? AND status='pendente' ORDER BY criado_em LIMIT 1",args:[matriculaId]});
 const c=q.rows[0];if(!c||c.provedor_referencia)throw erro('O Pix já foi iniciado ou a cobrança não está disponível.',409);
 const pend=await db.execute({sql:"SELECT id,modalidade,status,combo_id FROM assinaturas_mp WHERE matricula_id=? AND status IN ('pending','authorized','paused') ORDER BY criado_em DESC LIMIT 1",args:[matriculaId]});
 const combo=await buscarCombo(comboId,{alunoId});
 if(pend.rows[0]){if(pend.rows[0].modalidade===modalidade&&pend.rows[0].status==='pending'&&String(pend.rows[0].combo_id||'')===String(combo?.id||''))return{oferta_url:urlOferta(baseUrl,pend.rows[0].id)};throw erro('Já existe uma assinatura aguardando confirmação para esta matrícula.',409);}

 const planoCadastro = await buscarPlanoCadastro(modalidade, { alunoId });
 const preco = precoDaOferta(Number(planoCadastro.valor_centavos), planoCadastro.desconto); const valor=preco.valor_centavos+(combo?combo.adicional_centavos:0),hoje=new Date().toISOString().slice(0,10);
 // Novo cadastro no cartão: o MP cobra NA HORA em que o cartão é cadastrado (sem start_date). A conta NÃO muda aqui:
 // valor e vencimento só passam para os da modalidade quando a cobrança for aprovada (baixarParcela). Até lá,
 // quem desistir do cartão e pagar em Pix vê e paga o valor original.
 try{const criada=await criarAssinatura({matriculaId,baseUrl,modalidade,combo,origem:'portal',dataPrimeiraCobranca:null,cobrancaInicialId:c.id,valorAnteriorCentavos:Number(c.valor_centavos),statusAnteriorCobranca:'pendente',vencimentoAnterior:c.vencimento||null,permitirMatriculaPendente:true});return{oferta_url:criada.oferta_url};}
 catch(e){throw e;}
}

module.exports = {
  habilitado, criarAssinatura, listar, cancelar, processarEvento, processarPagamentoAprovado,
  ofertaPublica, disponibilidadeParaAluno, obterOuCriarParaAluno, obterOuCriarParaNovoCadastro, baseUrlDaRequisicao, urlOferta,
  obterOferta, salvarOferta, calcularDescontoCentavos, OFERTA_PADRAO,
  obterPlanosCadastro, salvarPlanosCadastro, listarPlanosCadastroPublicos, buscarPlanoCadastro, expirarCheckoutsAbandonados, reconciliarAssinaturas, sincronizarAgora, cronogramaCobrancaAutomatica, cancelarPendentesDasMatriculas, anexarRecorrencia, desvincularCobranca, verificarOferta, cancelarPendentesOciosasDoAluno, obterCombos, salvarCombos, listarCombosPublicos, buscarCombo, direitoAvaliacao, previaCancelamentoPorId, gerarAvaliacaoDoCombo, gerarAvaliacoesPendentesDosCombos,
};
