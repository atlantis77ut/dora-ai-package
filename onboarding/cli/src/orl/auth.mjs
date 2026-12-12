// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Kimlik doğrulama ve yetkilendirme.
// - Parola: scrypt (node:crypto), kullanıcı başına rastgele tuz
// - Oturum: HMAC ile imzalı çerez; her oturumun kimliği (sid) ve ilk giriş anı (at) var.
//   Çıkışta sid iptal listesine yazılır; yenileme ilk girişten 7 günü aşamaz.
// - Roller: admin (teknik her şey) · user (iş arayüzü, teknik detay yok)
// - İlk kurulum: kullanıcı yoksa /api/auth/bootstrap ile yönetici oluşturulur; sunucu
//   bunun için tek kullanımlık bir kurulum anahtarı ister (requireSetupToken).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { matchTotpStep, hashCode } from './totp.mjs';

const SCRYPT = { N: 16384, r: 8, p: 1 };
const SESSION_TTL_S = 8 * 3600;
/** Yenilemeyle uzatılsa da bir oturum ilk girişten bu süreyi aşamaz. */
export const SESSION_ABSOLUTE_MAX_MS = 7 * 24 * 3600 * 1000;
const OTP_CHALLENGE_MS = 5 * 60 * 1000;
const DEVICE_TTL_MS = 30 * 24 * 3600 * 1000;
export const MIN_PASSWORD = 8;
export const COOKIE = 'dora_session';
export const VALID_ROLES = ['admin', 'user', 'auditor'];

// Bilinmeyen kullanıcı adında da aynı scrypt maliyeti ödensin (kullanıcı adı zamanlamayla sızmasın).
const DUMMY = hashPassword('dummy-password-for-timing', '00000000000000000000000000000000');

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32, SCRYPT).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
  try {
    const h = crypto.scryptSync(String(password), salt, 32, SCRYPT);
    return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

/** Olay döngüsünü kilitlemeden (libuv havuzunda) parola özeti üretir. */
export function hashPasswordAsync(password, salt = crypto.randomBytes(16).toString('hex')) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, 32, SCRYPT, (err, derived) => {
      if (err) return reject(err);
      resolve({ salt, hash: derived.toString('hex') });
    });
  });
}

/** Olay döngüsünü kilitlemeden parola doğrular. */
export function verifyPasswordAsync(password, salt, hash) {
  return new Promise((resolve) => {
    crypto.scrypt(String(password), salt, 32, SCRYPT, (err, derived) => {
      if (err) return resolve(false);
      try {
        resolve(crypto.timingSafeEqual(derived, Buffer.from(hash, 'hex')));
      } catch {
        resolve(false);
      }
    });
  });
}

