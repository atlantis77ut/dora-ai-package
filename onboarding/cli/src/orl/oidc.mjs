// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// OIDC (OpenID Connect) — yetkilendirme kodu akışı, bağımlılıksız.
// Keşif belgesi, JWKS ile imza doğrulama (RS256), iss/aud/exp/nonce kontrolleri.

import crypto from 'node:crypto';
import { safeFetch, isBlockedHostname, normalizeHost, BLOCKED_MESSAGE } from './netguard.mjs';

/** Yerel sahte IdP ile deneme: döngü adresine ve düz http'ye yalnız açık anahtarla izin. */
function allowLoopback() {
  return process.env.DORA_ALLOW_LOOPBACK_OIDC === '1';
}

/** IdP istekleri: SSRF korumalı, yönlendirme izlenmez, 10 sn, 1 MB. */
export function oidcFetch(url, init = {}) {
  return safeFetch(url, { timeoutMs: 10_000, maxBytes: 1024 * 1024, allowLoopback: allowLoopback(), ...init });
}

/** IdP adresi: https zorunlu (döngü + izin hariç), iç/meta veri adresi yasak. */
export function assertIdpUrl(value, label = 'issuer') {
  let u;
  try {
    u = new URL(String(value));
  } catch {
    throw new Error(`${label} geçerli bir URL değil`);
  }
  const host = normalizeHost(u.hostname);
  const loop = host === 'localhost' || host === '::1' || /^127\./.test(host);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loop && allowLoopback())) {
    throw new Error(`${label} https olmalı`);
  }
  if (isBlockedHostname(host, { allowLoopback: allowLoopback() })) throw new Error(BLOCKED_MESSAGE);
  return u;
}

const trimSlash = (v) => String(v ?? '').replace(/\/+$/, '');

/** Keşif belgesini okur (issuer + /.well-known/openid-configuration) ve tutarlılığını denetler. */
const DISCOVERY_TTL_MS = 10 * 60_000;
const discoveryCache = new Map(); // issuer → { doc, exp }

export function clearDiscoveryCache() {
  discoveryCache.clear();
}

export async function discover(issuer, fetchImpl = oidcFetch) {
  assertIdpUrl(issuer);
  // önbellek yalnız gerçek istemcide (testler kendi fetch'ini verir)
  const cacheable = fetchImpl === oidcFetch;
  const hit = cacheable ? discoveryCache.get(issuer) : null;
  if (hit && hit.exp > Date.now()) return hit.doc;
  const doc = await discoverFresh(issuer, fetchImpl);
  if (cacheable) {
    if (discoveryCache.size > 20) discoveryCache.clear();
    discoveryCache.set(issuer, { doc, exp: Date.now() + DISCOVERY_TTL_MS });
  }
  return doc;
}

async function discoverFresh(issuer, fetchImpl) {
  const url = trimSlash(issuer) + '/.well-known/openid-configuration';
  const r = await fetchImpl(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`keşif belgesi alınamadı: HTTP ${r.status}`);
  const doc = await r.json();
  for (const k of ['authorization_endpoint', 'token_endpoint', 'jwks_uri']) {
    if (!doc[k]) throw new Error(`keşif belgesinde ${k} yok`);
    assertIdpUrl(doc[k], k);
  }
  // Belge başka bir issuer'a aitse (yanlış yapılandırma ya da sahte belge) client_secret gönderilmez.
  if (trimSlash(doc.issuer) !== trimSlash(issuer)) throw new Error('keşif belgesindeki issuer yapılandırmayla uyuşmuyor');
  return doc;
}

export function buildAuthUrl(cfg, { state, nonce, codeChallenge, discovery }) {
  const base = discovery?.authorization_endpoint ?? String(cfg.authorization_endpoint ?? '');
  if (!base) throw new Error('authorization_endpoint yok');
  const u = new URL(base);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.client_id);
  u.searchParams.set('redirect_uri', cfg.redirect_uri);
  u.searchParams.set('scope', cfg.scopes ?? 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  if (codeChallenge) {
    u.searchParams.set('code_challenge', codeChallenge);
    u.searchParams.set('code_challenge_method', 'S256');
  }
  return u.toString();
}

