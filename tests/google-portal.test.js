const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { verificarIdTokenGoogle } = require('../src/utils/googleAuth');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims, kid = 'k1') {
  const corpo = `${b64({ alg: 'RS256', kid })}.${b64(claims)}`;
  return `${corpo}.${crypto.sign('RSA-SHA256', Buffer.from(corpo), privateKey).toString('base64url')}`;
}
const agora = Date.now();
const base = { iss: 'https://accounts.google.com', aud: 'cid', sub: '1', email: 'A@x.com', email_verified: true, exp: Math.floor(agora / 1000) + 600 };
const opts = { clientId: 'cid', obterChaves: async () => [jwk], agora };

test('aceita token válido', async () => {
  const r = await verificarIdTokenGoogle(token(base), opts);
  assert.equal(r.sub, '1');
  assert.equal(r.email, 'a@x.com');
});
test('recusa audiência errada, expirado, e-mail não verificado e assinatura alheia', async () => {
  await assert.rejects(verificarIdTokenGoogle(token({ ...base, aud: 'outro' }), opts));
  await assert.rejects(verificarIdTokenGoogle(token({ ...base, exp: 1 }), opts));
  await assert.rejects(verificarIdTokenGoogle(token({ ...base, email_verified: false }), opts));
  await assert.rejects(verificarIdTokenGoogle(token(base, 'k2'), opts));
});
