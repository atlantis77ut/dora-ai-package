import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword, createAuthStore } from '../../src/orl/auth.mjs';
import { generateSecret, totp } from '../../src/orl/totp.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dora-auth-'));

test('auth: parola özeti doğrular, yanlış parolayı reddeder', () => {
  const { salt, hash } = hashPassword('Gizli12345');
  assert.equal(verifyPassword('Gizli12345', salt, hash), true);
  assert.equal(verifyPassword('yanlis', salt, hash), false);
});

test('auth: aynı parola farklı tuzla farklı özet üretir', () => {
  const a = hashPassword('AyniParola');
  const b = hashPassword('AyniParola');
  assert.notEqual(a.hash, b.hash);
  assert.equal(verifyPassword('AyniParola', b.salt, b.hash), true);
});

test('auth: bootstrap ilk yöneticiyi oluşturur, ikinci kez reddeder', () => {
  const store = createAuthStore(tmp());
  assert.equal(store.hasUsers(), false);
  const r = store.bootstrap({ username: 'admin', password: 'Yonetici123', name: 'Yönetici' });
  assert.equal(r.ok, true);
  assert.equal(r.user.role, 'admin');
  const again = store.bootstrap({ username: 'x', password: '12345678' });
  assert.equal(again.ok, false);
});

test('auth: bootstrap kısa parolayı reddeder', () => {
  const store = createAuthStore(tmp());
  const r = store.bootstrap({ username: 'admin', password: 'kisa' });
  assert.equal(r.ok, false);
});

test('auth: giriş doğru parolayla token üretir, yanlışta reddeder', () => {
  const store = createAuthStore(tmp());
  store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const ok = store.login('admin', 'Yonetici123');
  assert.equal(ok.ok, true);
  assert.ok(ok.token);
  const bad = store.login('admin', 'yanlis');
  assert.equal(bad.ok, false);
});

test('auth: token doğrulanır ve kullanıcı döner', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const v = store.verify(b.token);
  assert.equal(v.user.username, 'admin');
  assert.equal(v.role, 'admin');
});

test('auth: bozuk token reddedilir', () => {
  const store = createAuthStore(tmp());
  store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  assert.equal(store.verify('abc.def'), null);
  assert.equal(store.verify(''), null);
});

test('auth: parola değişince eski token geçersizleşir', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  assert.ok(store.verify(b.token));
  store.updateUser(b.user.id, { password: 'YeniParola123' });
  assert.equal(store.verify(b.token), null, 'eski oturum düşmeli');
  const login = store.login('admin', 'YeniParola123');
  assert.equal(login.ok, true);
  assert.ok(store.verify(login.token));
});

test('auth: refresh yeni token üretir', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const session = store.verify(b.token);
  const fresh = store.refresh(session, 4);
  assert.ok(fresh);
  const v = store.verify(fresh);
  assert.equal(v.user.username, 'admin');
  assert.equal(v.sid, session.sid, 'yenileme aynı oturumu sürdürür');
  assert.equal(v.at, session.at, 'ilk giriş anı korunur');
  assert.equal(store.refresh(b.user, 4), null, 'oturum yükü olmadan yenileme yok');
});

test('auth: çıkış oturumu iptal eder, diğer oturum sürer', () => {
  const dir = tmp();
  const store = createAuthStore(dir);
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const other = store.login('admin', 'Yonetici123');
  store.revoke(store.verify(b.token));
  assert.equal(store.verify(b.token), null);
  assert.ok(store.verify(other.token));
  assert.equal(createAuthStore(dir).verify(b.token), null, 'iptal yeniden başlatmada da geçerli');
});

test('auth: sid taşımayan eski biçim token reddedilir', () => {
  const dir = tmp();
  const store = createAuthStore(dir);
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const u = JSON.parse(fs.readFileSync(path.join(dir, 'users.json'), 'utf8'))[0];
  const key = fs.readFileSync(path.join(dir, 'secret.key'), 'utf8').trim();
  const body = Buffer.from(JSON.stringify({ uid: u.id, role: 'admin', pv: u.hash.slice(0, 8), exp: Date.now() + 60000 })).toString('base64url');
  const legacy = body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url');
  assert.equal(store.verify(legacy), null);
  assert.ok(store.verify(b.token));
});

test('auth: kurulum anahtarı zorunluysa yanlış/eksik anahtar reddedilir', () => {
  const store = createAuthStore(tmp(), { requireSetupToken: true });
  const setup = store.ensureSetupToken();
  assert.ok(setup && setup.length >= 20);
  assert.equal(store.bootstrap({ username: 'admin', password: 'Yonetici123' }).ok, false);
  assert.equal(store.bootstrap({ username: 'admin', password: 'Yonetici123', setup_token: 'yanlis' }).ok, false);
  const r = store.bootstrap({ username: 'admin', password: 'Yonetici123', setup_token: setup });
  assert.equal(r.ok, true);
  assert.equal(store.ensureSetupToken(), null, 'kurulumdan sonra anahtar yok');
});