/** Denetim kaydı alanı: satır/sekme kaydırma ve kontrol karakterleri temizlenir. */
export function auditField(v, max = 300) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .slice(0, max);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createAuthStore(dataDir, { requireSetupToken = false } = {}) {
  const USERS = path.join(dataDir, 'users.json');
  const SECRET = path.join(dataDir, 'secret.key');
  const AUDIT = path.join(dataDir, 'audit.log');
  const REVOKED = path.join(dataDir, 'revoked-sessions.json');
  const SETUP = path.join(dataDir, 'bootstrap-token');

  fs.mkdirSync(dataDir, { recursive: true });

  function secret() {
    if (!fs.existsSync(SECRET)) {
      fs.writeFileSync(SECRET, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    }
    return fs.readFileSync(SECRET, 'utf8').trim();
  }

  function users() {
    try {
      return JSON.parse(fs.readFileSync(USERS, 'utf8'));
    } catch {
      return [];
    }
  }

  /** Yarım yazılmış dosya kalmasın (disk dolu/çökme): geçici dosya + yeniden adlandırma. */
  function writeAtomic(file, text) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    // Windows: hedefi açık tutan bir süreç (virüs tarayıcı, yedekleme) rename'i kısa süre engelleyebilir
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (e) {
        if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e?.code)) {
          try {
            fs.unlinkSync(tmp);
          } catch {
            /* yok */
          }
          throw e;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
      }
    }
  }

  function saveUsers(list) {
    writeAtomic(USERS, JSON.stringify(list, null, 2) + '\n');
  }

  function publicUser(u) {
    return {
      id: u.id,
      username: u.username,
      name: u.name,
      role: u.role,
      created_at: u.created_at,
      last_login: u.last_login ?? null,
      totp_enabled: Boolean(u.totp_enabled),
      sso_linked: Boolean(u.oidc_sub),
    };
  }

  function audit(user, action, target = '') {
    const at = new Date().toISOString();
    const u = auditField(user ?? '-', 80);
    const a = auditField(action, 60);
    const t = auditField(target);
    const line = `${at}\t${u}\t${a}\t${t}\n`;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const maxBytes = Math.max(1024, Number(process.env.DORA_AUDIT_MAX_BYTES) || 10 * 1024 * 1024);
      try {
        if (fs.existsSync(AUDIT) && fs.statSync(AUDIT).size >= maxBytes) {
          const stamp = at.replace(/[:.]/g, '-');
          fs.renameSync(AUDIT, path.join(dataDir, `audit.${stamp}.log`));
        }
      } catch {
        /* döndürme başarısızsa mevcut dosyaya eklemeye devam */
      }
      fs.appendFileSync(AUDIT, line, { mode: 0o600 });
      if (process.env.DORA_AUDIT_STDOUT === '1') {
        process.stdout.write(JSON.stringify({ type: 'audit', at, user: u, action: a, target: t }) + '\n');
      }
    } catch {
      /* denetim yazılamazsa akış durmasın */
    }
  }

  // ── iptal edilen oturumlar (çıkış) ─────────────────────
  let revokedCache = null;
  function revoked() {
    if (!revokedCache) {
      try {
        revokedCache = JSON.parse(fs.readFileSync(REVOKED, 'utf8'));
      } catch {
        revokedCache = {};
      }
    }
    return revokedCache;
  }

  function revoke(session) {
    if (!session?.sid) return;
    const now = Date.now();
    const next = {};
    for (const [sid, exp] of Object.entries(revoked())) if (exp > now) next[sid] = exp;
    // yenileme aynı sid ile daha geç exp üretebilir; iptal mutlak sınıra kadar sürer
    const at = Number(session.at);
    next[session.sid] = Number.isFinite(at) ? at + SESSION_ABSOLUTE_MAX_MS : now + SESSION_ABSOLUTE_MAX_MS;
    revokedCache = next;
    writeAtomic(REVOKED, JSON.stringify(next) + '\n');
  }

  // ── imzalı belirteçler ─────────────────────────────────
  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  /** İmzayı doğrular ve yükü döner; süre/sahne kontrolü çağırana kalır. */
  function unsign(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expect = crypto.createHmac('sha256', secret()).update(parts[0]).digest('base64url');
    if (!safeEqual(parts[1], expect)) return null;
    try {
      const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      return p && typeof p === 'object' ? p : null;
    } catch {
      return null;
    }
  }

  /** via: 'sso' — oturum SSO ile açıldı (yenilemede korunur). */
  function sessionToken(u, { hours = 8, sid = crypto.randomBytes(16).toString('base64url'), at = Date.now(), via } = {}) {
    const ttl = Math.max(1, Math.min(168, Number(hours) || 8)) * 3600 * 1000;
    const exp = Math.min(Date.now() + ttl, at + SESSION_ABSOLUTE_MAX_MS);
    return sign({ uid: u.id, role: u.role, pv: u.hash.slice(0, 8), sid, at, exp, ...(via === 'sso' ? { via: 'sso' } : {}) });
  }

  /**
   * Bilinen cihaz: parolası doğru girilmiş tarayıcıya verilen imzalı çerez (30 gün). Kullanıcı
   * başına kilit bu cihazları etkilemez; saldırgan bilinen bir adı kilitleyerek gerçek kullanıcıyı
   * dışarıda bırakamaz. Oturum değildir (verify `stage` taşıyan belirteci reddeder). Parola
   * değişince geçersizleşir (eski parolayla alınmış çerez yeni parolanın denenmesinde muaf kalmasın).
   */
  function deviceToken(uid) {
    const u = users().find((x) => x.id === uid);
    if (!u) return null;
    return sign({ uid, stage: 'device', pv: u.hash.slice(0, 8), exp: Date.now() + DEVICE_TTL_MS });
  }

  function knownDevice(token, username) {
    const p = unsign(String(token ?? ''));
    if (!p || p.stage !== 'device' || !(p.exp >= Date.now())) return false;
    const u = users().find((x) => x.id === p.uid);
    return Boolean(u && p.pv === u.hash.slice(0, 8) && u.username.toLowerCase() === String(username ?? '').toLowerCase());
  }

  function verify(token) {
    const p = unsign(token);
    if (!p || p.stage) return null;
    // sid/at taşımayan (eski biçim) oturumlar kabul edilmez: bir kez yeniden giriş gerekir
    if (typeof p.sid !== 'string' || !Number.isFinite(p.at) || !Number.isFinite(p.exp)) return null;
    const now = Date.now();
    if (p.exp < now || p.at + SESSION_ABSOLUTE_MAX_MS < now) return null;
    if (revoked()[p.sid]) return null;
    const u = users().find((x) => x.id === p.uid);
    if (!u) return null;
    // parola değiştiyse eski oturum geçersiz
    if (p.pv !== u.hash.slice(0, 8)) return null;
    return { ...p, user: publicUser(u) };
  }

  /** Parola doğrulaması (yan etkisiz: last_login veya giriş kaydı yazmaz). */
  function checkPassword(uid, password) {
    const u = users().find((x) => x.id === uid);
    if (!u) {
      verifyPassword(password, DUMMY.salt, DUMMY.hash);
      return false;
    }
    return verifyPassword(password, u.salt, u.hash);
  }

  async function checkPasswordAsync(uid, password) {
    const u = users().find((x) => x.id === uid);
    if (!u) {
      await verifyPasswordAsync(password, DUMMY.salt, DUMMY.hash);
      return false;
    }
    return verifyPasswordAsync(password, u.salt, u.hash);
  }

  // ── iki adımlı giriş meydan okuması ────────────────────
  const usedChallenges = new Map(); // jti → exp (tek kullanımlık)

  function otpChallenge(uid, via) {
    return sign({ uid, stage: 'otp', jti: crypto.randomBytes(12).toString('base64url'), exp: Date.now() + OTP_CHALLENGE_MS, ...(via === 'sso' ? { via: 'sso' } : {}) });
  }

  /** Meydan okuma imzalı ve süresi geçerliyse kullanıcı kimliğini döner (tüketmez). */
  function challengeUser(token) {
    const p = unsign(String(token ?? ''));
    if (!p || p.stage !== 'otp' || !p.jti || !(p.exp >= Date.now()) || usedChallenges.has(p.jti)) return null;
    return p.uid;
  }

  async function loginAsync(username, password, hours = 8) {
    const list = users();
    const u = list.find((x) => x.username.toLowerCase() === String(username ?? '').toLowerCase());
    if (!u) {
      await verifyPasswordAsync(password, DUMMY.salt, DUMMY.hash);
      return { ok: false, error: 'kullanıcı adı veya parola hatalı' };
    }
    if (!(await verifyPasswordAsync(password, u.salt, u.hash))) {
      return { ok: false, error: 'kullanıcı adı veya parola hatalı' };
    }
    if (u.totp_enabled) {
      return { ok: true, otpRequired: true, challenge: otpChallenge(u.id), user: publicUser(u) };
    }
    u.last_login = new Date().toISOString();
    saveUsers(list);
    audit(u.username, 'login');
    return { ok: true, token: sessionToken(u, { hours }), user: publicUser(u) };
  }

  function login(username, password, hours = 8) {
    const list = users();
    const u = list.find((x) => x.username.toLowerCase() === String(username ?? '').toLowerCase());
    if (!u) {
      verifyPassword(password, DUMMY.salt, DUMMY.hash);
      return { ok: false, error: 'kullanıcı adı veya parola hatalı' };
    }
    if (!verifyPassword(password, u.salt, u.hash)) return { ok: false, error: 'kullanıcı adı veya parola hatalı' };
    if (u.totp_enabled) {
      return { ok: true, otpRequired: true, challenge: otpChallenge(u.id), user: publicUser(u) };
    }
    u.last_login = new Date().toISOString();
    saveUsers(list);
    audit(u.username, 'login');
    return { ok: true, token: sessionToken(u, { hours }), user: publicUser(u) };
  }

  // ── ilk kurulum ────────────────────────────────────────
  /** Kullanıcı yoksa kurulum anahtarını (yoksa üretip) döner; varsa null. */
  function ensureSetupToken() {
    if (users().length) {
      try {
        fs.unlinkSync(SETUP);
      } catch {
        /* yok */
      }
      return null;
    }
    if (!fs.existsSync(SETUP)) {
      fs.writeFileSync(SETUP, crypto.randomBytes(18).toString('base64url') + '\n', { mode: 0o600 });
    }
    return fs.readFileSync(SETUP, 'utf8').trim();
  }

  async function bootstrapAsync({ username, password, name, setup_token: setupToken }) {
    if (users().length) return { ok: false, error: 'kurulum zaten yapılmış' };
    if (requireSetupToken) {
      let expected = '';
      try {
        expected = fs.readFileSync(SETUP, 'utf8').trim();
      } catch {
        return { ok: false, error: 'kurulum anahtarı yok — sunucuyu yeniden başlatın' };
      }
      if (!expected || !safeEqual(String(setupToken ?? '').trim(), expected)) {
        return { ok: false, error: 'kurulum anahtarı hatalı' };
      }
    }
    if (!String(username ?? '').trim() || String(password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` };
    }
    const { salt, hash } = await hashPasswordAsync(password);
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username: String(username).trim().slice(0, 40),
      name: String(name ?? username).trim().slice(0, 80),
      role: 'admin',
      salt,
      hash,
      created_at: new Date().toISOString(),
      last_login: null,
    };
    saveUsers([u]);
    try {
      fs.unlinkSync(SETUP);
    } catch {
      /* yok */
    }
    audit(u.username, 'bootstrap', 'ilk yönetici');
    return { ok: true, token: sessionToken(u, { hours: SESSION_TTL_S / 3600 }), user: publicUser(u) };
  }

  function bootstrap({ username, password, name, setup_token: setupToken }) {
    if (users().length) return { ok: false, error: 'kurulum zaten yapılmış' };
    if (requireSetupToken) {
      let expected = '';
      try {
        expected = fs.readFileSync(SETUP, 'utf8').trim();
      } catch {
        return { ok: false, error: 'kurulum anahtarı yok — sunucuyu yeniden başlatın' };
      }
      if (!expected || !safeEqual(String(setupToken ?? '').trim(), expected)) {
        return { ok: false, error: 'kurulum anahtarı hatalı' };
      }
    }
    if (!String(username ?? '').trim() || String(password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` };
    }
    const { salt, hash } = hashPassword(password);
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username: String(username).trim().slice(0, 40),
      name: String(name ?? username).trim().slice(0, 80),
      role: 'admin',
      salt,
      hash,
      created_at: new Date().toISOString(),
      last_login: null,
    };
    saveUsers([u]);
    try {
      fs.unlinkSync(SETUP);
    } catch {
      /* yok */
    }
    audit(u.username, 'bootstrap', 'ilk yönetici');
    return { ok: true, token: sessionToken(u, { hours: SESSION_TTL_S / 3600 }), user: publicUser(u) };
  }

  /** Mevcut oturumu yeniler: aynı sid, aynı ilk giriş anı (mutlak sınır korunur). */
  function refresh(session, hours = 8) {
    if (!session?.sid || !Number.isFinite(session.at)) return null;
    const u = users().find((x) => x.id === session.uid);
    if (!u) return null;
    return sessionToken(u, { hours, sid: session.sid, at: session.at, via: session.via });
  }

  /** Doğrulanmış bir dış kimlik (SSO) için yeni oturum; TOTP açıksa önce kod istenir. */
  function startSession(uid, hours = 8) {
    const list = users();
    const u = list.find((x) => x.id === uid);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    if (u.totp_enabled) return { ok: true, otpRequired: true, challenge: otpChallenge(u.id, 'sso') };
    u.last_login = new Date().toISOString();
    saveUsers(list);
    return { ok: true, token: sessionToken(u, { hours, via: 'sso' }), user: publicUser(u) };
  }

  /**
   * SSO kimliğini yerel kullanıcıya bağlar.
   * Sıra: kayıtlı (iss, sub) bağı → e-posta (yalnız doğrulanmışsa ya da yönetici açıkça
   * "e-postaya güven" dediyse; ilk eşleşmede bağ kaydedilir) → otomatik hesap (kullanıcı rolü).
   */
  function linkSso({ iss, sub, email, emailVerified, trustEmail, autoProvision, name }) {
    const issuer = String(iss ?? '');
    const subject = String(sub ?? '');
    if (!issuer || !subject) return { ok: false, error: 'kimlikte iss/sub yok' };
    const list = users();
    let u = list.find((x) => x.oidc_iss === issuer && x.oidc_sub === subject);
    if (u) return { ok: true, user: publicUser(u) };

    const mail = String(email ?? '').trim().toLowerCase();
    // e-posta yalnız düz bir adresse ve doğrulanmışsa (ya da IdP iddia göndermiyor ve yönetici güveniyorsa)
    // kullanılır; boşluk/CRLF içeren değer kullanıcı adına ve e-posta başlıklarına girmez
    const mailTrusted = /^[^\s<>"(),;:\\]+@[^\s<>"(),;:\\]+$/.test(mail) &&
      (emailVerified === true || (trustEmail === true && emailVerified === undefined));
    if (mailTrusted) {
      u = list.find((x) => x.username.toLowerCase() === mail);
      if (u) {
        if (u.oidc_sub) return { ok: false, error: 'bu hesap başka bir SSO kimliğine bağlı' };
        u.oidc_iss = issuer;
        u.oidc_sub = subject;
        saveUsers(list);
        audit(u.username, 'sso_linked', issuer);
        return { ok: true, user: publicUser(u) };
      }
    }
    if (!autoProvision) return { ok: false, error: 'bu hesap için yetki tanımlı değil' };
    const username = (mailTrusted ? mail : 'sso-' + crypto.createHash('sha256').update(issuer + '\n' + subject).digest('hex').slice(0, 16)).slice(0, 40);
    if (list.some((x) => x.username.toLowerCase() === username.toLowerCase())) {
      return { ok: false, error: 'kullanıcı adı çakışıyor' };
    }
    const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('base64url'));
    u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username,
      name: String(name ?? username).trim().slice(0, 80),
      role: 'user',
      salt,
      hash,
      oidc_iss: issuer,
      oidc_sub: subject,
      created_at: new Date().toISOString(),
      last_login: null,
    };
    list.push(u);
    saveUsers(list);
    audit(u.username, 'sso_provisioned', issuer);
    return { ok: true, user: publicUser(u) };
  }

  // ── TOTP ───────────────────────────────────────────────
  /** Bekleyen TOTP sırrını yazar (henüz etkin değil). */
  function setPendingTotp(uid, secret) {
    const list = users();
    const u = list.find((x) => x.id === uid);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    if (u.totp_enabled) return { ok: false, error: 'iki adımlı doğrulama zaten açık — önce kapatın' };
    u.totp_pending = secret;
    saveUsers(list);
    return { ok: true };
  }

  /** Kodu doğrulayıp TOTP'yi etkinleştirir; kurtarma kodlarının özetlerini saklar. */
  function enableTotp(uid, code, codes) {
    const list = users();
    const u = list.find((x) => x.id === uid);
    if (!u || !u.totp_pending) return { ok: false, error: 'kurulum başlatılmamış' };
    const step = matchTotpStep(u.totp_pending, code);
    if (step < 0) return { ok: false, error: 'kod doğrulanamadı' };
    u.totp_secret = u.totp_pending;
    delete u.totp_pending;
    u.totp_enabled = true;
    u.totp_last_step = step;
    u.recovery_hashes = (codes ?? []).map((c) => hashCode(c));
    saveUsers(list);
    audit(u.username, 'totp_enabled');
    return { ok: true, user: publicUser(u) };
  }

  function disableTotp(uid) {
    const list = users();
    const u = list.find((x) => x.id === uid);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    delete u.totp_secret;
    delete u.totp_pending;
    delete u.totp_last_step;
    u.totp_enabled = false;
    u.recovery_hashes = [];
    saveUsers(list);
    audit(u.username, 'totp_disabled');
    return { ok: true, user: publicUser(u) };
  }

  /** İki adımlı girişin ikinci aşaması: TOTP veya kurtarma kodu. Meydan okuma tek kullanımlık. */
  function verifyOtp(challengeToken, code, hours = 8) {
    const p = unsign(String(challengeToken ?? ''));
    if (!p || p.stage !== 'otp' || !p.jti) return { ok: false, error: 'geçersiz meydan okuma' };
    const now = Date.now();
    if (!(p.exp >= now) || usedChallenges.has(p.jti)) return { ok: false, error: 'süre doldu, tekrar giriş yapın' };

    const list = users();
    const u = list.find((x) => x.id === p.uid);
    if (!u || !u.totp_enabled) return { ok: false, error: 'kullanıcı yok' };

    const clean = String(code ?? '').trim().toUpperCase();
    const recoveryIdx = (u.recovery_hashes ?? []).indexOf(hashCode(clean));
    const step = recoveryIdx >= 0 ? -1 : matchTotpStep(u.totp_secret, clean);
    // aynı zaman adımındaki kod ikinci kez kullanılamaz
    const totpOk = step >= 0 && step > (Number(u.totp_last_step) || 0);
    if (!totpOk && recoveryIdx < 0) {
      audit(u.username, 'otp_failed');
      return { ok: false, error: 'kod hatalı' };
    }
    for (const [jti, exp] of usedChallenges) if (exp < now) usedChallenges.delete(jti);
    usedChallenges.set(p.jti, p.exp);
    if (recoveryIdx >= 0) {
      u.recovery_hashes.splice(recoveryIdx, 1);
      audit(u.username, 'recovery_code_used');
    } else {
      u.totp_last_step = step;
    }

    u.last_login = new Date().toISOString();
    saveUsers(list);
    audit(u.username, 'login');
    return { ok: true, token: sessionToken(u, { hours, via: p.via }), user: publicUser(u) };
  }

  // ── kullanıcı yönetimi ─────────────────────────────────
  function createUser({ username, password, name, role }) {
    if (!String(username ?? '').trim() || String(password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` };
    }
    if (!VALID_ROLES.includes(role)) return { ok: false, error: 'rol admin, user veya auditor olmalı' };
    const list = users();
    if (list.some((x) => x.username.toLowerCase() === String(username).trim().toLowerCase())) {
      return { ok: false, error: 'bu kullanıcı adı zaten var' };
    }
    const { salt, hash } = hashPassword(password);
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username: String(username).trim().slice(0, 40),
      name: String(name ?? username).trim().slice(0, 80),
      role,
      salt,
      hash,
      created_at: new Date().toISOString(),
      last_login: null,
    };
    list.push(u);
    saveUsers(list);
    return { ok: true, user: publicUser(u) };
  }

  async function createUserAsync({ username, password, name, role }) {
    if (!String(username ?? '').trim() || String(password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` };
    }
    if (!VALID_ROLES.includes(role)) return { ok: false, error: 'rol admin, user veya auditor olmalı' };
    const list = users();
    if (list.some((x) => x.username.toLowerCase() === String(username).trim().toLowerCase())) {
      return { ok: false, error: 'bu kullanıcı adı zaten var' };
    }
    const { salt, hash } = await hashPasswordAsync(password);
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username: String(username).trim().slice(0, 40),
      name: String(name ?? username).trim().slice(0, 80),
      role,
      salt,
      hash,
      created_at: new Date().toISOString(),
      last_login: null,
    };
    list.push(u);
    saveUsers(list);
    return { ok: true, user: publicUser(u) };
  }

  function updateUser(id, patch) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    if (patch.password !== undefined && String(patch.password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `parola en az ${MIN_PASSWORD} karakter` };
    }
    if (patch.role && VALID_ROLES.includes(patch.role) && patch.role !== u.role) {
      if (u.role === 'admin' && list.filter((x) => x.role === 'admin').length === 1) {
        return { ok: false, error: 'son yöneticinin rolü değiştirilemez' };
      }
      u.role = patch.role;
    }
    if (patch.name) u.name = String(patch.name).slice(0, 80);
    if (patch.password !== undefined) {
      const { salt, hash } = hashPassword(patch.password);
      u.salt = salt;
      u.hash = hash;
    }
    saveUsers(list);
    return { ok: true, user: publicUser(u) };
  }

  async function updateUserAsync(id, patch) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    if (patch.password !== undefined && String(patch.password ?? '').length < MIN_PASSWORD) {
      return { ok: false, error: `parola en az ${MIN_PASSWORD} karakter` };
    }
    if (patch.role && VALID_ROLES.includes(patch.role) && patch.role !== u.role) {
      if (u.role === 'admin' && list.filter((x) => x.role === 'admin').length === 1) {
        return { ok: false, error: 'son yöneticinin rolü değiştirilemez' };
      }
      u.role = patch.role;
    }
    if (patch.name) u.name = String(patch.name).slice(0, 80);
    if (patch.password !== undefined) {
      const { salt, hash } = await hashPasswordAsync(patch.password);
      u.salt = salt;
      u.hash = hash;
    }
    saveUsers(list);
    return { ok: true, user: publicUser(u) };
  }

  function removeUser(id) {
    const list = users();
    const u = list.find((x) => x.id === id);
    if (!u) return { ok: false, error: 'kullanıcı yok' };
    const admins = list.filter((x) => x.role === 'admin');
    if (u.role === 'admin' && admins.length === 1) return { ok: false, error: 'son yönetici silinemez' };
    saveUsers(list.filter((x) => x.id !== id));
    return { ok: true };
  }

  function listAudit(limit = 100) {
    try {
      const lines = fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean);
      return lines.slice(-limit).reverse().map((l) => {
        const [at, user, action, target] = l.split('\t');
        return { at, user, action, target };
      });
    } catch {
      return [];
    }
  }

  return {
    users: () => users().map(publicUser),
    hasUsers: () => users().length > 0,
    login,
    loginAsync,
    checkPassword,
    checkPasswordAsync,
    challengeUser,
    ensureSetupToken,
    bootstrap,
    bootstrapAsync,
    createUser,
    createUserAsync,
    updateUser,
    updateUserAsync,
    removeUser,
    verify,
    refresh,
    revoke,
    deviceToken,
    knownDevice,
    startSession,
    linkSso,
    setPendingTotp,
    enableTotp,
    disableTotp,
    verifyOtp,
    audit,
    listAudit,
  };
}