export async function exchangeCode(cfg, code, fetchImpl = oidcFetch) {
  assertIdpUrl(cfg.token_endpoint, 'token_endpoint');
  const params = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirect_uri,
    client_id: cfg.client_id,
  };
  if (cfg.client_secret) params.client_secret = cfg.client_secret;
  if (cfg.code_verifier) params.code_verifier = cfg.code_verifier;
  const body = new URLSearchParams(params);
  const r = await fetchImpl(cfg.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  });
  if (!r.ok) throw new Error(`token ucu hatası: HTTP ${r.status}`);
  const tok = await r.json();
  if (!tok.id_token) throw new Error('yanıtta id_token yok');
  return tok;
}

export async function fetchJwks(cfg, fetchImpl = oidcFetch) {
  assertIdpUrl(cfg.jwks_uri, 'jwks_uri');
  const r = await fetchImpl(cfg.jwks_uri, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`JWKS alınamadı: HTTP ${r.status}`);
  return r.json();
}

function decodeSegment(seg) {
  return JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'));
}

/** JWK (RSA/EC) → Node KeyObject. */
export function jwkToKey(jwk) {
  if (jwk.kty === 'RSA') return crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' });
  if (jwk.kty === 'EC') return crypto.createPublicKey({ key: { kty: 'EC', crv: jwk.crv, x: jwk.x, y: jwk.y }, format: 'jwk' });
  throw new Error('desteklenmeyen anahtar türü: ' + jwk.kty);
}

/**
 * id_token doğrular. Dönen: { valid, claims } veya { valid:false, reason }.
 * Şu kontroller: imza (JWKS), iss, aud, exp, nonce.
 */
export function verifyIdToken(idToken, jwks, { issuer, clientId, nonce, now = Date.now() } = {}) {
  const parts = String(idToken ?? '').split('.');
  if (parts.length !== 3) return { valid: false, reason: 'bicim' };
  let header;
  let claims;
  try {
    header = decodeSegment(parts[0]);
    claims = decodeSegment(parts[1]);
  } catch {
    return { valid: false, reason: 'bicim' };
  }
  if (header.alg !== 'RS256' && header.alg !== 'ES256') return { valid: false, reason: 'algoritma' };

  const keys = jwks?.keys ?? [];
  // kid varsa eşleşen anahtar zorunlu; yoksa yalnız tek anahtarlı JWKS kabul edilir
  const jwk = header.kid ? keys.find((k) => k.kid === header.kid) : keys.length === 1 ? keys[0] : undefined;
  if (!jwk) return { valid: false, reason: 'anahtar_yok', claims };

  let ok = false;
  try {
    const key = jwkToKey(jwk);
    const data = Buffer.from(parts[0] + '.' + parts[1]);
    const sig = Buffer.from(parts[2], 'base64url');
    // JWS ES256 imzası r||s (IEEE P1363) biçimindedir, DER değil
    ok = header.alg === 'ES256'
      ? crypto.verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, sig)
      : crypto.verify('RSA-SHA256', data, key, sig);
  } catch {
    ok = false;
  }
  if (!ok) return { valid: false, reason: 'imza', claims };

  if (issuer && claims.iss !== String(issuer).replace(/\/+$/, '') && claims.iss !== issuer) {
    return { valid: false, reason: 'issuer', claims };
  }
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (clientId && !aud.includes(clientId)) return { valid: false, reason: 'audience', claims };
  if (clientId && aud.length > 1 && claims.azp !== clientId) return { valid: false, reason: 'azp', claims };
  if (!claims.exp || claims.exp * 1000 < now) return { valid: false, reason: 'suresi_dolmus', claims };
  if (claims.nbf !== undefined && Number(claims.nbf) * 1000 > now + 60_000) return { valid: false, reason: 'henuz_gecerli_degil', claims };
  // beklenen nonce verildiyse token'da bulunmalı ve eşit olmalı
  if (nonce && claims.nonce !== nonce) return { valid: false, reason: 'nonce', claims };

  return { valid: true, claims };
}

export function makeState(secret, ttlMs = 10 * 60 * 1000) {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const payload = { nonce: crypto.randomBytes(16).toString('base64url'), verifier, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return { state: `${body}.${sig}`, nonce: payload.nonce, codeChallenge };
}

export function verifyState(secret, state) {
  const [body, sig] = String(state ?? '').split('.');
  if (!body || !sig) return null;
  const expect = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}