test('auth: checkPassword yan etkisiz doğrular', () => {
  const dir = tmp();
  const store = createAuthStore(dir);
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  assert.equal(store.checkPassword(b.user.id, 'Yonetici123'), true);
  assert.equal(store.checkPassword(b.user.id, 'yanlis'), false);
  assert.equal(store.checkPassword('usr-yok', 'Yonetici123'), false);
  assert.equal(store.users()[0].last_login, null);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'audit.log'), 'utf8'), /\tlogin\t/);
});

test('auth: TOTP kodu ve meydan okuma tek kullanımlık', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const secret = generateSecret();
  assert.equal(store.setPendingTotp(b.user.id, secret).ok, true);
  // etkinleştirme kodu bir önceki adımdan: girişte geçerli adım kullanılabilsin
  assert.equal(store.enableTotp(b.user.id, totp(secret, { t: Date.now() - 30000 }), ['AAAAA-BBBBB']).ok, true);
  assert.equal(store.setPendingTotp(b.user.id, generateSecret()).ok, false, 'açıkken yeniden kurulum yok');

  const c1 = store.login('admin', 'Yonetici123');
  assert.equal(c1.otpRequired, true);
  assert.equal(store.challengeUser(c1.challenge), b.user.id);
  const code = totp(secret);
  assert.equal(store.verifyOtp(c1.challenge, code).ok, true);
  assert.equal(store.challengeUser(c1.challenge), null, 'kullanılan meydan okuma geçersiz');
  assert.equal(store.verifyOtp(c1.challenge, 'AAAAA-BBBBB').ok, false, 'meydan okuma tekrar kullanılamaz');

  const c2 = store.login('admin', 'Yonetici123');
  assert.equal(store.verifyOtp(c2.challenge, code).ok, false, 'aynı TOTP kodu tekrar kullanılamaz');
  assert.equal(store.verifyOtp(c2.challenge, 'aaaaa-bbbbb').ok, true, 'kurtarma kodu çalışır');
  const c3 = store.login('admin', 'Yonetici123');
  assert.equal(store.verifyOtp(c3.challenge, 'AAAAA-BBBBB').ok, false, 'kurtarma kodu tek kullanımlık');
  assert.equal(store.challengeUser('e30.abc'), null);
});

test('auth: son yöneticinin rolü düşürülemez', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  assert.equal(store.updateUser(b.user.id, { role: 'user' }).ok, false);
  const second = store.createUser({ username: 'ikinci', password: 'Parola12345', role: 'admin' });
  assert.equal(store.updateUser(b.user.id, { role: 'user' }).ok, true);
  assert.equal(store.updateUser(second.user.id, { role: 'user' }).ok, false);
});

test('auth: denetim kaydına satır enjekte edilemez', () => {
  const dir = tmp();
  const store = createAuthStore(dir);
  store.audit('x\n2000-01-01T00:00:00Z\tadmin\tuser_delete', 'login_failed', 'a\r\nb');
  const lines = fs.readFileSync(path.join(dir, 'audit.log'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].split('\t').length, 4);
});

test('auth: SSO bağlama kuralları', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin@ornek.local', password: 'Yonetici123' });
  const base = { iss: 'https://idp', sub: 's-1', email: 'admin@ornek.local' };
  assert.equal(store.linkSso({ ...base }).ok, false, 'doğrulanmamış e-posta bağlanmaz');
  assert.equal(store.linkSso({ ...base, sub: 'admin@ornek.local' }).ok, false, 'sub kullanıcı adıyla eşlenmez');
  const linked = store.linkSso({ ...base, emailVerified: true });
  assert.equal(linked.user.id, b.user.id);
  assert.equal(store.linkSso({ iss: 'https://idp', sub: 's-1' }).user.id, b.user.id, 'kayıtlı bağ e-postasız da çalışır');
  assert.equal(store.linkSso({ ...base, sub: 's-2', emailVerified: true }).ok, false, 'başka sub aynı hesaba bağlanamaz');
  const prov = store.linkSso({ iss: 'https://idp', sub: 's-3', email: 'yeni@ornek.local', autoProvision: true });
  assert.equal(prov.user.role, 'user');
  assert.match(prov.user.username, /^sso-/, 'doğrulanmamış e-posta kullanıcı adı olmaz');
  assert.equal(store.linkSso({ iss: 'https://idp', sub: 's-4', email: 'x@ornek.local', trustEmail: true, autoProvision: true }).user.username, 'x@ornek.local');
});

test('auth: kullanıcı oluşturma ve rol ataması', () => {
  const store = createAuthStore(tmp());
  store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const r = store.createUser({ username: 'ayse', password: 'Parola12345', name: 'Ayşe', role: 'user' });
  assert.equal(r.ok, true);
  assert.equal(r.user.role, 'user');
  const dup = store.createUser({ username: 'AYSE', password: 'Parola12345', role: 'user' });
  assert.equal(dup.ok, false, 'kullanıcı adı büyük/küçük harf duyarsız olmalı');
});

