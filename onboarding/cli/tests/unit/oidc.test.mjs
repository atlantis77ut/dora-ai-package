import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyIdToken, makeState, verifyState, buildAuthUrl, jwkToKey, discover, exchangeCode } from '../../src/orl/oidc.mjs';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const jwks = { keys: [jwk] };

function signIdToken(claims, { alg = 'RS256', kid = 'k1' } = {}) {
  const header = Buffer.from(JSON.stringify({ alg, kid, typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url');
  return `${header}.${body}.${sig}`;
}

const baseClaims = {
  iss: 'https://idp.ornek.local',
  aud: 'dora-app',
  sub: 'kullanici-1',
  email: 'ayse@ornek.local',
  exp: Math.floor(Date.now() / 1000) + 300,
  nonce: 'n-1',
};

test('oidc: geçerli id_token doğrulanır', () => {
  const t = signIdToken({ ...baseClaims });
  const v = verifyIdToken(t, jwks, { issuer: 'https://idp.ornek.local', clientId: 'dora-app', nonce: 'n-1' });
  assert.equal(v.valid, true);
  assert.equal(v.claims.email, 'ayse@ornek.local');
});

test('oidc: yanlış audience reddedilir', () => {
  const t = signIdToken({ ...baseClaims, aud: 'baska-app' });
  const v = verifyIdToken(t, jwks, { clientId: 'dora-app' });
  assert.equal(v.valid, false);
  assert.equal(v.reason, 'audience');
});

test('oidc: yanlış issuer reddedilir', () => {
  const t = signIdToken({ ...baseClaims, iss: 'https://kotu.local' });
  assert.equal(verifyIdToken(t, jwks, { issuer: 'https://idp.ornek.local' }).reason, 'issuer');
});

test('oidc: süresi dolmuş token reddedilir', () => {
  const t = signIdToken({ ...baseClaims, exp: Math.floor(Date.now() / 1000) - 10 });
  assert.equal(verifyIdToken(t, jwks).reason, 'suresi_dolmus');
});

test('oidc: nonce uyuşmazlığı reddedilir', () => {
  const t = signIdToken({ ...baseClaims, nonce: 'baska' });
  assert.equal(verifyIdToken(t, jwks, { nonce: 'n-1' }).reason, 'nonce');
});

test('oidc: kurcalanmış imza reddedilir', () => {
  const t = signIdToken({ ...baseClaims });
  const bad = t.slice(0, -4) + 'AAAA';
  assert.equal(verifyIdToken(bad, jwks).valid, false);
});

test('oidc: state imzalanır ve süre kontrol edilir', () => {
  const { state, nonce } = makeState('gizli');
  const p = verifyState('gizli', state);
  assert.equal(p.nonce, nonce);
  assert.equal(verifyState('baska-gizli', state), null);
  const old = makeState('gizli', -1000);
  assert.equal(verifyState('gizli', old.state), null);
});

test('oidc: yetkilendirme URL\'i doğru parametreleri taşır', () => {
  const url = buildAuthUrl(
    { client_id: 'cid', redirect_uri: 'https://app.local/cb', scopes: 'openid email' },
    { state: 's1', nonce: 'n1', discovery: { authorization_endpoint: 'https://idp.local/auth' } },
  );
  const u = new URL(url);
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('nonce'), 'n1');
  assert.equal(u.searchParams.get('state'), 's1');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://app.local/cb');
});

test('oidc: JWK → KeyObject dönüşümü', () => {
  const key = jwkToKey(jwk);
  assert.equal(key.asymmetricKeyType, 'rsa');
});

test('oidc: beklenen nonce varken nonce taşımayan token reddedilir', () => {
  const { nonce, ...noNonce } = baseClaims;
  const t = signIdToken(noNonce);
  assert.equal(verifyIdToken(t, jwks, { nonce: 'n-1' }).reason, 'nonce');
});

test('oidc: eşleşmeyen kid başka anahtarla denenmez', () => {
  const t = signIdToken({ ...baseClaims }, { kid: 'yok' });
  assert.equal(verifyIdToken(t, jwks).reason, 'anahtar_yok');
  const other = { ...crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' }), kid: 'k2' };
  const noKid = signIdToken({ ...baseClaims }, { kid: null });
  assert.equal(verifyIdToken(noKid, { keys: [jwk, other] }).reason, 'anahtar_yok', 'kid yoksa çok anahtarlı JWKS kabul edilmez');
  assert.equal(verifyIdToken(noKid, jwks).valid, true);
});

test('oidc: ES256 (IEEE P1363) imzası doğrulanır', () => {
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecJwk = { ...ec.publicKey.export({ format: 'jwk' }), kid: 'e1' };
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'e1' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(baseClaims)).toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${body}`), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  assert.equal(verifyIdToken(`${header}.${body}.${sig}`, { keys: [ecJwk] }, { nonce: 'n-1' }).valid, true);
});

test('oidc: keşif belgesi issuer ve adres denetimi', async () => {
  const doc = (over = {}) => async () => ({
    ok: true,
    json: async () => ({
      issuer: 'https://idp.ornek.local',
      authorization_endpoint: 'https://idp.ornek.local/auth',
      token_endpoint: 'https://idp.ornek.local/token',
      jwks_uri: 'https://idp.ornek.local/jwks',
      ...over,
    }),
  });
  assert.equal((await discover('https://idp.ornek.local/', doc())).issuer, 'https://idp.ornek.local');
  await assert.rejects(() => discover('https://idp.ornek.local', doc({ issuer: 'https://kotu.example' })), /uyuşmuyor/);
  await assert.rejects(() => discover('https://idp.ornek.local', doc({ token_endpoint: 'http://idp.ornek.local/token' })), /https/);
  await assert.rejects(() => discover('https://idp.ornek.local', doc({ jwks_uri: 'https://169.254.169.254/' })), /yasak/);
  await assert.rejects(() => discover('http://idp.ornek.local', doc()), /https/);
  await assert.rejects(() => exchangeCode({ token_endpoint: 'https://[::ffff:127.0.0.1]/t' }, 'c', doc()), /yasak/);
});

test('oidc: PKCE parametreleri ve nbf/azp kontrolleri', async () => {
  const st = makeState('gizli');
  assert.ok(st.codeChallenge);
  const verified = verifyState('gizli', st.state);
  assert.ok(verified.verifier);
  const url = buildAuthUrl(
    { client_id: 'cid', redirect_uri: 'https://app.local/cb' },
    { state: st.state, nonce: st.nonce, codeChallenge: st.codeChallenge, discovery: { authorization_endpoint: 'https://idp.local/auth' } },
  );
  const u = new URL(url);
  assert.equal(u.searchParams.get('code_challenge'), st.codeChallenge);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');

  let sentBody = '';
  await exchangeCode(
    { token_endpoint: 'https://idp.ornek.local/token', redirect_uri: 'https://app.local/cb', client_id: 'cid', client_secret: 'sec-1', code_verifier: verified.verifier },
    'kod-1',
    async (_url, init) => {
      sentBody = init.body.toString();
      return { ok: true, json: async () => ({ id_token: 'x.y.z' }) };
    },
  );
  assert.match(sentBody, /client_secret=sec-1/);
  assert.match(sentBody, new RegExp(`code_verifier=${verified.verifier}`));

  const futureNbf = signIdToken({ ...baseClaims, nbf: Math.floor(Date.now() / 1000) + 600 });
  assert.equal(verifyIdToken(futureNbf, jwks, { clientId: 'dora-app', nonce: 'n-1' }).reason, 'henuz_gecerli_degil');

  const multiAudBadAzp = signIdToken({ ...baseClaims, aud: ['dora-app', 'diger'], azp: 'diger' });
  assert.equal(verifyIdToken(multiAudBadAzp, jwks, { clientId: 'dora-app', nonce: 'n-1' }).reason, 'azp');
  const multiAudOkAzp = signIdToken({ ...baseClaims, aud: ['dora-app', 'diger'], azp: 'dora-app' });
  assert.equal(verifyIdToken(multiAudOkAzp, jwks, { clientId: 'dora-app', nonce: 'n-1' }).valid, true);
});
