const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = 'file:' + path.join(os.tmpdir(), `pix-provedor-${process.pid}.db`);
process.env.JWT_SECRET = 'teste';
process.env.APP_URL = 'https://app.exemplo.com';
delete process.env.INFINITEPAY_HANDLE;

const db = require('../src/db/client');
const pix = require('../src/services/payment/pixProvedor.service');
const ip = require('../src/services/payment/infinitepay.service');

test('padrão é Mercado Pago e a InfinitePay só liga com handle configurado', async () => {
  await db.execute('CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor TEXT)');
  assert.equal(await pix.provedorAtivo(), 'mercadopago');
  await assert.rejects(pix.definirProvedor('infinitepay'), /INFINITEPAY_HANDLE/);
  process.env.INFINITEPAY_HANDLE = '$minhaloja';
  await pix.definirProvedor('infinitepay');
  assert.equal(await pix.provedorAtivo(), 'infinitepay');
  delete process.env.INFINITEPAY_HANDLE; // sem handle, nunca deixa o Pix parado: volta ao Mercado Pago
  assert.equal(await pix.provedorAtivo(), 'mercadopago');
  assert.equal(await pix.provedorSalvo(), 'infinitepay');
  await pix.definirProvedor('mercadopago');
  assert.equal(await pix.provedorAtivo(), 'mercadopago');
});

test('cria link na InfinitePay (handle sem $, centavos, order_nsu, webhook) e devolve o link como qr_code_pix', async () => {
  process.env.INFINITEPAY_HANDLE = '$minhaloja';
  await pix.definirProvedor('infinitepay');
  const original = globalThis.fetch;
  let enviado = null;
  globalThis.fetch = async (url, opts) => {
    enviado = { url, corpo: JSON.parse(opts.body) };
    return { ok: true, text: async () => JSON.stringify({ url: 'https://checkout.infinitepay.io/minhaloja?lenc=abc' }) };
  };
  try {
    const r = await pix.criarPix({ tipo: 'cobranca', referenciaExterna: 'ped-1', descricao: 'Matrícula', valorCentavos: 7000 });
    assert.equal(enviado.url, 'https://api.checkout.infinitepay.io/links');
    assert.equal(enviado.corpo.handle, 'minhaloja');
    assert.deepEqual(enviado.corpo.items, [{ quantity: 1, price: 7000, description: 'Matrícula' }]);
    assert.equal(enviado.corpo.order_nsu, 'ped-1');
    assert.equal(enviado.corpo.webhook_url, 'https://app.exemplo.com/api/pagamentos/webhook/infinitepay');
    assert.equal(r.provedor, 'infinitepay');
    assert.equal(r.provedorReferencia, 'ped-1');
    assert.equal(r.qrCodePix, 'https://checkout.infinitepay.io/minhaloja?lenc=abc');
    assert.equal((await pix.statusPix('infinitepay', 'ped-1')).pago, false);
  } finally { globalThis.fetch = original; }
});

test('resposta de /links sem URL falha com as chaves recebidas', () => {
  assert.equal(ip.extrairUrl({ a: 1 }), null);
  assert.equal(ip.extrairUrl({ data: { checkout_url: 'https://x.y/z' } }), 'https://x.y/z');
});

test('webhook: só baixa se a InfinitePay confirmar (pago + valor); transação não vale para dois pedidos', async () => {
  process.env.INFINITEPAY_HANDLE = 'minhaloja';
  await pix.garantirTabela();
  await db.execute("INSERT INTO pix_infinitepay (order_nsu, tipo, valor_centavos, link) VALUES ('a','cobranca',7000,'l'),('b','cobranca',7000,'l')");
  const corpo = (o, t) => ({ order_nsu: o, transaction_nsu: t, invoice_slug: 's-' + t, amount: 7000, paid_amount: 7000 });
  const sempre = (r) => async () => r;
  const ok = { success: true, paid: true, amount: 7000, paid_amount: 7000, capture_method: 'pix' };

  assert.equal((await pix.processarWebhookInfinitePay({ order_nsu: 'a' }, { checar: sempre(ok) })).status, 400); // campos ausentes
  assert.equal((await pix.processarWebhookInfinitePay(corpo('naoexiste', 't0'), { checar: sempre(ok) })).status, 404);
  // aviso forjado: a InfinitePay diz que não foi pago
  assert.equal((await pix.processarWebhookInfinitePay(corpo('a', 't1'), { checar: sempre({ success: true, paid: false }) })).status, 400);
  assert.equal((await pix.statusPix('infinitepay', 'a')).pago, false);
  // valor menor que o cobrado
  assert.equal((await pix.processarWebhookInfinitePay(corpo('a', 't1'), { checar: sempre({ ...ok, amount: 100 }) })).status, 400);
  assert.equal((await pix.statusPix('infinitepay', 'a')).pago, false);
  // aviso verdadeiro
  const r = await pix.processarWebhookInfinitePay(corpo('a', 't1'), { checar: sempre(ok) });
  assert.equal(r.status, 200);
  assert.equal((await pix.statusPix('infinitepay', 'a')).pago, true);
  // repetido: idempotente
  assert.equal((await pix.processarWebhookInfinitePay(corpo('a', 't1'), { checar: sempre(ok) })).duplicado, true);
  // a mesma transação não paga outro pedido
  assert.equal((await pix.processarWebhookInfinitePay(corpo('b', 't1'), { checar: sempre(ok) })).status, 400);
  assert.equal((await pix.statusPix('infinitepay', 'b')).pago, false);
});