test('auth: son yönetici silinemez', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const r = store.removeUser(b.user.id);
  assert.equal(r.ok, false);
});

test('auth: trust_email açıkça doğrulanmamış e-postaya ve CRLF içeren adrese güvenmez', () => {
  const store = createAuthStore(tmp());
  store.bootstrap({ username: 'admin@ornek.local', password: 'Yonetici123' });
  const base = { iss: 'https://idp', sub: 's-1', email: 'admin@ornek.local', trustEmail: true };
  assert.equal(store.linkSso({ ...base, emailVerified: false }).ok, false);
  const crlf = store.linkSso({ iss: 'https://idp', sub: 's-9', email: 'a@b.c\r\nBcc: x@y.z', emailVerified: true, autoProvision: true });
  assert.match(crlf.user.username, /^sso-/);
});

test('auth: çıkış iptali yenilenmiş kopyaları da kapsar', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const s1 = store.verify(b.token);
  const refreshed = store.refresh(s1, 168);
  store.revoke(s1);
  assert.equal(store.verify(b.token), null);
  assert.equal(store.verify(refreshed), null, 'aynı sid ile yenilenmiş çerez de geçersiz');
});

test('auth: bilinen cihaz belirteci yalnız kendi kullanıcısı için geçerli ve oturum sayılmaz', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  store.createUser({ username: 'ali', password: 'Kullanici123', role: 'user' });
  const dev = store.deviceToken(b.user.id);
  assert.equal(store.knownDevice(dev, 'ADMIN'), true);
  assert.equal(store.knownDevice(dev, 'ali'), false, 'başka kullanıcı adı için geçersiz');
  assert.equal(store.knownDevice(dev + 'x', 'admin'), false, 'imza bozulursa geçersiz');
  assert.equal(store.knownDevice(b.token, 'admin'), false, 'oturum belirteci cihaz sayılmaz');
  assert.equal(store.verify(dev), null, 'cihaz belirteci oturum açmaz');
  store.updateUser(b.user.id, { password: 'YeniParola456' });
  assert.equal(store.knownDevice(dev, 'admin'), false, 'parola değişince cihaz belirteci geçersiz');
});

test('auth: SSO işareti yalnız SSO oturumunda ve yenilemede korunur', () => {
  const store = createAuthStore(tmp());
  const b = store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  assert.equal(store.verify(b.token).via, undefined);
  const pw = store.login('admin', 'Yonetici123');
  assert.equal(store.verify(pw.token).via, undefined, 'parola girişi SSO sayılmaz');
  const sso = store.startSession(b.user.id);
  const s = store.verify(sso.token);
  assert.equal(s.via, 'sso');
  assert.equal(store.verify(store.refresh(s, 8)).via, 'sso');
});

test("auth: apostroflu doğrulanmış e-posta mevcut hesaba bağlanır", () => {
  const store = createAuthStore(tmp());
  store.bootstrap({ username: 'admin', password: 'Yonetici123' });
  const u = store.createUser({ username: "o'brien@ornek.local", password: 'Kullanici123', role: 'user' });
  assert.equal(u.ok, true);
  const r = store.linkSso({ iss: 'https://idp', sub: 's-ob', email: "O'Brien@ornek.local", emailVerified: true });
  assert.equal(r.ok, true);
  assert.equal(r.user.id, u.user.id);
});

test('auth: asenkron scrypt, auditor rolü ve denetim kaydı döndürme', async () => {
  const dir = tmp();
  const store = createAuthStore(dir);
  const b = await store.bootstrapAsync({ username: 'admin', password: 'Yonetici123' });
  assert.equal(b.ok, true);
  const aud = await store.createUserAsync({ username: 'denetci', password: 'Denetci1234', role: 'auditor' });
  assert.equal(aud.ok, true);
  assert.equal(aud.user.role, 'auditor');
  const loginOk = await store.loginAsync('denetci', 'Denetci1234');
  assert.equal(loginOk.ok, true);
  assert.equal(await store.checkPasswordAsync(aud.user.id, 'Denetci1234'), true);
  assert.equal(await store.checkPasswordAsync(aud.user.id, 'yanlis'), false);

  // audit.log boyut sınırını aşınca eski kayıtları kaybetmeden döndürülür
  const prevMax = process.env.DORA_AUDIT_MAX_BYTES;
  process.env.DORA_AUDIT_MAX_BYTES = '1024';
  try {
    for (let i = 0; i < 30; i++) store.audit('admin', 'test_event', 'x'.repeat(60));
    const rotated = fs.readdirSync(dir).filter((f) => /^audit\..+\.log$/.test(f));
    assert.ok(rotated.length >= 1, 'audit.log döndürülmeli');
  } finally {
    if (prevMax === undefined) delete process.env.DORA_AUDIT_MAX_BYTES;
    else process.env.DORA_AUDIT_MAX_BYTES = prevMax;
  }
});
