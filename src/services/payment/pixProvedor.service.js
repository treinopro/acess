// Escolha do provedor de Pix (2026-12): Mercado Pago (padrão, QR Code + copia-e-cola) ou InfinitePay (link de
// pagamento). O dono alterna em Configurações; enquanto não ligar, tudo segue 100% no Mercado Pago.
// Quem chama só vê o resultado normalizado — os fluxos (portal, totem, pagar contas) não conhecem o provedor.
const db = require('../../db/client');
const mercadopago = require('./mercadopago.service');
const infinitepay = require('./infinitepay.service');

const CHAVE = 'pix_provedor';
let tabelaOk = false;

async function garantirTabela() {
  if (tabelaOk) return;
  await db.execute(`CREATE TABLE IF NOT EXISTS pix_infinitepay (
    order_nsu TEXT PRIMARY KEY, tipo TEXT NOT NULL, valor_centavos INTEGER NOT NULL, link TEXT,
    status TEXT NOT NULL DEFAULT 'pendente', transaction_nsu TEXT, slug TEXT, paid_amount INTEGER, capture_method TEXT,
    criado_em TEXT DEFAULT (datetime('now')), pago_em TEXT)`);
  await db.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_pix_infinitepay_transacao ON pix_infinitepay(transaction_nsu) WHERE transaction_nsu IS NOT NULL');
  tabelaOk = true;
}

async function provedorSalvo() {
  try {
    const r = await db.execute({ sql: 'SELECT valor FROM configuracoes WHERE chave = ?', args: [CHAVE] });
    return r.rows[0]?.valor === 'infinitepay' ? 'infinitepay' : 'mercadopago';
  } catch { return 'mercadopago'; }
}

// Só vale 'infinitepay' se a conta estiver configurada; senão cai para o Mercado Pago (nunca deixa o Pix parado).
async function provedorAtivo() {
  const salvo = await provedorSalvo();
  return salvo === 'infinitepay' && infinitepay.configurado() ? 'infinitepay' : 'mercadopago';
}

async function definirProvedor(provedor) {
  if (!['mercadopago', 'infinitepay'].includes(provedor)) throw Object.assign(new Error('Provedor inválido.'), { status: 400 });
  if (provedor === 'infinitepay' && !infinitepay.configurado()) {
    throw Object.assign(new Error('Configure INFINITEPAY_HANDLE no servidor antes de ligar a InfinitePay.'), { status: 409 });
  }
  await db.execute({ sql: 'INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor', args: [CHAVE, provedor] });
}

/**
 * Cria um Pix. `tipo`: 'cobranca' (id = cobrancas.id) ou 'pagamento_totem' (id = pagamentos_totem.id) — diz ao webhook
 * como finalizar. Retorna { provedor, provedorReferencia, qrCodePix, qrCodePixImagem, linkPagamento }.
 * Na InfinitePay não há QR/copia-e-cola nativos: qrCodePix traz o LINK (as telas desenham o QR dele e o botão
 * "copiar" copia o link).
 */
async function criarPix({ tipo, referenciaExterna, descricao, valorCentavos, email, firstName }) {
  if ((await provedorAtivo()) === 'infinitepay') {
    await garantirTabela();
    const { link } = await infinitepay.criarLink({ descricao, valorCentavos, orderNsu: referenciaExterna });
    await db.execute({ sql: 'INSERT OR IGNORE INTO pix_infinitepay (order_nsu, tipo, valor_centavos, link) VALUES (?, ?, ?, ?)', args: [referenciaExterna, tipo, Number(valorCentavos), link] });
    return { provedor: 'infinitepay', provedorReferencia: String(referenciaExterna), qrCodePix: link, qrCodePixImagem: null, linkPagamento: link };
  }
  const order = await mercadopago.criarOrderPix({ descricao, valorCentavos, referenciaExterna, email, firstName });
  const m = order.transactions?.payments?.[0]?.payment_method || {};
  return { provedor: 'mercadopago', provedorReferencia: String(order.id), qrCodePix: m.qr_code || null, qrCodePixImagem: m.qr_code_base64 || null, linkPagamento: null };
}

