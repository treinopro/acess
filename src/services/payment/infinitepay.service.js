// InfinitePay — Checkout Integrado (2026-12): gera um LINK de pagamento (Pix ou cartão) e confirma o pagamento.
// Docs: https://www.infinitepay.io/checkout-documentacao
//
// SEGURANÇA: o webhook da InfinitePay NÃO tem assinatura. Por isso nada do corpo do webhook é confiado: cada aviso
// é conferido em POST /payment_check (handle + order_nsu + transaction_nsu + slug) antes de baixar qualquer conta
// (a integração antiga foi removida em 07/2026 justamente por confiar no order_nsu do corpo — ver STATUS-PROJETO.md).
const BASE_URL = 'https://api.checkout.infinitepay.io';
const TIMEOUT_MS = 15000;

function handle() {
  return String(process.env.INFINITEPAY_HANDLE || '').trim().replace(/^\$/, '');
}
function configurado() { return Boolean(handle()); }

function baseApp() { return String(process.env.APP_URL || '').trim().replace(/\/+$/, ''); }

async function postar(caminho, corpo, fetchImpl = fetch) {
  const resp = await fetchImpl(`${BASE_URL}${caminho}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const texto = await resp.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* resposta não-JSON */ }
  if (!resp.ok) throw new Error(`InfinitePay ${caminho}: HTTP ${resp.status} ${String(texto).slice(0, 200)}`);
  return json;
}

// O formato exato da resposta de /links não está na documentação ("a URL do link vem na resposta"): aceita os nomes
// mais prováveis e, se nenhum servir, falha com as CHAVES recebidas (nunca o conteúdo) para ajuste rápido.
function extrairUrl(json) {
  if (!json || typeof json !== 'object') return null;
  for (const k of ['url', 'link', 'checkout_url', 'payment_url', 'link_url', 'short_url']) {
    if (typeof json[k] === 'string' && /^https:\/\//i.test(json[k])) return json[k];
  }
  for (const v of Object.values(json)) {
    if (v && typeof v === 'object') { const u = extrairUrl(v); if (u) return u; }
  }
  return null;
}

async function criarLink({ descricao, valorCentavos, orderNsu, fetchImpl }) {
  if (!configurado()) throw Object.assign(new Error('InfinitePay não configurada (INFINITEPAY_HANDLE).'), { status: 503 });
  const app = baseApp();
  if (!app) throw Object.assign(new Error('APP_URL não configurada: a InfinitePay precisa do endereço do sistema para avisar o pagamento.'), { status: 503 });
  const corpo = {
    handle: handle(),
    items: [{ quantity: 1, price: Number(valorCentavos), description: String(descricao || 'Pagamento').slice(0, 120) }],
    order_nsu: String(orderNsu),
    redirect_url: `${app}/portal.html`,
    webhook_url: `${app}/api/pagamentos/webhook/infinitepay`,
  };
  const json = await postar('/links', corpo, fetchImpl);
  const link = extrairUrl(json);
  if (!link) throw new Error(`InfinitePay: resposta de /links sem URL reconhecida (chaves: ${json && typeof json === 'object' ? Object.keys(json).join(',') : 'resposta vazia'}).`);
  return { link };
}

async function checarPagamento({ orderNsu, transactionNsu, slug, fetchImpl }) {
  return postar('/payment_check', { handle: handle(), order_nsu: String(orderNsu), transaction_nsu: String(transactionNsu), slug: String(slug) }, fetchImpl);
}

module.exports = { configurado, criarLink, checarPagamento, extrairUrl };
