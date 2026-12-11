/**
 * Login com Google (2026-12-09) — verificação do ID token (JWT RS256) do Google Identity Services.
 * Sem dependências: usa as chaves públicas do Google (JWKS) e o módulo crypto do Node.
 *
 * O token só é aceito se: assinatura válida (chave do Google), emissor do Google, `aud` = o nosso GOOGLE_CLIENT_ID,
 * não expirado e e-mail VERIFICADO pelo Google. Por isso não precisa de e-mail de confirmação nosso: quem digita
 * a senha e confirma o acesso é o próprio Google.
 */
const crypto = require('node:crypto');

const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const EMISSORES = ['https://accounts.google.com', 'accounts.google.com'];
const FOLGA_RELOGIO_MS = 60 * 1000;

let cache = { chaves: null, expira: 0 };

async function carregarChaves({ forcar = false, fetchImpl = fetch } = {}) {
  if (!forcar && cache.chaves && Date.now() < cache.expira) return cache.chaves;
  const r = await fetchImpl(JWKS_URL);
  if (!r.ok) throw Object.assign(new Error('Não foi possível validar o login com Google agora. Tente de novo.'), { status: 503 });
  const j = await r.json();
  const m = /max-age=(\d+)/.exec((r.headers && r.headers.get && r.headers.get('cache-control')) || '');
  cache = { chaves: j.keys || [], expira: Date.now() + (m ? Number(m[1]) : 3600) * 1000 };
  return cache.chaves;
}

function invalido(msg = 'Login com Google inválido. Tente novamente.') {
  return Object.assign(new Error(msg), { status: 401 });
}

function decodificarJson(parte) {
  try { return JSON.parse(Buffer.from(parte, 'base64url').toString('utf8')); } catch (e) { throw invalido(); }
}

/**
 * Valida o token e devolve { sub, email, nome, foto }. Lança Error com .status (401/503).
 * `obterChaves(forcar)` e `agora` existem para os testes.
 */
async function verificarIdTokenGoogle(idToken, { clientId, obterChaves = (forcar) => carregarChaves({ forcar }), agora = Date.now() } = {}) {
  if (!clientId) throw Object.assign(new Error('Login com Google não está configurado.'), { status: 503 });
  const partes = String(idToken || '').split('.');
  if (partes.length !== 3) throw invalido();
  const cabecalho = decodificarJson(partes[0]);
  const claims = decodificarJson(partes[1]);
  if (cabecalho.alg !== 'RS256' || !cabecalho.kid) throw invalido();

  let chaves = await obterChaves(false);
  let jwk = chaves.find((k) => k.kid === cabecalho.kid);
  if (!jwk) { chaves = await obterChaves(true); jwk = chaves.find((k) => k.kid === cabecalho.kid); } // chave rotacionada
  if (!jwk) throw invalido();

  let assinaturaOk = false;
  try {
    const chavePublica = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    assinaturaOk = crypto.verify('RSA-SHA256', Buffer.from(`${partes[0]}.${partes[1]}`), chavePublica, Buffer.from(partes[2], 'base64url'));
  } catch (e) { assinaturaOk = false; }
  if (!assinaturaOk) throw invalido();

  if (!EMISSORES.includes(claims.iss)) throw invalido();
  if (claims.aud !== clientId) throw invalido();
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 < agora - FOLGA_RELOGIO_MS) throw invalido('Login com Google expirado. Tente novamente.');
  if (!claims.sub || !claims.email) throw invalido();
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw invalido('O e-mail desta conta Google não está verificado.');

  return { sub: String(claims.sub), email: String(claims.email).toLowerCase().trim(), nome: claims.name ? String(claims.name) : null, foto: claims.picture || null };
}

module.exports = { verificarIdTokenGoogle, carregarChaves };