/** Situação de um Pix já criado: { pago, capture, qrCodePix, qrCodePixImagem }. Falhas de rede propagam (quem chama decide). */
async function statusPix(provedor, referencia) {
  if (provedor === 'infinitepay') {
    await garantirTabela();
    const r = (await db.execute({ sql: 'SELECT status, link, capture_method FROM pix_infinitepay WHERE order_nsu = ?', args: [referencia] })).rows[0];
    return { pago: r?.status === 'pago', capture: r?.capture_method || null, qrCodePix: r?.link || null, qrCodePixImagem: null };
  }
  const order = await mercadopago.consultarOrder(referencia);
  const pg = order.transactions?.payments?.[0] || {};
  return {
    pago: order.status === 'processed' || pg.status === 'approved', capture: null,
    qrCodePix: pg.payment_method?.qr_code || null, qrCodePixImagem: pg.payment_method?.qr_code_base64 || null,
  };
}

const ehPixDeGateway = (c) => c && (c.provedor === 'mercadopago' || c.provedor === 'infinitepay') && Boolean(c.provedor_referencia);

/**
 * Webhook da InfinitePay. NADA do corpo é confiado: precisa existir um Pix NOSSO com esse order_nsu e a InfinitePay
 * precisa confirmar em /payment_check (pago + valor >= o que cobramos). Cada transação só vale para um pedido.
 * Retorna { status: 200|400|404, ... }.
 */
async function processarWebhookInfinitePay(corpo, { checar = infinitepay.checarPagamento } = {}) {
  const orderNsu = String(corpo?.order_nsu || '');
  const transacao = String(corpo?.transaction_nsu || '');
  const slug = String(corpo?.invoice_slug || corpo?.slug || '');
  if (!orderNsu || !transacao || !slug) return { status: 400, motivo: 'campos ausentes' };
  await garantirTabela();
  const linha = (await db.execute({ sql: 'SELECT * FROM pix_infinitepay WHERE order_nsu = ?', args: [orderNsu] })).rows[0];
  if (!linha) return { status: 404, motivo: 'pedido desconhecido' };
  if (linha.status === 'pago') return { status: 200, duplicado: true };

  let verif;
  try { verif = await checar({ orderNsu, transactionNsu: transacao, slug }); }
  catch (err) { console.error('[infinitepay] não consegui conferir o pagamento:', err.message); return { status: 400, motivo: 'falha ao conferir' }; }
  if (!verif || verif.success !== true || verif.paid !== true) return { status: 400, motivo: 'pagamento não confirmado' };
  if (Number(verif.amount) < Number(linha.valor_centavos)) {
    console.error(`[infinitepay] valor divergente no pedido ${orderNsu}: cobrado ${linha.valor_centavos}, confirmado ${verif.amount}`);
    return { status: 400, motivo: 'valor divergente' };
  }

  try {
    const upd = await db.execute({
      sql: `UPDATE pix_infinitepay SET status = 'pago', transaction_nsu = ?, slug = ?, paid_amount = ?, capture_method = ?, pago_em = datetime('now')
            WHERE order_nsu = ? AND status = 'pendente'`,
      args: [transacao, slug, Number(verif.paid_amount) || null, String(verif.capture_method || corpo.capture_method || ''), orderNsu],
    });
    if (!upd.rowsAffected) return { status: 200, duplicado: true };
  } catch (err) {
    console.error('[infinitepay] transação já usada em outro pedido ou erro ao gravar:', err.message);
    return { status: 400, motivo: 'transação repetida' };
  }

  // Finaliza (quita conta, ativa matrícula...). Falhar aqui não pode devolver erro: o pagamento já está registrado
  // e o polling da tela / o job de reconciliação repetem a mesma função idempotente.
  try {
    if (linha.tipo === 'pagamento_totem') {
      await require('../pagamentoContas.service').consultarStatusPagamento(orderNsu, { permitirLiberarAcesso: false });
    } else {
      await require('../../routes/portal.routes').confirmarPagamentoEAtivarMatricula(orderNsu);
    }
  } catch (err) { console.error('[infinitepay] pagamento registrado, mas não consegui finalizar a conta agora:', err.message); }
  return { status: 200, baixado: true };
}

module.exports = { provedorAtivo, provedorSalvo, definirProvedor, criarPix, statusPix, ehPixDeGateway, processarWebhookInfinitePay, garantirTabela };
