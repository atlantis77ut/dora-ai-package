// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Cloudflare Workers + D1 + Static Assets sunucusuz uygulama katmanı.
// Tüm DORA AI Package API uçlarını, RBAC (admin/user/auditor), TOTP, OIDC (PKCE),
// AES-256-GCM sır şifreleme, kanıt paketi (ZIP + Ed25519) ve PDF yönetim raporunu sunar.

import crypto from 'node:crypto';
import { BUNDLE } from './catalogs.generated.mjs';
import { createReporting, reportingStatus, markSent } from '../onboarding/cli/src/orl/deadlines.mjs';
import { parseInventoryCsv, INVENTORY_CSV_TEMPLATE } from '../onboarding/cli/src/orl/csv.mjs';
import { incidentFromEvent, shouldCreateIncident, mergeIncidents, nextSeq, normalizeRules, DEFAULT_KEYWORD_RULES } from '../onboarding/cli/src/orl/incident.mjs';
import { buildIndex, search as searchIndex } from '../onboarding/cli/src/orl/search.mjs';
import { buildManagementReport } from '../onboarding/cli/src/orl/report.mjs';
import { generateSecret, otpauthUrl, generateRecoveryCodes, matchTotpStep, hashCode } from '../onboarding/cli/src/orl/totp.mjs';

const COOKIE = 'dora_session';
const DEVICE_COOKIE = 'dora_device';
const MIN_PASSWORD = 8;
const VALID_ROLES = ['admin', 'user', 'auditor'];
const SESSION_ABSOLUTE_MAX_MS = 7 * 24 * 3600 * 1000;
const OTP_CHALLENGE_MS = 5 * 60 * 1000;
const DEVICE_TTL_MS = 30 * 24 * 3600 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
const EVIDENCE_FORMAT = 'dora-evidence-v1';
const LICENSE_PREFIX = 'DORA-LIC-v1';

const TLPT_LIBRARY = [
  { id: 'TLPT-BNK-01', sector: 'Bankacılık', title: 'FAST / EFT Çekirdek Ödeme Anahtarı Kesintisi', ref: 'DORA m.26 · BSEBY m.19', vector: 'Birincil veri merkezi ağ izolasyonu', target_rto: '1 saat', criteria: 'İkincil merkeze otomatik geçiş ve sıfır veri kaybı (RPO=0)' },
  { id: 'TLPT-BNK-02', sector: 'Bankacılık', title: 'SWIFT / Muhabir Banka Mesajlaşma Ele Geçirme Simülasyonu', ref: 'DORA m.26 · TIBER-EU', vector: 'Yetkili operatör kimlik avı + anormal ödeme talimatı', target_rto: '2 saat', criteria: 'İki kişili onay (four-eyes) engeli ve 4 saat içinde SOME/BDDK ilk bildirimi' },
  { id: 'TLPT-BNK-03', sector: 'Bankacılık', title: 'HSM Kümesi Erişilemezlik ve Anahtar Yedeklilik Testi', ref: 'DORA m.25 · BSEBY m.16', vector: 'Birincil HSM donanım arızası', target_rto: '30 dk', criteria: 'Yedek HSM kümesine kesintisiz devir ve işlem bütünlüğü doğrulaması' },
  { id: 'TLPT-PAY-01', sector: 'Ödeme & E-Para', title: 'POS / Sanal POS Ağ Geçidine Hacimsel DDoS Saldırısı', ref: 'DORA m.25 · TCMB Ödeme Yön.', vector: 'L7 API flood + botnet kaynaklı ödeme denemeleri', target_rto: '15 dk', criteria: 'WAF/Rate-limit otomatik soğurma ve %99.5 meşru işlem sürekliliği' },
  { id: 'TLPT-PAY-02', sector: 'Ödeme & E-Para', title: 'BKM / Kart Şeması Bağlantı Kopması ve Kuyruk Yönetimi', ref: 'DORA m.11 · DORA m.25', vector: 'Dış ağ geçidi zaman aşımı (%100 paket kaybı)', target_rto: '1 saat', criteria: 'Çift kayıt (double-charge) oluşmadan kontrollü kuyruklama ve mutabakat' },
  { id: 'TLPT-PAY-03', sector: 'Ödeme & E-Para', title: 'API Anahtarı Sızıntısı ve Yetkisiz Cüzdan Transferi', ref: 'DORA m.17 · KVKK m.12', vector: 'Üye işyeri API sırrı sızıntısı', target_rto: '30 dk', criteria: 'Anomali tespiti, anında anahtar iptali ve 4 saat / 72 saat bildirim akışı' },
  { id: 'TLPT-INS-01', sector: 'Sigorta & Emeklilik', title: 'Poliçe & Hasar Portalında Fidye Yazılımı (Ransomware) Tatbikatı', ref: 'DORA m.12 · SEDDK BGYS', vector: 'Dosya sunucusu şifreleme girişimi', target_rto: '4 saat', criteria: 'Değiştirilemez (immutable) yedekten temiz kurulum ve izole kurtarma' },
  { id: 'TLPT-INS-02', sector: 'Sigorta & Emeklilik', title: 'Acente & Broker Portalı Kimlik Doldurma (Credential Stuffing)', ref: 'DORA m.9 · KVKK m.12', vector: 'Otomatik parola deneme saldırısı', target_rto: '15 dk', criteria: 'TOTP 2FA ve hız sınırlama ile yetkisiz erişimin %100 engellenmesi' },
  { id: 'TLPT-CLD-01', sector: 'Bulut & Üçüncü Taraf', title: 'Kritik Bulut Sağlayıcı Bölge Kesintisi ve Çıkış Planı Tatbikatı', ref: 'DORA m.28 · DORA m.30', vector: 'Tek bölge (region) tam kesintisi', target_rto: '2 saat', criteria: 'Alternatif bölgeye veya kurum içi yedeğe geçiş süresinin MTD altında kalması' },
  { id: 'TLPT-CLD-02', sector: 'Bulut & Üçüncü Taraf', title: 'Kritik SaaS / Alt Yüklenici Tedarik Zinciri Zafiyeti', ref: 'DORA m.29 · DORA m.30(3)', vector: 'Üçüncü taraf SDK/API güvenlik açığı bildirimi', target_rto: '4 saat', criteria: 'RoI kayıt defterinden etkilenen servislerin <30 dk tespiti ve izolasyonu' },
];

const CROSSWALK_ROWS = [
  { dora: 'Madde 5–6', pillar: 'Yönetişim & Kurul Sorumluluğu', bddk: 'BSEBY m.4–7 (Üst Yönetim ve Bilgi Güvenliği Komitesi)', kvkk: 'KVKK m.12 (Veri Sorumlusu Yükümlülüğü)', todeb: 'TCMB Ödeme Yön. m.11 (İç Kontrol)', status: 'Kapsanıyor' },
  { dora: 'Madde 7–10', pillar: 'BT Risk Yönetimi & Varlık Envanteri', bddk: 'BSEBY m.8–14 (BT Risk Yönetimi ve Envanter)', kvkk: 'KVKK m.12/1 (Teknik ve İdari Tedbirler)', todeb: 'TCMB Ödeme Yön. m.12 (Bilgi Sistemleri)', status: 'Kapsanıyor' },
  { dora: 'Madde 11–13', pillar: 'İş Sürekliliği, Yedekleme & Kurtarma', bddk: 'BSEBY m.19–22 (İş Sürekliliği ve Olağanüstü Durum Merkezi)', kvkk: 'KVKK m.12 (Erişilebilirlik ve Kurtarma)', todeb: 'TCMB Tebliğ m.18 (Yedeklilik & RTO/RPO)', status: 'Kapsanıyor' },
  { dora: 'Madde 17–20', pillar: 'Büyük BT Olayı Sınıflandırma & 4s/72s Bildirim', bddk: 'BSEBY m.17 & SOME Siber Olay Bildirim Usulleri', kvkk: 'KVKK m.12/5 (72 Saat Veri İhlali Bildirimi)', todeb: 'TCMB Olay Bildirim Yükümlülüğü', status: 'Kapsanıyor' },
  { dora: 'Madde 24–27', pillar: 'Dijital Operasyonel Dayanıklılık Testleri & TLPT', bddk: 'BSEBY m.16 (Sızma Testleri ve Zafiyet Yönetimi)', kvkk: 'KVKK Veri Güvenliği Rehberi (Düzenli Denetim)', todeb: 'TCMB Bağımsız Bilgi Sistemleri Denetimi', status: 'Kapsanıyor' },
  { dora: 'Madde 28–29', pillar: 'ICT Üçüncü Taraf Risk & Kayıt Defteri (RoI)', bddk: 'BSEBY m.29–33 (Dış Hizmet Alımı ve Tedarikçi Riski)', kvkk: 'KVKK m.12/2 (Veri İşleyen Denetimi)', todeb: 'TCMB Dış Hizmet Alımı Kuralları', status: 'Kapsanıyor' },
  { dora: 'Madde 30', pillar: 'ICT Sözleşme Zorunlu Hükümleri (Denetim, Fesih, SLA)', bddk: 'BSEBY m.31 (Dış Hizmet Sözleşmesi Asgari Unsurları)', kvkk: 'KVKK Veri İşleme Sözleşmesi / Ek Protokol', todeb: 'TCMB Dış Hizmet Sözleşme Şartları', status: 'Kapsanıyor' },
  { dora: 'Madde 45', pillar: 'Siber Tehdit İstihbaratı Paylaşımı', bddk: 'BSEBY m.18 (Finansal Sektör Siber İstihbarat / USOM)', kvkk: 'KVKK m.5–6 (Hukuka Uygun Paylaşım)', todeb: 'TÖDEB Sektörel Bilgi Paylaşımı', status: 'Kapsanıyor' },
];

const ART30_CLAUSES = [
  { id: '30.2.a', title: 'Hizmet kapsamı ve açık tanım', ref: 'DORA m.30(2)(a)', rx: /(hizmet\s*(kapsam|tan[ıi]m)|scope\s*of\s*service|sunulacak\s*hizmet|service\s*description)/i, rec: 'Sözleşmeye tüm ICT hizmetlerinin kapsamını, modüllerini ve teslimat sınırlarını netleştiren Hizmet Tanımı eki eklenmelidir.' },
  { id: '30.2.b', title: 'Veri yerleşimi ve işleme lokasyonu', ref: 'DORA m.30(2)(b)', rx: /(veri\s*(merkezi|lokasyon|konum|bar[ıi]nd[ıi]rma)|t[üu]rkiye\s*s[ıi]n[ıi]rlar|data\s*location|residency|region)/i, rec: 'Verilerin işleneceği ve saklanacağı ülke/veri merkezi konumları ile konum değişikliğinde ön bildirim zorunluluğu belirtilmelidir.' },
  { id: '30.2.c', title: 'Veri güvenliği, bütünlük ve şifreleme', ref: 'DORA m.30(2)(c)', rx: /(şifreleme|encryption|gizlilik|confidential|b[üu]t[üu]nl[üu]k|integrity|kvkk|iso\s*27001)/i, rec: 'Aktarım ve depolama sırasında şifreleme, erişim kontrolü ve KVKK/BSEBY güvenlik standartlarına uyum taahhüdü eklenmelidir.' },
  { id: '30.2.d', title: 'Fesih/iflas halinde veri iadesi ve erişim', ref: 'DORA m.30(2)(d)', rx: /(veri\s*(iade|aktar[ıi]m|silme|teslim)|data\s*return|portability|iflas|insolvency)/i, rec: 'Tedarikçinin iflası veya sözleşme feshinde kurum verilerinin makinece okunabilir formatta eksiksiz iadesi garanti altına alınmalıdır.' },
  { id: '30.2.e', title: 'Hizmet seviyesi hedefleri (SLA / RTO / RPO)', ref: 'DORA m.30(2)(e)', rx: /(\bsla\b|\brto\b|\brpo\b|hizmet\s*seviye|kesinti\s*s[üu]resi|uptime|availability|99\.)/i, rec: 'Ölçülebilir kesinti süresi, RTO/RPO hedefleri ve SLA ihlallerinde düzeltici eylem/cezai şart mekanizması tanımlanmalıdır.' },
  { id: '30.2.f', title: 'Siber olay desteği ve 4 saatlik bildirim', ref: 'DORA m.30(2)(f)', rx: /(olay\s*bildirim|4\s*saat|24\s*saat|siber\s*olay|incident\s*(notif|report|response)|some|usom)/i, rec: 'Büyük ICT olaylarında tedarikçinin ek ücret talep etmeksizin 4 saat içinde kuruma bildirim ve kök neden desteği sunması zorunlu kılınmalıdır.' },
  { id: '30.2.g', title: 'Düzenleyici kurum (BDDK/ESAs) iş birliği', ref: 'DORA m.30(2)(g)', rx: /(bddk|tcmb|d[üu]zenleyici|yetkili\s*otorite|competent\s*authorit|regulator)/i, rec: 'Tedarikçinin BDDK, TCMB ve ilgili yetkili otoritelerle tam iş birliği yapma yükümlülüğü açıkça yazılmalıdır.' },
  { id: '30.2.h', title: 'Fesih hakları ve asgari bildirim süresi', ref: 'DORA m.30(2)(h)', rx: /(fesih|termination|hakl[ıi]\s*neden|bildirim\s*s[üu]resi|notice\s*period)/i, rec: 'Tekrarlanan SLA ihlali, güvenlik zafiyeti veya düzenleyici talimatında tek taraflı haklı fesih hakkı tanımlanmalıdır.' },
  { id: '30.3.a', title: 'Sınırsız denetim ve yerinde inceleme hakkı', ref: 'DORA m.30(3)(a)', rx: /(denetim\s*hakk|yerinde\s*inceleme|audit\s*right|inspection|ba[ğg][ıi]ms[ıi]z\s*denetim)/i, rec: 'Kurumun, atadığı bağımsız denetçilerin ve BDDK’nın tedarikçi tesislerinde sınırsız denetim ve erişim hakkı sözleşmeye eklenmelidir.' },
  { id: '30.3.c', title: 'Alt yüklenici onayı ve çıkış stratejisi', ref: 'DORA m.30(3)(c)', rx: /(alt\s*y[üu]klenici|subcontract|ç[ıi]k[ıi]ş\s*(plan|strateji)|exit\s*(plan|strateg)|ge[çc]iş\s*d[öo]nemi)/i, rec: 'Kritik hizmetlerin alt yükleniciye devrinde yazılı kurum onayı ve kesintisiz geçiş için zorunlu çıkış planı (exit strategy) eklenmelidir.' },
];

function analyzeArt30Contract(text) {
  const src = String(text ?? '').slice(0, 60000);
  const results = ART30_CLAUSES.map((c) => {
    const m = src.match(c.rx);
    return {
      id: c.id,
      ref: c.ref,
      title: c.title,
      found: Boolean(m),
      match: m ? m[0] : null,
      recommendation: m ? null : c.rec,
    };
  });
  const foundCount = results.filter((r) => r.found).length;
  const score = Math.round((foundCount / results.length) * 100);
  return { score, found: foundCount, total: results.length, clauses: results };
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

const DEFAULT_SETTINGS = {
  institution: { name: '', tier: '', regulator: '', jurisdiction: 'TR', licenses: [] },
  integrations: [
    { id: 'siem', type: 'siem', label: 'SIEM (olay akışı)', vendor: '', endpoint: '', auth_type: 'token', status: 'not_configured', last_test: null },
    { id: 'itsm', type: 'itsm', label: 'ITSM (olay kaydı)', vendor: '', endpoint: '', auth_type: 'token', status: 'not_configured', last_test: null },
    { id: 'grc', type: 'grc', label: 'GRC (uyum)', vendor: '', endpoint: '', auth_type: 'token', status: 'not_configured', last_test: null },
    { id: 'cmdb', type: 'cmdb', label: 'CMDB (varlık)', vendor: '', endpoint: '', auth_type: 'token', status: 'not_configured', last_test: null },
    { id: 'webhook', type: 'webhook', label: 'Uyarı Webhook (Teams / Slack)', vendor: '', endpoint: '', auth_type: 'none', status: 'not_configured', last_test: null },
  ],
  approvals: { two_person: true },
  session_hours: 8,
  updated_at: null,
};

let searchIdxCache = null;
function getSearchIndex() {
  if (!searchIdxCache) searchIdxCache = buildIndex(BUNDLE.catalogs);
  return searchIdxCache;
}

// ── kripto ve yardımcılar ────────────────────────────────
function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' },
    key,
    256,
  );
  return { salt, hash: Buffer.from(bits).toString('hex') };
}

async function verifyPassword(password, salt, hash) {
  try {
    const r = await hashPassword(password, salt);
    return safeEqual(r.hash, hash);
  } catch {
    return false;
  }
}

function auditField(v, max = 300) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').slice(0, max);
}

function csvCell(x) {
  let v = String(x ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return `"${v.replace(/"/g, '""')}"`;
}

function originOf(url) {
  try { return new URL(String(url ?? '')).origin; } catch { return ''; }
}

const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
function validSessionId(id) {
  const v = String(id ?? '');
  return SESSION_ID_RE.test(v) && !v.includes('..');
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const k = part.slice(0, i).trim();
      const raw = part.slice(i + 1).trim();
      try { out[k] = decodeURIComponent(raw); } catch { out[k] = raw; }
    }
  }
  return out;
}

function isHttps(req) {
  return new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
}

function clientIp(req) {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || '0.0.0.0';
}

function publicBaseUrl(req, env) {
  const e = String(env.DORA_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (e && /^https?:\/\/[^\s]+$/.test(e)) return e;
  return new URL(req.url).origin;
}

function withSecurityHeaders(req, headers = {}) {
  const h = new Headers(headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
  if (isHttps(req)) h.set('Strict-Transport-Security', 'max-age=15552000');
  return h;
}

function jsonRes(req, status, obj, extraHeaders = {}, cookies = []) {
  const h = withSecurityHeaders(req, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(obj), { status, headers: h });
}

function redirectRes(req, location, cookies = []) {
  const h = withSecurityHeaders(req, { Location: location });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
}

// Herkese açık sayfa çiftleri [TR adresi, EN adresi]. docs/tools/gen-site-en.mjs
// içindeki PAIRS ile aynı olmalı. Sitemap ve hreflang bundan türetilir.
const PAGE_PAIRS = [
  ['/', '/en/'],
  ['/kvkk', '/en/privacy'],
  ['/dora-olay-bildirimi', '/en/dora-incident-reporting'],
  ['/dora-bilgi-kaydi-ucuncu-taraf', '/en/dora-register-of-information'],
  ['/dora-ve-bddk-uyum', '/en/dora-and-turkish-regulation'],
];
// Kamusal adres → varlık katmanındaki temiz yol ('/x' → '/site/x', '/' → '/site/').
// /denetci tek dillidir ve sitemap'te yoktur (noindex).
const SITE_PAGES = { '/denetci': '/site/denetci' };
// Yinelenen adresler → kalıcı yönlendirme (tek kanonik adres).
const SITE_LEGACY_PATHS = {
  '/site': '/', '/site/': '/', '/site/index.html': '/', '/site/en': '/en/', '/site/en/': '/en/', '/site/en/index.html': '/en/', '/en': '/en/',
  '/denetci/': '/denetci', '/site/denetci': '/denetci', '/site/denetci.html': '/denetci',
};
for (const p of PAGE_PAIRS.flat()) {
  SITE_PAGES[p] = '/site' + p;
  if (p === '/' || p === '/en/') continue;
  SITE_LEGACY_PATHS[p + '/'] = p;
  SITE_LEGACY_PATHS['/site' + p] = p;
  SITE_LEGACY_PATHS['/site' + p + '.html'] = p;
}
// Eski '?lang=en' adresleri → gerçek İngilizce adres.
const LANG_QUERY_PAIRS = Object.fromEntries(PAGE_PAIRS);

function sitemapXml(base) {
  const alt = (tr, en) =>
    `    <xhtml:link rel="alternate" hreflang="tr" href="${base}${tr}"/>\n` +
    `    <xhtml:link rel="alternate" hreflang="en" href="${base}${en}"/>\n` +
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${base}${tr}"/>\n`;
  const entry = (loc, tr, en, freq, prio) =>
    `  <url>\n    <loc>${base}${loc}</loc>\n    <changefreq>${freq}</changefreq>\n    <priority>${prio}</priority>\n${alt(tr, en)}  </url>\n`;
  let out = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n';
  for (const [tr, en] of PAGE_PAIRS) {
    const home = tr === '/';
    const legal = tr === '/kvkk';
    const freq = home ? 'weekly' : 'monthly';
    const prio = home ? '1.0' : legal ? '0.5' : '0.8';
    out += entry(tr, tr, en, freq, prio) + entry(en, tr, en, freq, prio);
  }
  return out + '</urlset>\n';
}

function permRedirect(req, location) {
  return new Response(null, { status: 301, headers: withSecurityHeaders(req, { Location: location, 'Cache-Control': 'public, max-age=3600' }) });
}

function sessionCookie(req, token, maxAge = 8 * 3600) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
}
function deviceCookie(req, token) {
  return `${DEVICE_COOKIE}=${encodeURIComponent(token)}; Path=/api/auth/login; HttpOnly; SameSite=Strict; Max-Age=${30 * 24 * 3600}${isHttps(req) ? '; Secure' : ''}`;
}
function clearCookie(req) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? '; Secure' : ''}`;
}

async function readJsonBody(req) {
  const text = await req.text();
  if (text.length > 5 * 1024 * 1024) throw Object.assign(new Error('gövde çok büyük (5 MB sınırı)'), { status: 413 });
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('geçersiz JSON'), { status: 400 }); }
}

// ── D1 depo yardımcıları ─────────────────────────────────
async function kvGet(db, key, fallback = null) {
  const row = await db.prepare('SELECT value FROM kv_store WHERE key = ?').bind(key).first();
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

async function kvSet(db, key, value) {
  const now = new Date().toISOString();
  await db.prepare('INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at')
    .bind(key, JSON.stringify(value), now).run();
}

function masterKeyBuf(env) {
  const raw = String(env.DORA_MASTER_KEY ?? '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function kvKey(tid, key) {
  return !tid || tid === 'default' ? key : `t:${tid}:${key}`;
}

async function loadSecrets(env, tid = 'default') {
  const doc = await kvGet(env.DB, kvKey(tid, 'secrets'), {});
  if (doc && doc._enc === 'aes-256-gcm') {
    const key = masterKeyBuf(env);
    if (!key) throw new Error('secrets şifreli — DORA_MASTER_KEY gerekli');
    const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(doc.iv, 'base64'));
    dec.setAuthTag(Buffer.from(doc.tag, 'base64'));
    const plain = Buffer.concat([dec.update(Buffer.from(doc.data, 'base64')), dec.final()]).toString('utf8');
    return JSON.parse(plain);
  }
  return doc ?? {};
}

async function saveSecrets(env, tid, sec) {
  const k = kvKey(tid, 'secrets');
  const key = masterKeyBuf(env);
  if (key) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(sec), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    await kvSet(env.DB, k, { _enc: 'aes-256-gcm', iv: iv.toString('base64'), tag: tag.toString('base64'), data: enc.toString('base64') });
    return;
  }
  await kvSet(env.DB, k, sec);
}

async function loadSettings(env, tid = 'default') {
  const k = kvKey(tid, 'settings');
  const s = await kvGet(env.DB, k, null);
  if (!s) {
    const init = structuredClone(DEFAULT_SETTINGS);
    await kvSet(env.DB, k, init);
    return init;
  }
  for (const def of DEFAULT_SETTINGS.integrations) {
    if (!s.integrations.some((i) => i.id === def.id)) s.integrations.push({ ...def });
  }
  return s;
}

async function saveSettings(env, tid, s) {
  s.updated_at = new Date().toISOString();
  await kvSet(env.DB, kvKey(tid, 'settings'), s);
}

async function sessionSecret(env) {
  let s = await kvGet(env.DB, 'session_secret', null);
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    await kvSet(env.DB, 'session_secret', s);
  }
  return s;
}

async function ensureBootstrapToken(env) {
  const count = (await env.DB.prepare('SELECT COUNT(*) as c FROM users').first())?.c ?? 0;
  if (count > 0) return null;
  if (env.DORA_BOOTSTRAP_TOKEN) return String(env.DORA_BOOTSTRAP_TOKEN).trim();
  let tok = await kvGet(env.DB, 'bootstrap_token', null);
  if (!tok) {
    tok = crypto.randomBytes(18).toString('base64url');
    await kvSet(env.DB, 'bootstrap_token', tok);
  }
  return tok;
}

async function addAudit(env, tid, user, action, target = '') {
  const at = new Date().toISOString();
  const tenantId = tid || 'default';
  const u = auditField(user ?? '-', 80);
  const a = auditField(action, 60);
  const t = auditField(target);
  await env.DB.prepare('INSERT INTO audit_log (tenant_id, at, user, action, target) VALUES (?, ?, ?, ?, ?)').bind(tenantId, at, u, a, t).run();
  console.log(JSON.stringify({ type: 'audit', tenant_id: tenantId, at, user: u, action: a, target: t }));
}

async function listAudit(env, tid, limit = 100) {
  const r = await env.DB.prepare('SELECT at, user, action, target FROM audit_log WHERE tenant_id = ? ORDER BY id DESC LIMIT ?').bind(tid || 'default', limit).all();
  return r.results ?? [];
}

async function verifyTurnstile(env, token, ip, expectedAction = 'signup') {
  const secret = String(env.TURNSTILE_SECRET ?? '').trim();
  const hosts = new Set(String(env.TURNSTILE_HOSTNAMES ?? '').split(',').map((h) => h.trim()).filter(Boolean));
  if (!secret || typeof token !== 'string' || token.length === 0 || token.length > 2048 || hosts.size === 0) {
    return false;
  }
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
    });
    if (!r.ok) return false;
    const res = await r.json();
    return Boolean(res.success === true && res.action === expectedAction && hosts.has(res.hostname));
  } catch {
    return false;
  }
}

// ── hız sınırlama (D1) ───────────────────────────────────
async function throttled(env, key) {
  const rec = await env.DB.prepare('SELECT until_at FROM rate_limits WHERE key = ?').bind(key).first();
  return Boolean(rec && rec.until_at > Date.now());
}

async function recordFailure(env, key, { limit = 5, lockMs = 60_000 } = {}) {
  const now = Date.now();
  const row = await env.DB.prepare('SELECT count, strikes, last_at, until_at FROM rate_limits WHERE key = ?').bind(key).first();
  let rec = row && !(row.until_at <= now && now - row.last_at > 3600_000)
    ? { count: row.count, strikes: row.strikes, last_at: now, until_at: row.until_at }
    : { count: 0, strikes: 0, last_at: now, until_at: 0 };
  rec.count += 1;
  if (rec.count >= limit) {
    rec.until_at = now + lockMs * 2 ** Math.min(rec.strikes, 5);
    rec.strikes += 1;
    rec.count = 0;
  }
  await env.DB.prepare('INSERT INTO rate_limits (key, count, strikes, last_at, until_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET count=excluded.count, strikes=excluded.strikes, last_at=excluded.last_at, until_at=excluded.until_at')
    .bind(key, rec.count, rec.strikes, rec.last_at, rec.until_at).run();
}

async function clearFailures(env, key) {
  await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

// ── imzalı oturum belirteçleri ───────────────────────────
function signToken(secret, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function unsignToken(secret, token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expect = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (!safeEqual(parts[1], expect)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    return p && typeof p === 'object' ? p : null;
  } catch { return null; }
}

function publicUser(u) {
  return {
    id: u.id,
    tenant_id: u.tenant_id || 'default',
    username: u.username,
    name: u.name,
    role: u.role,
    created_at: u.created_at,
    last_login: u.last_login ?? null,
    totp_enabled: Boolean(u.totp_enabled),
    sso_linked: Boolean(u.oidc_sub),
  };
}

function makeSessionToken(secret, u, { hours = 8, sid = crypto.randomBytes(16).toString('base64url'), at = Date.now(), via } = {}) {
  const ttl = Math.max(1, Math.min(168, Number(hours) || 8)) * 3600 * 1000;
  const exp = Math.min(Date.now() + ttl, at + SESSION_ABSOLUTE_MAX_MS);
  return signToken(secret, { uid: u.id, role: u.role, pv: u.hash.slice(0, 8), sid, at, exp, ...(via === 'sso' ? { via: 'sso' } : {}) });
}

async function verifySession(env, token) {
  const secret = await sessionSecret(env);
  const p = unsignToken(secret, token);
  if (!p || p.stage || typeof p.sid !== 'string' || !Number.isFinite(p.at) || !Number.isFinite(p.exp)) return null;
  const now = Date.now();
  if (p.exp < now || p.at + SESSION_ABSOLUTE_MAX_MS < now) return null;
  const rev = await env.DB.prepare('SELECT sid FROM revoked_sessions WHERE sid = ? AND exp > ?').bind(p.sid, now).first();
  if (rev) return null;
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(p.uid).first();
  if (!u || p.pv !== u.hash.slice(0, 8)) return null;
  return { ...p, tenant_id: u.tenant_id || 'default', user: publicUser(u), _row: u };
}

// ── oturum ve artefakt yardımcıları ──────────────────────
function publicSession(s) {
  if (!s?.license || typeof s.license !== 'object' || !('token' in s.license)) return s;
  const { token: _omit, ...license } = s.license;
  return { ...s, license: { ...license, token_set: true } };
}

async function listSessions(env, tid) {
  const tenantId = tid || 'default';
  const rows = (await env.DB.prepare('SELECT session_id, data FROM sessions WHERE tenant_id = ? ORDER BY created_at DESC').bind(tenantId).all()).results ?? [];
  const counts = (await env.DB.prepare('SELECT session_id, COUNT(*) as c FROM artifacts WHERE tenant_id = ? GROUP BY session_id').bind(tenantId).all()).results ?? [];
  const cmap = new Map(counts.map((r) => [r.session_id, r.c]));
  return rows.map((r) => ({ ...publicSession(JSON.parse(r.data)), artifacts: cmap.get(r.session_id) ?? 0 }));
}

async function getSession(env, tid, id) {
  if (!validSessionId(id)) return null;
  const row = await env.DB.prepare('SELECT data FROM sessions WHERE session_id = ? AND tenant_id = ?').bind(id, tid || 'default').first();
  return row ? JSON.parse(row.data) : null;
}

async function saveSession(env, tid, s) {
  const now = new Date().toISOString();
  const tenantId = tid || 'default';
  await env.DB.prepare('INSERT INTO sessions (session_id, tenant_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at')
    .bind(s.session_id, tenantId, JSON.stringify(s), s.created_at ?? now, now).run();
}

async function getArtifact(env, tid, sessionId, name, fallback = null) {
  const row = await env.DB.prepare('SELECT data FROM artifacts WHERE session_id = ? AND tenant_id = ? AND name = ?').bind(sessionId, tid || 'default', name).first();
  if (!row) return fallback;
  try { return JSON.parse(row.data); } catch { return row.data; }
}

async function setArtifact(env, tid, sessionId, name, value) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  const now = new Date().toISOString();
  const tenantId = tid || 'default';
  await env.DB.prepare('INSERT INTO artifacts (session_id, tenant_id, name, data, size, modified) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, name) DO UPDATE SET data=excluded.data, size=excluded.size, modified=excluded.modified')
    .bind(sessionId, tenantId, name, raw, Buffer.byteLength(raw), now).run();
}

async function listArtifacts(env, tid, sessionId) {
  const r = await env.DB.prepare('SELECT name, size, modified FROM artifacts WHERE session_id = ? AND tenant_id = ? ORDER BY name ASC').bind(sessionId, tid || 'default').all();
  return r.results ?? [];
}

// ── ZIP (store) + Ed25519 kanıt paketi ───────────────────
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function zipStore(entries, now = new Date()) {
  const time = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() / 2) & 0x1f);
  const date = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const size = e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, e.data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10); ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(size, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + size;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

async function evidenceKeyPair(env, tid = 'default') {
  const k = kvKey(tid, 'evidence_keypair');
  let kp = await kvGet(env.DB, k, null);
  if (!kp) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    kp = {
      priv: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      pub: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    };
    await kvSet(env.DB, k, kp);
  }
  return kp;
}

function verifyLicenseToken(token, pubPem) {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return { valid: false, reason: 'bicim' };
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { return { valid: false, reason: 'bicim' }; }
  if (!pubPem) return { valid: false, reason: 'anahtar_yok' };
  try {
    const ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey(pubPem), Buffer.from(parts[2], 'base64url'));
    if (!ok) return { valid: false, reason: 'imza' };
  } catch { return { valid: false, reason: 'imza' }; }
  const exp = new Date(claims.expires_at);
  if (!claims.expires_at || Number.isNaN(exp.getTime())) return { valid: false, reason: 'gecersiz_tarih' };
  if (exp.getTime() < Date.now()) return { valid: false, reason: 'suresi_dolmus' };
  return { valid: true, claims };
}

// ── kapı değerlendirme (C1-C6) ───────────────────────────
async function evaluateGate(env, tid, phase, session) {
  const sid = session.session_id;
  const results = [];
  const push = (id, pass, detail) => results.push({ id, pass: Boolean(pass), detail });
  if (phase === 'C1') {
    const licOk = session.license?.mode === 'commercial' || (session.license?.mode === 'trial' && new Date(session.license.expires_at).getTime() > Date.now());
    push('C1-0', licOk, licOk ? 'lisans geçerli' : 'deneme süresi dolmuş');
    const bsc = await getArtifact(env, tid, sid, 'business-service-catalogue.json', null);
    push('C1-1', Boolean(session.tier), session.tier ? `tier=${session.tier}` : 'tier eksik');
    push('C1-2', Boolean(session.regulator), session.regulator ? `regülatör=${session.regulator}` : 'regülatör eksik');
    push('C1-3', Array.isArray(bsc?.services) && bsc.services.length > 0, `${bsc?.services?.length ?? 0} hizmet`);
  } else if (phase === 'C2') {
    const tol = await getArtifact(env, tid, sid, 'impact-tolerances.json', null);
    push('C2-1', Array.isArray(tol?.tolerances) && tol.tolerances.length > 0, `${tol?.tolerances?.length ?? 0} tolerans`);
  } else if (phase === 'C3') {
    const inv = await getArtifact(env, tid, sid, 'ict-inventory.json', null);
    const ag = await getArtifact(env, tid, sid, 'agent-activation.json', null);
    const mp = await getArtifact(env, tid, sid, 'orl-mapping.json', null);
    push('C3-1', Array.isArray(inv?.assets) && inv.assets.length > 0, `${inv?.assets?.length ?? 0} varlık`);
    const indOk = Array.isArray(ag?.independence_checks) && ag.independence_checks.every((c) => c.result === 'PASS');
    push('C3-2', Array.isArray(ag?.activated) && ag.activated.length > 0 && indOk, indOk ? 'bağımsızlık kontrolleri PASS' : 'bağımsızlık kontrolü başarısız');
    push('C3-3', Array.isArray(mp?.unowned_codes) && mp.unowned_codes.length === 0, `sahipsiz kod: ${mp?.unowned_codes?.length ?? '?'}`);
  } else if (phase === 'C4') {
    const sc = await getArtifact(env, tid, sid, 'scenario-results.json', null);
    push('C4-1', (sc?.classification_accuracy ?? 0) >= 85, `doğruluk %${sc?.classification_accuracy ?? 0}`);
    push('C4-2', sc?.sla_violations === 0, `SLA ihlali: ${sc?.sla_violations ?? '?'}`);
    push('C4-3', sc?.audit_chain_verified === true, sc?.audit_chain_verified ? 'zincir doğrulandı' : 'zincir doğrulanmadı');
  } else if (phase === 'C5') {
    const gap = await getArtifact(env, tid, sid, 'gap-analysis.json', null);
    push('C5-1', Boolean(gap), gap ? 'öz değerlendirme var' : 'gap-analysis.json yok');
    push('C5-2', (gap?.high_severity ?? 1) === 0 || (gap?.risk_acceptance?.length ?? 0) >= (gap?.high_severity ?? 0), `yüksek=${gap?.high_severity ?? '?'}, kabul=${gap?.risk_acceptance?.length ?? 0}`);
    push('C5-3', Boolean(gap?.independent_review_signed_by), gap?.independent_review_signed_by ? `imza: ${gap.independent_review_signed_by}` : 'bağımsız onay imzası yok');
  } else if (phase === 'C6') {
    const live = await getArtifact(env, tid, sid, 'go-live.json', null);
    push('C6-0', session.license?.mode === 'commercial', session.license?.mode === 'commercial' ? 'ticari lisans etkin' : 'deneme modu — C6 için ticari lisans gerekli');
    push('C6-1', Boolean(live?.decided_at), live ? 'canlıya geçiş kaydı var' : 'go-live.json yok');
  } else {
    push('ERR', false, 'bilinmeyen faz: ' + phase);
  }
  return { passed: results.every((r) => r.pass), results };
}

// ── SSRF korumalı HTTPS fetch ────────────────────────────
function isBlockedHost(hostname) {
  const h = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost')) return true;
  if (/^(127\.|0\.|169\.254\.|100\.100\.100\.200$|168\.63\.129\.16$)/.test(h)) return true;
  if (h === '::1' || h === '::' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd00:ec2:')) return true;
  if (['metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data'].includes(h)) return true;
  return false;
}

function assertHttpsUrl(raw, label = 'endpoint') {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error(`${label} geçerli bir URL değil`); }
  if (u.protocol !== 'https:') throw new Error(`${label} https olmalı`);
  if (u.username || u.password) throw new Error('URL içinde kimlik bilgisi desteklenmez');
  if (isBlockedHost(u.hostname)) throw new Error('yerel/bağlantı-yerel adrese istek yasak');
  return u;
}

// ── API yönlendirici ─────────────────────────────────────
async function handleApi(req, env, urlPath, method) {
  const normPath = urlPath.replace(/\/report\.pdf$/, '/report');
  if (method !== 'GET' && method !== 'HEAD' && !req.headers.get('x-dora-csrf')) {
    return jsonRes(req, 403, { ok: false, error: 'CSRF başlığı yok (X-Dora-CSRF)' });
  }

  if (normPath === '/api/health') return jsonRes(req, 200, { ok: true, version: BUNDLE.version, runtime: 'cloudflare-workers' });

  // Herkese açık örnek Yönetim Kurulu PDF raporu önizlemesi (satış / demo, TR & EN)
  if ((normPath === '/api/public/sample-report.pdf' || normPath === '/api/public/sample-report') && method === 'GET') {
    const lang = new URL(req.url).searchParams.get('lang') === 'en' ? 'en' : 'tr';
    const isEn = lang === 'en';
    const now = new Date();
    const detected = new Date(now.getTime() - 2.5 * 3600 * 1000).toISOString();
    const rep = markSent(createReporting(detected), 'initial', {
      at: new Date(now.getTime() - 1.5 * 3600 * 1000).toISOString(),
      reference: 'BDDK-2026-0418',
    });
    const sampleSession = {
      session_id: isEn ? 'ob-sample-2026' : 'ob-ornek-2026',
      mode: 'app',
      tier: 'tier2',
      regulator: 'BDDK',
      current_phase: 'C6',
      created_at: new Date(now.getTime() - 14 * 86400 * 1000).toISOString(),
      license: { mode: 'trial' },
      phases: {
        C1: { status: 'completed', gate: 'pass' },
        C2: { status: 'completed', gate: 'pass' },
        C3: { status: 'completed', gate: 'pass' },
        C4: { status: 'completed', gate: 'pass' },
        C5: { status: 'completed', gate: 'pass' },
        C6: { status: 'blocked', gate: 'fail' },
      },
    };
    const samplePdf = buildManagementReport({
      session: sampleSession,
      institution: { name: isEn ? 'Sample Participation & Payment Corp. (Demo)' : 'Ornek Katilim & Odeme A.S. (Demo)', tier: 'tier2', regulator: 'BDDK', jurisdiction: 'TR' },
      incidents: [
        {
          incident_id: 'INC-2026-001',
          title: isEn ? 'FAST Payment Gateway High Latency' : 'FAST Odeme Ag Gecidi Yuksek Gecikme',
          severity: 'high',
          status: 'open',
          classification: 'major',
          detected_at: detected,
          reporting: rep,
        },
      ],
      approvals: [
        { id: 'APR-001', action: isEn ? 'C4 scenario test sign-off' : 'C4 senaryo testi onayi', status: 'approved', requested_by: 'ciso@example.com', decided_by: 'compliance@example.com' },
        { id: 'APR-002', action: isEn ? 'C6 go-live four-eyes approval' : 'C6 canliya gecis onayi', status: 'pending', requested_by: 'ciso@example.com' },
      ],
      coverage: { total: 28, covered: 24, partial: 4, missing: 0, ratio: 0.86 },
      artifacts: [
        { name: 'institution-profile.json', size: 2480 },
        { name: 'business-service-catalogue.json', size: 4120 },
        { name: 'impact-tolerances.json', size: 2840 },
        { name: 'resource-mapping.json', size: 3640 },
        { name: 'scenarios.json', size: 4920 },
        { name: 'self-assessment.json', size: 3480 },
        { name: 'coverage-matrix.json', size: 2960 },
        { name: 'incidents.json', size: 3290 },
      ],
      generatedAt: now,
      version: BUNDLE.version,
      lang,
    });
    const fname = isEn ? 'KontratBank-DORA-Sample-Board-Report.pdf' : 'KontratBank-DORA-Ornek-Yonetim-Raporu.pdf';
    return new Response(samplePdf, {
      status: 200,
      headers: withSecurityHeaders(req, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${fname}"`,
        'Cache-Control': 'public, max-age=3600',
      }),
    });
  }

  // Herkese açık Zaman Sınırlı Dış Denetçi Odası (token hash doğrulamalı, salt-okunur)
  if ((normPath === '/api/public/auditor-room' || normPath === '/api/public/auditor-room/report') && method === 'GET') {
    const rawTok = String(new URL(req.url).searchParams.get('token') ?? '').trim();
    if (!rawTok || rawTok.length < 16 || rawTok.length > 128) {
      return jsonRes(req, 401, { ok: false, error: 'geçersiz denetçi bağlantısı' });
    }
    const thash = sha256Hex(rawTok);
    const link = await kvGet(env.DB, `auditor_link:${thash}`, null);
    if (!link || link.revoked || Number(link.exp) < Date.now()) {
      return jsonRes(req, 401, { ok: false, error: 'denetçi bağlantısı geçersiz, iptal edilmiş veya süresi dolmuş' });
    }
    const atid = link.tenant_id;
    const asid = link.session_id;
    const session = await getSession(env, atid, asid);
    if (!session) return jsonRes(req, 404, { ok: false, error: 'denetim oturumu bulunamadı' });
    const settings = await loadSettings(env, atid);
    const incidents = (await getArtifact(env, atid, asid, 'incidents.json', { incidents: [] }))?.incidents ?? [];
    const approvals = (await getArtifact(env, atid, asid, 'approvals.json', { approvals: [] }))?.approvals ?? [];
    const coverage = await getArtifact(env, atid, asid, 'coverage-matrix.json', null);
    const artifacts = await listArtifacts(env, atid, asid);
    const roi = await kvGet(env.DB, kvKey(atid, 'roi_vendors'), []);
    if (normPath === '/api/public/auditor-room/report') {
      const lang = new URL(req.url).searchParams.get('lang') === 'en' ? 'en' : 'tr';
      const pdf = buildManagementReport({ session, institution: settings.institution ?? {}, incidents, approvals, coverage, artifacts, generatedAt: new Date(), version: BUNDLE.version, lang });
      return new Response(pdf, {
        status: 200,
        headers: withSecurityHeaders(req, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="dora-audit-${asid}-${lang}.pdf"`, 'Cache-Control': 'no-store' }),
      });
    }
    const kp = await evidenceKeyPair(env, atid);
    const fingerprint = 'sha256:' + sha256Hex(Buffer.from(kp.pub, 'utf8')).slice(0, 16);
    return jsonRes(req, 200, {
      ok: true,
      label: link.label,
      expires_at: new Date(link.exp).toISOString(),
      institution: settings.institution ?? {},
      session: publicSession(session),
      coverage,
      roi_count: Array.isArray(roi) ? roi.length : 0,
      incidents_count: incidents.length,
      approvals_count: approvals.length,
      evidence_key_fingerprint: fingerprint,
      artifacts,
    });
  }

  if (normPath === '/api/auth/status' && method === 'GET') {
    const count = (await env.DB.prepare('SELECT COUNT(*) as c FROM users').first())?.c ?? 0;
    if (count === 0) await ensureBootstrapToken(env);
    return jsonRes(req, 200, {
      needsBootstrap: count === 0,
      selfSignup: true,
      turnstileSiteKey: String(env.TURNSTILE_SITE_KEY ?? ''),
      version: BUNDLE.version,
    });
  }

  // Herkese açık self-signup (izole kiracı / multi-tenant + Cloudflare Turnstile)
  if (normPath === '/api/auth/register' && method === 'POST') {
    const ip = clientIp(req);
    const key = 'reg:' + ip;
    if (await throttled(env, key)) {
      return jsonRes(req, 429, { ok: false, error: 'çok fazla kayıt denemesi — bir süre sonra tekrar deneyin' });
    }
    const body = await readJsonBody(req);
    const tsToken = body['cf-turnstile-response'] ?? body.turnstile_token ?? '';
    const tsOk = await verifyTurnstile(env, tsToken, ip, 'signup');
    if (!tsOk) {
      await recordFailure(env, key, { limit: 5, lockMs: 10 * 60_000 });
      return jsonRes(req, 403, { ok: false, error: 'bot doğrulaması (Turnstile) başarısız — sayfayı yenileyip tekrar deneyin' });
    }
    const email = String(body.username ?? '').trim().toLowerCase().slice(0, 60);
    const company = String(body.company ?? '').trim().slice(0, 120);
    const name = String(body.name ?? '').trim().slice(0, 80) || email.split('@')[0];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonRes(req, 400, { ok: false, error: 'geçerli bir kurumsal e-posta adresi girin' });
    }
    if (!company || company.length < 2) {
      return jsonRes(req, 400, { ok: false, error: 'kurum adı en az 2 karakter olmalı' });
    }
    if (String(body.password ?? '').length < MIN_PASSWORD) {
      return jsonRes(req, 400, { ok: false, error: `parola en az ${MIN_PASSWORD} karakter olmalı` });
    }
    const exists = await env.DB.prepare('SELECT id FROM users WHERE lower(username) = ?').bind(email).first();
    if (exists) {
      await recordFailure(env, key, { limit: 10, lockMs: 10 * 60_000 });
      return jsonRes(req, 409, { ok: false, error: 'bu e-posta adresiyle zaten bir hesap var' });
    }
    const tid = 'tnt-' + crypto.randomBytes(6).toString('hex');
    const now = new Date().toISOString();
    const trialEnds = new Date(Date.now() + 30 * 86400000).toISOString();
    try {
      await env.DB.prepare('INSERT INTO tenants (id, name, plan, trial_ends_at, max_users, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(tid, company, 'trial', trialEnds, 10, now).run();
    } catch {
      await env.DB.prepare('INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)').bind(tid, company, now).run();
    }
    const { salt, hash } = await hashPassword(body.password);
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      tenant_id: tid,
      username: email,
      name,
      role: 'admin',
      salt,
      hash,
      totp_enabled: 0,
      created_at: now,
      last_login: now,
    };
    await env.DB.prepare('INSERT INTO users (id, tenant_id, username, name, role, salt, hash, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(u.id, u.tenant_id, u.username, u.name, u.role, u.salt, u.hash, u.created_at, u.last_login).run();

    // Yeni kiracı için izole kurum profili + başlangıç deneme oturumu
    const sid = `ob-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex')}`;
    const starterSession = {
      session_id: sid, mode: 'app', tier: 'tier2', regulator: 'BDDK',
      created_at: now, current_phase: 'C1', phases: {},
      license: { mode: 'trial', expires_at: new Date(Date.now() + 30 * 86400000).toISOString() },
    };
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.institution.name = company;
    settings.institution.tier = 'tier2';
    settings.institution.regulator = 'BDDK';
    settings.active_session = sid;
    await saveSettings(env, tid, settings);
    await saveSession(env, tid, starterSession);
    await setArtifact(env, tid, sid, 'institution-profile.json', { institution: company, tier: 'tier2', determined_at: now });
    await setArtifact(env, tid, sid, 'jurisdiction.json', { jurisdiction: 'TR', regulator: 'BDDK' });
    await addAudit(env, tid, u.username, 'register', company);
    const tok = makeSessionToken(await sessionSecret(env), u, { hours: 8 });
    return jsonRes(req, 201, { ok: true, user: publicUser(u), tenant_id: tid }, {}, [sessionCookie(req, tok, 8 * 3600)]);
  }

  if (normPath === '/api/auth/bootstrap' && method === 'POST') {
    const body = await readJsonBody(req);
    const key = 'setup:' + clientIp(req);
    if (await throttled(env, key)) return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme — bir süre sonra tekrar deneyin' });
    const count = (await env.DB.prepare('SELECT COUNT(*) as c FROM users').first())?.c ?? 0;
    if (count > 0) return jsonRes(req, 400, { ok: false, error: 'kurulum zaten yapılmış' });
    const expected = await ensureBootstrapToken(env);
    if (!expected || !safeEqual(String(body.setup_token ?? '').trim(), expected)) {
      await recordFailure(env, key);
      return jsonRes(req, 400, { ok: false, error: 'kurulum anahtarı hatalı' });
    }
    if (!String(body.username ?? '').trim() || String(body.password ?? '').length < MIN_PASSWORD) {
      return jsonRes(req, 400, { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` });
    }
    const { salt, hash } = await hashPassword(body.password);
    const now = new Date().toISOString();
    const u = {
      id: 'usr-' + crypto.randomBytes(8).toString('hex'),
      username: String(body.username).trim().slice(0, 40),
      name: String(body.name ?? body.username).trim().slice(0, 80),
      role: 'admin',
      salt,
      hash,
      totp_enabled: 0,
      created_at: now,
      last_login: now,
    };
    await env.DB.prepare('INSERT INTO users (id, username, name, role, salt, hash, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(u.id, u.username, u.name, u.role, u.salt, u.hash, u.created_at, u.last_login).run();
    await env.DB.prepare("DELETE FROM kv_store WHERE key = 'bootstrap_token'").run();
    await clearFailures(env, key);
    await addAudit(env, 'default', u.username, 'bootstrap', 'ilk yönetici');
    const tok = makeSessionToken(await sessionSecret(env), u, { hours: 8 });
    return jsonRes(req, 201, { ok: true, user: publicUser(u) }, {}, [sessionCookie(req, tok, 8 * 3600)]);
  }

  if (normPath === '/api/auth/login' && method === 'POST') {
    const body = await readJsonBody(req);
    const uname = String(body.username ?? '').trim().toLowerCase().slice(0, 80);
    const ip = clientIp(req);
    const ipKey = 'pw:' + ip + '|' + uname;
    const userKey = 'pwu:' + uname;
    const sprayKey = 'pwip:' + ip;
    const sec = await sessionSecret(env);
    const devTok = parseCookies(req)[DEVICE_COOKIE];
    let isKnown = false;
    if (devTok) {
      const dp = unsignToken(sec, devTok);
      if (dp && dp.stage === 'device' && dp.exp >= Date.now()) {
        const du = await env.DB.prepare('SELECT id, username, hash FROM users WHERE id = ?').bind(dp.uid).first();
        if (du && dp.pv === du.hash.slice(0, 8) && du.username.toLowerCase() === uname) isKnown = true;
      }
    }
    if ((await throttled(env, ipKey)) || (await throttled(env, sprayKey)) || ((await throttled(env, userKey)) && !isKnown)) {
      return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme — bir süre sonra tekrar deneyin' });
    }
    const u = await env.DB.prepare('SELECT * FROM users WHERE lower(username) = ?').bind(uname).first();
    const ok = u ? await verifyPassword(body.password, u.salt, u.hash) : await verifyPassword(body.password, '0000000000000000', '00'.repeat(32)) && false;
    if (!ok) {
      await recordFailure(env, ipKey);
      await recordFailure(env, userKey, { limit: 20, lockMs: 5 * 60_000 });
      await recordFailure(env, sprayKey, { limit: 30, lockMs: 5 * 60_000 });
      await addAudit(env, u?.tenant_id || 'default', uname || '-', 'login_failed', ip);
      return jsonRes(req, 401, { ok: false, error: 'kullanıcı adı veya parola hatalı' });
    }
    await clearFailures(env, ipKey);
    const utid = u.tenant_id || 'default';
    const hours = Number((await loadSettings(env, utid)).session_hours) || 8;
    const dev = signToken(sec, { uid: u.id, stage: 'device', pv: u.hash.slice(0, 8), exp: Date.now() + DEVICE_TTL_MS });
    if (u.totp_enabled) {
      const challenge = signToken(sec, { uid: u.id, stage: 'otp', jti: crypto.randomBytes(12).toString('base64url'), exp: Date.now() + OTP_CHALLENGE_MS });
      return jsonRes(req, 200, { ok: true, otp_required: true, challenge }, {}, [deviceCookie(req, dev)]);
    }
    await env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(new Date().toISOString(), u.id).run();
    await addAudit(env, utid, u.username, 'login');
    const tok = makeSessionToken(sec, u, { hours });
    return jsonRes(req, 200, { ok: true, user: publicUser(u) }, {}, [sessionCookie(req, tok, hours * 3600), deviceCookie(req, dev)]);
  }

  if (normPath === '/api/auth/logout' && method === 'POST') {
    const me = await verifySession(env, parseCookies(req)[COOKIE]);
    if (me) {
      const exp = Number.isFinite(me.at) ? me.at + SESSION_ABSOLUTE_MAX_MS : Date.now() + SESSION_ABSOLUTE_MAX_MS;
      await env.DB.prepare('INSERT OR REPLACE INTO revoked_sessions (sid, exp) VALUES (?, ?)').bind(me.sid, exp).run();
      await addAudit(env, me.tenant_id, me.user.username, 'logout');
    }
    return jsonRes(req, 200, { ok: true }, {}, [clearCookie(req)]);
  }

  if (normPath === '/api/auth/oidc/status' && method === 'GET') {
    const cfg = (await loadSettings(env, 'default')).oidc ?? {};
    return jsonRes(req, 200, { enabled: Boolean(cfg.enabled && cfg.issuer && cfg.client_id), issuer: cfg.issuer ?? null });
  }

  if (normPath === '/api/auth/reset' && method === 'POST') {
    const body = await readJsonBody(req);
    const key = 'reset:' + clientIp(req);
    if (await throttled(env, key)) return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme' });
    if (String(body.password ?? '').length < MIN_PASSWORD) {
      return jsonRes(req, 400, { ok: false, error: `parola en az ${MIN_PASSWORD} karakter` });
    }
    const h = sha256Hex(String(body.token ?? ''));
    const rec = await env.DB.prepare('SELECT * FROM resets WHERE hash = ? AND used = 0 AND exp > ?').bind(h, Date.now()).first();
    if (!rec) {
      await recordFailure(env, key, { limit: 10 });
      await addAudit(env, 'default', '-', 'reset_failed');
      return jsonRes(req, 400, { ok: false, error: 'bağlantı geçersiz veya süresi dolmuş' });
    }
    const { salt, hash } = await hashPassword(body.password);
    await env.DB.prepare('UPDATE resets SET used = 1, used_at = ? WHERE hash = ?').bind(new Date().toISOString(), h).run();
    await env.DB.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').bind(salt, hash, rec.uid).run();
    const u = await env.DB.prepare('SELECT username, tenant_id FROM users WHERE id = ?').bind(rec.uid).first();
    await addAudit(env, u?.tenant_id || 'default', u?.username ?? '-', 'reset_completed', 'tek kullanımlık bağlantı');
    return jsonRes(req, 200, { ok: true, username: u?.username ?? '' });
  }

  if (normPath === '/api/auth/2fa/verify' && method === 'POST') {
    const body = await readJsonBody(req);
    const sec = await sessionSecret(env);
    const p = unsignToken(sec, String(body.challenge ?? ''));
    if (!p || p.stage !== 'otp' || !p.jti || p.exp < Date.now()) {
      return jsonRes(req, 401, { ok: false, error: 'süre doldu, tekrar giriş yapın' });
    }
    const used = await env.DB.prepare('SELECT jti FROM used_challenges WHERE jti = ?').bind(p.jti).first();
    if (used) return jsonRes(req, 401, { ok: false, error: 'süre doldu, tekrar giriş yapın' });
    const key = 'otp:' + p.uid;
    if (await throttled(env, key)) return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme' });
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(p.uid).first();
    if (!u || !u.totp_enabled) return jsonRes(req, 401, { ok: false, error: 'kullanıcı yok' });
    const utid = u.tenant_id || 'default';
    const clean = String(body.code ?? '').trim().toUpperCase();
    const hashes = JSON.parse(u.recovery_hashes || '[]');
    const rIdx = hashes.indexOf(hashCode(clean));
    const step = rIdx >= 0 ? -1 : matchTotpStep(u.totp_secret, clean);
    const totpOk = step >= 0 && step > (Number(u.totp_last_step) || 0);
    if (!totpOk && rIdx < 0) {
      await recordFailure(env, key);
      await addAudit(env, utid, u.username, 'otp_failed');
      return jsonRes(req, 401, { ok: false, error: 'kod hatalı' });
    }
    await env.DB.prepare('INSERT OR REPLACE INTO used_challenges (jti, exp) VALUES (?, ?)').bind(p.jti, p.exp).run();
    if (rIdx >= 0) {
      hashes.splice(rIdx, 1);
      await env.DB.prepare('UPDATE users SET recovery_hashes = ?, last_login = ? WHERE id = ?').bind(JSON.stringify(hashes), new Date().toISOString(), u.id).run();
      await addAudit(env, utid, u.username, 'recovery_code_used');
    } else {
      await env.DB.prepare('UPDATE users SET totp_last_step = ?, last_login = ? WHERE id = ?').bind(step, new Date().toISOString(), u.id).run();
    }
    await clearFailures(env, key);
    await addAudit(env, utid, u.username, 'login');
    const hours = Number((await loadSettings(env, utid)).session_hours) || 8;
    const tok = makeSessionToken(sec, u, { hours, via: p.via });
    return jsonRes(req, 200, { ok: true, user: publicUser(u) }, {}, [sessionCookie(req, tok, hours * 3600)]);
  }

  // ── oturum zorunlu uçlar (kiracı izolasyonlu) ──────────
  const me = await verifySession(env, parseCookies(req)[COOKIE]);
  if (!me) return jsonRes(req, 401, { ok: false, error: 'giriş gerekli' });
  const tid = me.tenant_id;
  const sec = await sessionSecret(env);
  const hours = Number((await loadSettings(env, tid)).session_hours) || 8;

  if (normPath === '/api/auth/me' && method === 'GET') {
    let tenant = null;
    try {
      const trow = await env.DB.prepare('SELECT id, name, plan, trial_ends_at, max_users, created_at FROM tenants WHERE id = ?').bind(tid).first();
      if (trow) {
        const endMs = trow.trial_ends_at ? Date.parse(trow.trial_ends_at) : (Date.parse(trow.created_at) + 30 * 86400000);
        const daysLeft = Number.isFinite(endMs) ? Math.max(0, Math.ceil((endMs - Date.now()) / 86400000)) : 30;
        tenant = { id: trow.id, name: trow.name, plan: trow.plan || 'trial', trial_ends_at: trow.trial_ends_at || null, max_users: trow.max_users || 10, days_left: daysLeft };
      }
    } catch {
      /* eski şema uyumu */
    }
    return jsonRes(req, 200, { user: me.user, tenant, exp: me.exp, session_hours: hours });
  }

  // Tek tıkla örnek kurum demo verisi yükle (yalnızca kendi izole kiracısına)
  if (normPath === '/api/demo/seed' && method === 'POST') {
    if (me.user.role !== 'admin') return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const nowIso = new Date().toISOString();
    const sid = `ob-demo-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex')}`;
    const s = await loadSettings(env, tid);
    const instName = s.institution?.name || 'Örnek Katılım & Ödeme A.Ş.';
    s.institution = {
      name: instName,
      tier: s.institution?.tier || 'tier2',
      regulator: s.institution?.regulator || 'BDDK',
      jurisdiction: s.institution?.jurisdiction || 'TR',
      licenses: s.institution?.licenses?.length ? s.institution.licenses : ['ödeme', 'e-para', 'dijital bankacılık'],
    };
    s.active_session = sid;
    const demoSession = {
      session_id: sid,
      mode: 'app',
      tier: s.institution.tier,
      regulator: s.institution.regulator,
      created_at: nowIso,
      current_phase: 'C6',
      phases: {
        C1: { status: 'completed', gate: 'pass', at: nowIso },
        C2: { status: 'completed', gate: 'pass', at: nowIso },
        C3: { status: 'completed', gate: 'pass', at: nowIso },
        C4: { status: 'completed', gate: 'pass', at: nowIso },
        C5: { status: 'completed', gate: 'pass', at: nowIso },
        C6: { status: 'blocked', gate: 'fail', at: nowIso },
      },
      license: { mode: 'trial', expires_at: new Date(Date.now() + 30 * 86400000).toISOString() },
    };
    await saveSettings(env, tid, s);
    await saveSession(env, tid, demoSession);
    await setArtifact(env, tid, sid, 'institution-profile.json', { institution: instName, tier: s.institution.tier, determined_at: nowIso });
    await setArtifact(env, tid, sid, 'jurisdiction.json', { jurisdiction: s.institution.jurisdiction, regulator: s.institution.regulator });
    await setArtifact(env, tid, sid, 'business-service-catalogue.json', {
      services: [
        { id: 'SVC-001', name: 'FAST & EFT Ödeme Altyapısı', owner: 'Ödeme Sistemleri Direktörlüğü', critical: true, assets: ['AST-001', 'AST-002'] },
        { id: 'SVC-002', name: 'Kartlı Ödeme & POS Switch', owner: 'Kart Operasyonları', critical: true, assets: ['AST-002', 'AST-003'] },
        { id: 'SVC-003', name: 'Mobil & İnternet Bankacılığı', owner: 'Dijital Kanallar', critical: true, assets: ['AST-004'] },
        { id: 'SVC-004', name: 'Çekirdek Bankacılık (Ledger)', owner: 'Temel Bankacılık BT', critical: true, assets: ['AST-001', 'AST-005'] },
      ],
    });
    await setArtifact(env, tid, sid, 'impact-tolerances.json', {
      tolerances: [
        { service: 'SVC-001', mtd_hours: 2, rto_hours: 1, rpo_hours: 0 },
        { service: 'SVC-002', mtd_hours: 2, rto_hours: 1, rpo_hours: 0 },
        { service: 'SVC-003', mtd_hours: 4, rto_hours: 2, rpo_hours: 0.25 },
        { service: 'SVC-004', mtd_hours: 2, rto_hours: 1, rpo_hours: 0 },
      ],
    });
    await setArtifact(env, tid, sid, 'inventory.json', {
      items: [
        { id: 'AST-001', name: 'Core Ledger Kümesi', criticality: 'kritik', vendor: 'İç Ekip / PostgreSQL HA' },
        { id: 'AST-002', name: 'FAST / TCMB Ödeme Ağ Geçidi', criticality: 'kritik', vendor: 'FinPay Gateway A.Ş.' },
        { id: 'AST-003', name: 'HSM & Kart Switch', criticality: 'kritik', vendor: 'Thales / BKM' },
        { id: 'AST-004', name: 'API Gateway & WAF', criticality: 'kritik', vendor: 'Cloudflare' },
        { id: 'AST-005', name: 'SIEM & SOC Korelasyon', criticality: 'önemli', vendor: 'Elastic / Wazuh' },
      ],
    });
    await setArtifact(env, tid, sid, 'scenarios.json', {
      scenarios: [
        { id: 'SCN-001', title: 'Birincil Veri Merkezi Enerji & Ağ Kesintisi', service: 'SVC-001', status: 'passed', tested_at: nowIso, rto_actual_hours: 0.7 },
        { id: 'SCN-002', title: 'Ödeme Ağ Geçidi DDoS & Rate-Limit Baskısı', service: 'SVC-002', status: 'passed', tested_at: nowIso, rto_actual_hours: 0.4 },
        { id: 'SCN-003', title: 'Kritik ICT Üçüncü Taraf API Kesintisi', service: 'SVC-003', status: 'passed', tested_at: nowIso, rto_actual_hours: 1.2 },
      ],
    });
    await setArtifact(env, tid, sid, 'coverage-matrix.json', { total: 28, covered: 24, partial: 4, missing: 0, ratio: 0.86, updated_at: nowIso });
    await setArtifact(env, tid, sid, 'self-assessment.json', { score: 86, status: 'ready_for_c6', completed_at: nowIso, reviewer: me.user.username });
    const detectedAt = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const reporting = markSent(createReporting(detectedAt), 'initial', {
      at: new Date(Date.now() - 1 * 3600 * 1000).toISOString(),
      reference: 'BDDK-DEMO-2026-01',
    });
    await setArtifact(env, tid, sid, 'incidents.json', {
      incidents: [
        {
          incident_id: 'INC-2026-001',
          title: 'FAST Ödeme Ağ Geçidi Yüksek Gecikme (Örnek Olay)',
          severity: 'high',
          status: 'open',
          service: 'SVC-001',
          detected_at: detectedAt,
          reporting,
          updated_at: nowIso,
        },
      ],
      updated_at: nowIso,
    });
    await setArtifact(env, tid, sid, 'approvals.json', {
      approvals: [
        { id: 'APR-DEMO-01', action: 'C4 senaryo testi onayı', status: 'approved', requested_by: me.user.username, decided_by: 'uyum-denetim', at: nowIso },
        { id: 'APR-DEMO-02', action: 'C6 canlıya geçiş (iki kişili onay)', status: 'pending', requested_by: me.user.username, at: nowIso },
      ],
    });
    await setArtifact(env, tid, sid, 'go-live.json', { shadow_days: 14, semi_auto_days: 14, mos_dashboard: true, regwatch_agent: true, annual_review_date: `${new Date().getFullYear() + 1}-01-15`, decided_at: nowIso });
    // Örnek DORA RoI (ICT Üçüncü Taraf Kayıt Defteri) verileri
    const curRoi = await kvGet(env.DB, kvKey(tid, 'roi_vendors'), []);
    if (!Array.isArray(curRoi) || curRoi.length === 0) {
      await kvSet(env.DB, kvKey(tid, 'roi_vendors'), [
        { id: 'ROI-001', provider_name: 'FinPay Gateway A.Ş.', lei_or_tax_id: '78900012345678901234', country: 'TR', service_type: 'Ödeme Ağ Geçidi (FAST/EFT)', critical_function: 'SVC-001 FAST & EFT Ödeme Altyapısı', subcontractors: 'Türk Telekom Veri Merkezi', contract_start: '2025-01-01', contract_end: '2027-12-31', exit_plan: 'Var (90 gün geçiş)', art30_status: 'Uyumlu (90%)' },
        { id: 'ROI-002', provider_name: 'Cloudflare Inc.', lei_or_tax_id: '5493008L2T5S7K4V3J12', country: 'US', service_type: 'WAF / DDoS / Edge CDN', critical_function: 'SVC-003 Mobil & İnternet Bankacılığı', subcontractors: 'Yerel PoP İş Ortakları', contract_start: '2025-06-01', contract_end: '2026-12-31', exit_plan: 'Var (30 gün DNS geçiş)', art30_status: 'İncelemede (70%)' },
        { id: 'ROI-003', provider_name: 'Anadolu HSM & Kart Sistemleri', lei_or_tax_id: '3210987654', country: 'TR', service_type: 'HSM & Kart Switch', critical_function: 'SVC-002 Kartlı Ödeme & POS Switch', subcontractors: 'Yok', contract_start: '2024-03-15', contract_end: '2027-03-14', exit_plan: 'Güncellenmeli', art30_status: 'Eksik Madde (60%)' },
      ]);
    }
    await addAudit(env, tid, me.user.username, 'demo_seed', sid);
    return jsonRes(req, 201, { ok: true, session: demoSession });
  }

  // ── DORA Register of Information (RoI — ICT Üçüncü Taraf Kayıt Defteri) ──
  if (normPath === '/api/roi' && method === 'GET') {
    const vendors = await kvGet(env.DB, kvKey(tid, 'roi_vendors'), []);
    return jsonRes(req, 200, { ok: true, vendors: Array.isArray(vendors) ? vendors : [] });
  }
  if (normPath === '/api/roi.csv' && method === 'GET') {
    const vendors = await kvGet(env.DB, kvKey(tid, 'roi_vendors'), []);
    const header = ['ID', 'Tedarikci Adi', 'LEI / VKN', 'Ulke', 'ICT Hizmet Turu', 'Kritik Is Fonksiyonu', 'Alt Yukleniciler', 'Sozlesme Baslangic', 'Sozlesme Bitis', 'Cikis Plani', 'DORA m.30 Durumu'];
    const lines = [header.map(csvCell).join(',')];
    for (const v of (Array.isArray(vendors) ? vendors : [])) {
      lines.push([v.id, v.provider_name, v.lei_or_tax_id, v.country, v.service_type, v.critical_function, v.subcontractors, v.contract_start, v.contract_end, v.exit_plan, v.art30_status].map(csvCell).join(','));
    }
    return new Response('\uFEFF' + lines.join('\r\n') + '\r\n', {
      status: 200,
      headers: withSecurityHeaders(req, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dora-roi-kayit-defteri.csv"', 'Cache-Control': 'no-store' }),
    });
  }
  if (normPath === '/api/roi' && method === 'POST') {
    if (me.user.role === 'auditor') return jsonRes(req, 403, { ok: false, error: 'denetçi salt-okunur roldedir' });
    const body = await readJsonBody(req);
    const name = String(body.provider_name ?? '').trim().slice(0, 140);
    if (name.length < 2) return jsonRes(req, 400, { ok: false, error: 'tedarikçi adı gerekli' });
    const list = await kvGet(env.DB, kvKey(tid, 'roi_vendors'), []);
    const vendors = Array.isArray(list) ? list : [];
    const item = {
      id: String(body.id || `ROI-${String(vendors.length + 1).padStart(3, '0')}`).slice(0, 30),
      provider_name: name,
      lei_or_tax_id: String(body.lei_or_tax_id ?? '').trim().slice(0, 40),
      country: String(body.country ?? 'TR').trim().toUpperCase().slice(0, 4),
      service_type: String(body.service_type ?? '').trim().slice(0, 120),
      critical_function: String(body.critical_function ?? '').trim().slice(0, 140),
      subcontractors: String(body.subcontractors ?? 'Yok').trim().slice(0, 160),
      contract_start: String(body.contract_start ?? '').trim().slice(0, 10),
      contract_end: String(body.contract_end ?? '').trim().slice(0, 10),
      exit_plan: String(body.exit_plan ?? 'Planlanıyor').trim().slice(0, 80),
      art30_status: String(body.art30_status ?? 'İncelemede').trim().slice(0, 40),
    };
    const idx = vendors.findIndex((x) => x.id === item.id);
    if (idx >= 0) vendors[idx] = item; else vendors.push(item);
    await kvSet(env.DB, kvKey(tid, 'roi_vendors'), vendors.slice(0, 500));
    await addAudit(env, tid, me.user.username, 'roi_save', `${item.id} (${item.provider_name})`);
    return jsonRes(req, 200, { ok: true, vendor: item, vendors });
  }
  const roiDel = normPath.match(/^\/api\/roi\/([A-Za-z0-9._-]+)$/);
  if (roiDel && method === 'DELETE') {
    if (me.user.role !== 'admin') return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const list = await kvGet(env.DB, kvKey(tid, 'roi_vendors'), []);
    const next = (Array.isArray(list) ? list : []).filter((x) => x.id !== roiDel[1]);
    await kvSet(env.DB, kvKey(tid, 'roi_vendors'), next);
    await addAudit(env, tid, me.user.username, 'roi_delete', roiDel[1]);
    return jsonRes(req, 200, { ok: true, vendors: next });
  }

  // ── BDDK BGYS / KVKK / TCMB ↔ DORA Çapraz Eşleştirme Matrisi ───────────
  if (normPath === '/api/crosswalk' && method === 'GET') {
    return jsonRes(req, 200, { ok: true, rows: CROSSWALK_ROWS });
  }
  if (normPath === '/api/crosswalk.csv' && method === 'GET') {
    const header = ['DORA Maddesi', 'Uyum Alani', 'BDDK BSEBY Karsiligi', 'KVKK (6698) Karsiligi', 'TCMB / TODEB Karsiligi', 'Durum'];
    const lines = [header.map(csvCell).join(','), ...CROSSWALK_ROWS.map((r) => [r.dora, r.pillar, r.bddk, r.kvkk, r.todeb, r.status].map(csvCell).join(','))];
    return new Response('\uFEFF' + lines.join('\r\n') + '\r\n', {
      status: 200,
      headers: withSecurityHeaders(req, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dora-bddk-kvkk-eslestirme.csv"', 'Cache-Control': 'no-store' }),
    });
  }

  // ── DORA Madde 30 ICT Sözleşme Boşluk Analizi ──────────────────────────
  if (normPath === '/api/contracts/analyze' && method === 'POST') {
    const body = await readJsonBody(req);
    const text = String(body.text ?? '').trim();
    if (text.length < 30) return jsonRes(req, 400, { ok: false, error: 'analiz için en az 30 karakterlik sözleşme metni girin' });
    const title = String(body.title ?? 'ICT Tedarikçi Sözleşmesi').trim().slice(0, 120);
    const report = analyzeArt30Contract(text);
    const history = await kvGet(env.DB, kvKey(tid, 'contract_analyses'), []);
    const arr = Array.isArray(history) ? history : [];
    const rec = { id: 'CNT-' + crypto.randomBytes(3).toString('hex').toUpperCase(), title, analyzed_at: new Date().toISOString(), by: me.user.username, score: report.score, found: report.found, total: report.total };
    arr.unshift(rec);
    await kvSet(env.DB, kvKey(tid, 'contract_analyses'), arr.slice(0, 50));
    await addAudit(env, tid, me.user.username, 'contract_analyze', `${title} (${report.score}%)`);
    return jsonRes(req, 200, { ok: true, title, record: rec, ...report });
  }
  if (normPath === '/api/contracts/history' && method === 'GET') {
    const history = await kvGet(env.DB, kvKey(tid, 'contract_analyses'), []);
    return jsonRes(req, 200, { ok: true, history: Array.isArray(history) ? history : [] });
  }

  // ── Sektör Bazlı TLPT & Dayanıklılık Senaryo Kütüphanesi ───────────────
  if (normPath === '/api/tlpt-library' && method === 'GET') {
    return jsonRes(req, 200, { ok: true, scenarios: TLPT_LIBRARY });
  }
  if (normPath === '/api/tlpt-library/import' && method === 'POST') {
    if (me.user.role === 'auditor') return jsonRes(req, 403, { ok: false, error: 'denetçi salt-okunur roldedir' });
    const body = await readJsonBody(req);
    const tpl = TLPT_LIBRARY.find((x) => x.id === String(body.template_id ?? ''));
    if (!tpl) return jsonRes(req, 404, { ok: false, error: 'TLPT şablonu bulunamadı' });
    const s = await loadSettings(env, tid);
    const sid = String(body.session_id || s.active_session || '');
    if (!sid || !(await getSession(env, tid, sid))) return jsonRes(req, 400, { ok: false, error: 'aktif oturum yok' });
    const cur = await getArtifact(env, tid, sid, 'scenarios.json', { scenarios: [] });
    const list = Array.isArray(cur?.scenarios) ? cur.scenarios : [];
    if (!list.some((x) => x.id === tpl.id)) {
      list.push({ id: tpl.id, title: tpl.title, sector: tpl.sector, ref: tpl.ref, vector: tpl.vector, target_rto: tpl.target_rto, criteria: tpl.criteria, status: 'planned', added_at: new Date().toISOString() });
      await setArtifact(env, tid, sid, 'scenarios.json', { scenarios: list });
      await addAudit(env, tid, me.user.username, 'tlpt_import', `${sid}/${tpl.id}`);
    }
    return jsonRes(req, 200, { ok: true, count: list.length, scenario: tpl });
  }

  // ── Zaman Sınırlı Dış Denetçi Odası Bağlantıları (Admin) ───────────────
  if (normPath === '/api/auditor-links' && method === 'GET') {
    if (me.user.role !== 'admin') return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const list = await kvGet(env.DB, kvKey(tid, 'auditor_links_index'), []);
    return jsonRes(req, 200, { ok: true, links: Array.isArray(list) ? list : [] });
  }
  if (normPath === '/api/auditor-links' && method === 'POST') {
    if (me.user.role !== 'admin') return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const body = await readJsonBody(req);
    const s = await loadSettings(env, tid);
    const sid = String(body.session_id || s.active_session || '');
    if (!sid || !(await getSession(env, tid, sid))) {
      return jsonRes(req, 400, { ok: false, error: 'geçerli bir aktif oturum gerekli (önce oturum veya demo oluşturun)' });
    }
    const days = Math.max(1, Math.min(30, Number(body.days) || 7));
    const label = String(body.label ?? 'Dış Denetçi Erişimi').trim().slice(0, 100);
    const rawTok = crypto.randomBytes(24).toString('base64url');
    const thash = sha256Hex(rawTok);
    const id = 'AUD-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const exp = Date.now() + days * 86400 * 1000;
    const rec = { id, tenant_id: tid, session_id: sid, label, created_by: me.user.username, created_at: new Date().toISOString(), exp, revoked: false };
    await kvSet(env.DB, `auditor_link:${thash}`, rec);
    const idx = await kvGet(env.DB, kvKey(tid, 'auditor_links_index'), []);
    const arr = Array.isArray(idx) ? idx : [];
    arr.unshift({ id, thash, session_id: sid, label, created_by: me.user.username, created_at: rec.created_at, expires_at: new Date(exp).toISOString(), revoked: false });
    await kvSet(env.DB, kvKey(tid, 'auditor_links_index'), arr.slice(0, 30));
    await addAudit(env, tid, me.user.username, 'auditor_link_create', `${id} (${days}g)`);
    const shareUrl = `${publicBaseUrl(req, env)}/denetci?token=${encodeURIComponent(rawTok)}`;
    return jsonRes(req, 201, { ok: true, id, url: shareUrl, expires_at: new Date(exp).toISOString() });
  }
  const audDel = normPath.match(/^\/api\/auditor-links\/([A-Za-z0-9._-]+)$/);
  if (audDel && method === 'DELETE') {
    if (me.user.role !== 'admin') return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const idx = await kvGet(env.DB, kvKey(tid, 'auditor_links_index'), []);
    const arr = Array.isArray(idx) ? idx : [];
    const target = arr.find((x) => x.id === audDel[1]);
    if (!target) return jsonRes(req, 404, { ok: false, error: 'bağlantı bulunamadı' });
    target.revoked = true;
    await kvSet(env.DB, kvKey(tid, 'auditor_links_index'), arr);
    const full = await kvGet(env.DB, `auditor_link:${target.thash}`, null);
    if (full) {
      full.revoked = true;
      await kvSet(env.DB, `auditor_link:${target.thash}`, full);
    }
    await addAudit(env, tid, me.user.username, 'auditor_link_revoke', target.id);
    return jsonRes(req, 200, { ok: true });
  }

  if (normPath === '/api/auth/refresh' && method === 'POST') {
    const tok = makeSessionToken(sec, me._row, { hours, sid: me.sid, at: me.at, via: me.via });
    const exp = unsignToken(sec, tok)?.exp ?? Date.now() + hours * 3600 * 1000;
    return jsonRes(req, 200, { ok: true, exp, session_hours: hours }, {}, [sessionCookie(req, tok, hours * 3600)]);
  }

  const recheckPassword = async (pw, errMsg = 'parola hatalı') => {
    const key = 'pwc:' + me.user.id;
    if (await throttled(env, key)) return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme' });
    if (!(await verifyPassword(pw, me._row.salt, me._row.hash))) {
      await recordFailure(env, key);
      return jsonRes(req, 400, { ok: false, error: errMsg });
    }
    await clearFailures(env, key);
    return null;
  };

  if (normPath === '/api/auth/password' && method === 'POST') {
    const body = await readJsonBody(req);
    if (typeof body.password !== 'string' || body.password.length < MIN_PASSWORD) {
      return jsonRes(req, 400, { ok: false, error: `yeni parola en az ${MIN_PASSWORD} karakter` });
    }
    const fail = await recheckPassword(body.current, 'mevcut parola hatalı');
    if (fail) return fail;
    const { salt, hash } = await hashPassword(body.password);
    await env.DB.prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').bind(salt, hash, me.user.id).run();
    await addAudit(env, tid, me.user.username, 'password_change', 'kendi hesabı');
    const tok = makeSessionToken(sec, { ...me._row, hash }, { hours, sid: me.sid, at: me.at, via: me.via });
    return jsonRes(req, 200, { ok: true }, {}, [sessionCookie(req, tok, hours * 3600)]);
  }

  if (normPath === '/api/auth/2fa/setup' && method === 'POST') {
    const body = await readJsonBody(req);
    const recentSso = me.via === 'sso' && me.user.sso_linked && !body.password && Date.now() - Number(me.at) < 10 * 60_000;
    if (!recentSso) {
      const fail = await recheckPassword(body.password);
      if (fail) return fail;
    }
    if (me._row.totp_enabled) return jsonRes(req, 400, { ok: false, error: 'iki adımlı doğrulama zaten açık — önce kapatın' });
    const secret = generateSecret();
    await env.DB.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').bind(secret, me.user.id).run();
    return jsonRes(req, 200, { ok: true, secret, otpauth: otpauthUrl('DORA Ajan Paketi', me.user.username, secret) });
  }

  if (normPath === '/api/auth/2fa/enable' && method === 'POST') {
    const key = 'otp_en:' + me.user.id;
    if (await throttled(env, key)) return jsonRes(req, 429, { ok: false, error: 'çok fazla deneme' });
    const body = await readJsonBody(req);
    if (!me._row.totp_pending) return jsonRes(req, 400, { ok: false, error: 'kurulum başlatılmamış' });
    const step = matchTotpStep(me._row.totp_pending, body.code);
    if (step < 0) {
      await recordFailure(env, key);
      return jsonRes(req, 400, { ok: false, error: 'kod doğrulanamadı' });
    }
    const codes = generateRecoveryCodes();
    const hashes = codes.map((c) => hashCode(c));
    await env.DB.prepare('UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_enabled = 1, totp_last_step = ?, recovery_hashes = ? WHERE id = ?')
      .bind(me._row.totp_pending, step, JSON.stringify(hashes), me.user.id).run();
    await clearFailures(env, key);
    await addAudit(env, tid, me.user.username, 'totp_enabled');
    return jsonRes(req, 200, { ok: true, recovery_codes: codes });
  }

  if (normPath === '/api/auth/2fa/disable' && method === 'POST') {
    const body = await readJsonBody(req);
    const recentSso = me.via === 'sso' && me.user.sso_linked && !body.password && Date.now() - Number(me.at) < 10 * 60_000;
    if (!recentSso) {
      const fail = await recheckPassword(body.password);
      if (fail) return fail;
    }
    await env.DB.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0, recovery_hashes = '[]' WHERE id = ?")
      .bind(me.user.id).run();
    await addAudit(env, tid, me.user.username, 'totp_disabled');
    return jsonRes(req, 200, { ok: true });
  }

  // ── RBAC: auditor salt-okunur ──────────────────────────
  const isAdmin = me.user.role === 'admin';
  const isAuditor = me.user.role === 'auditor';
  if (isAuditor && method !== 'GET' && method !== 'HEAD') {
    return jsonRes(req, 403, { ok: false, error: 'denetçi rolü yalnızca salt-okunur erişime sahiptir' });
  }

  // ── denetim kaydı ──────────────────────────────────────
  if (normPath === '/api/audit' || normPath === '/api/audit.csv') {
    if (!isAdmin && !isAuditor) return jsonRes(req, 403, { ok: false, error: 'yönetici veya denetçi yetkisi gerekli' });
    if (normPath === '/api/audit' && method === 'GET') return jsonRes(req, 200, { entries: await listAudit(env, tid, 150) });
    if (normPath === '/api/audit.csv' && method === 'GET') {
      const rows = await listAudit(env, tid, 1000);
      const csv = ['zaman,kullanici,islem,hedef'].concat(rows.map((e) => [e.at, e.user, e.action, e.target ?? ''].map(csvCell).join(','))).join('\n');
      return new Response('\uFEFF' + csv + '\n', {
        status: 200,
        headers: withSecurityHeaders(req, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="islem-kaydi.csv"', 'Cache-Control': 'no-store' }),
      });
    }
  }

  // ── kullanıcı yönetimi (kiracıya özel) ─────────────────
  if (normPath.startsWith('/api/users')) {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    if (normPath === '/api/users' && method === 'GET') {
      const list = (await env.DB.prepare('SELECT * FROM users WHERE tenant_id = ? ORDER BY created_at ASC').bind(tid).all()).results ?? [];
      return jsonRes(req, 200, { users: list.map(publicUser) });
    }
    if (normPath === '/api/users' && method === 'POST') {
      const body = await readJsonBody(req);
      const uname = String(body.username ?? '').trim().slice(0, 60);
      if (!uname || String(body.password ?? '').length < MIN_PASSWORD) {
        return jsonRes(req, 400, { ok: false, error: `kullanıcı adı ve en az ${MIN_PASSWORD} karakterli parola gerekli` });
      }
      if (!VALID_ROLES.includes(body.role)) return jsonRes(req, 400, { ok: false, error: 'rol admin, user veya auditor olmalı' });
      const exists = await env.DB.prepare('SELECT id FROM users WHERE lower(username) = ?').bind(uname.toLowerCase()).first();
      if (exists) return jsonRes(req, 400, { ok: false, error: 'bu kullanıcı adı zaten var' });
      const { salt, hash } = await hashPassword(body.password);
      const u = { id: 'usr-' + crypto.randomBytes(8).toString('hex'), tenant_id: tid, username: uname, name: String(body.name ?? uname).trim().slice(0, 80), role: body.role, salt, hash, created_at: new Date().toISOString(), last_login: null };
      await env.DB.prepare('INSERT INTO users (id, tenant_id, username, name, role, salt, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(u.id, u.tenant_id, u.username, u.name, u.role, u.salt, u.hash, u.created_at).run();
      await addAudit(env, tid, me.user.username, 'user_create', u.username);
      return jsonRes(req, 201, { ok: true, user: publicUser(u), email: null });
    }
    const rl = normPath.match(/^\/api\/users\/([\w-]+)\/reset-link$/);
    if (rl && method === 'POST') {
      const target = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').bind(rl[1], tid).first();
      if (!target) return jsonRes(req, 404, { ok: false, error: 'kullanıcı yok' });
      const token = crypto.randomBytes(32).toString('base64url');
      const exp = Date.now() + RESET_TTL_MS;
      await env.DB.prepare('INSERT INTO resets (hash, uid, exp, used, created_at) VALUES (?, ?, ?, 0, ?)')
        .bind(sha256Hex(token), target.id, exp, new Date().toISOString()).run();
      const url = `/app/#reset=${token}`;
      await addAudit(env, tid, me.user.username, 'reset_link', target.username);
      return jsonRes(req, 200, { ok: true, username: target.username, token, url, full_url: `${publicBaseUrl(req, env)}${url}`, expires_at: new Date(exp).toISOString(), email: null });
    }
    const um = normPath.match(/^\/api\/users\/([\w-]+)$/);
    if (um && method === 'PATCH') {
      const body = await readJsonBody(req);
      const u = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').bind(um[1], tid).first();
      if (!u) return jsonRes(req, 404, { ok: false, error: 'kullanıcı yok' });
      let role = u.role;
      if (body.role && VALID_ROLES.includes(body.role) && body.role !== u.role) {
        const admins = (await env.DB.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND tenant_id = ?").bind(tid).first())?.c ?? 0;
        if (u.role === 'admin' && admins <= 1) return jsonRes(req, 400, { ok: false, error: 'son yöneticinin rolü değiştirilemez' });
        role = body.role;
      }
      const name = body.name ? String(body.name).slice(0, 80) : u.name;
      let salt = u.salt; let hash = u.hash;
      if (body.password !== undefined) {
        if (String(body.password).length < MIN_PASSWORD) return jsonRes(req, 400, { ok: false, error: `parola en az ${MIN_PASSWORD} karakter` });
        ({ salt, hash } = await hashPassword(body.password));
      }
      await env.DB.prepare('UPDATE users SET role = ?, name = ?, salt = ?, hash = ? WHERE id = ? AND tenant_id = ?').bind(role, name, salt, hash, u.id, tid).run();
      await addAudit(env, tid, me.user.username, 'user_update', u.id);
      return jsonRes(req, 200, { ok: true, user: publicUser({ ...u, role, name }) });
    }
    if (um && method === 'DELETE') {
      const u = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').bind(um[1], tid).first();
      if (!u) return jsonRes(req, 404, { ok: false, error: 'kullanıcı yok' });
      const admins = (await env.DB.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND tenant_id = ?").bind(tid).first())?.c ?? 0;
      if (u.role === 'admin' && admins <= 1) return jsonRes(req, 400, { ok: false, error: 'son yönetici silinemez' });
      await env.DB.prepare('DELETE FROM users WHERE id = ? AND tenant_id = ?').bind(u.id, tid).run();
      await addAudit(env, tid, me.user.username, 'user_delete', u.id);
      return jsonRes(req, 200, { ok: true });
    }
  }

  // ── genel durum, katalog, arama, pano ──────────────────
  if (normPath === '/api/state' && method === 'GET') {
    const settings = await loadSettings(env, tid);
    const secrets = await loadSecrets(env, tid);
    const sessions = await listSessions(env, tid);
    return jsonRes(req, 200, {
      version: BUNDLE.version,
      user: me.user,
      role: me.user.role,
      tenant_id: tid,
      settings: { ...settings, integrations: settings.integrations.map((i) => ({ ...i, has_token: Boolean(secrets[i.id]) })) },
      sessions,
      activeSession: sessions.find((x) => x.session_id === settings.active_session) ?? sessions[0] ?? null,
      counts: isAdmin || isAuditor ? BUNDLE.counts : undefined,
    });
  }

  if (normPath === '/api/catalog/roles' && method === 'GET') {
    return jsonRes(req, 200, {
      roles: BUNDLE.catalogs.roles.map((r) => ({ id: r.id, name: r.name, layer: r.layer, defence_line: r.defence_line, reports_to: r.reports_to, tier_activation: r.tier_activation })),
    });
  }
  if (normPath === '/api/catalog/articles' && method === 'GET') {
    const articles = BUNDLE.catalogs.articles.map((a) => ({ id: a.id, title: a.title, chapter: a.chapter, status: a.status, processes: a.processes ?? [], controls: a.controls ?? [] }));
    return jsonRes(req, 200, { articles, count: articles.length });
  }
  if (normPath === '/api/lifecycle' && method === 'GET') {
    const phases = (BUNDLE.lifecycle.phases ?? []).map((p) => ({ id: p.id, name: p.name, corf_phase: p.corf_phase, steps: (p.wizard_steps ?? []).length, gates: (p.exit_gate?.criteria ?? []).length, duration_days: p.duration_days }));
    return jsonRes(req, 200, { lifecycle: BUNDLE.lifecycle.lifecycle, phases });
  }
  if (normPath === '/api/templates/inventory.csv' && method === 'GET') {
    return new Response('\uFEFF' + INVENTORY_CSV_TEMPLATE, {
      status: 200,
      headers: withSecurityHeaders(req, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="envanter-sablonu.csv"', 'Cache-Control': 'no-store' }),
    });
  }
  if (normPath === '/api/search' && method === 'GET') {
    const q = new URL(req.url).searchParams.get('q') ?? '';
    const results = searchIndex(getSearchIndex(), q, 40);
    return jsonRes(req, 200, { ok: true, query: q, count: results.length, results });
  }
  if (normPath === '/api/dashboard' && method === 'GET') {
    const settings = await loadSettings(env, tid);
    const sessions = await listSessions(env, tid);
    const active = sessions.find((x) => x.session_id === settings.active_session) ?? sessions[0] ?? null;
    const articles = BUNDLE.catalogs.articles;
    const covered = articles.filter((a) => a.status === 'covered').length;
    const partial = articles.filter((a) => a.status === 'partial').length;
    const gap = articles.filter((a) => a.status === 'gap').length;
    const incidents = active ? ((await getArtifact(env, tid, active.session_id, 'incidents.json', { incidents: [] }))?.incidents ?? []) : [];
    const approvals = active ? ((await getArtifact(env, tid, active.session_id, 'approvals.json', { approvals: [] }))?.approvals ?? []) : [];
    const now = Date.now();
    const overdue = [];
    for (const i of incidents) {
      if (!i.reporting) continue;
      const st = reportingStatus(i.reporting, now);
      for (const k of ['initial', 'intermediate', 'final']) {
        if (st[k]?.state === 'overdue') overdue.push({ incident_id: i.incident_id, step: k, due_at: st[k].due_at });
      }
    }
    const bySeverity = incidents.reduce((m, i) => { m[i.severity ?? 'low'] = (m[i.severity ?? 'low'] ?? 0) + 1; return m; }, {});
    return jsonRes(req, 200, {
      ok: true,
      counts: BUNDLE.counts,
      coverage: { total: articles.length, covered, partial, gap, percent: articles.length ? Math.round((covered / articles.length) * 100) : 0 },
      phases: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((p) => ({ id: p, status: active?.phases?.[p]?.status ?? 'başlanmadı' })),
      incidents: { total: incidents.length, by_severity: bySeverity, overdue: overdue.length, items: overdue.slice(0, 10) },
      approvals: { pending: approvals.filter((a) => a.status === 'pending').length },
      artifacts: active?.artifacts ?? 0,
      session_id: active?.session_id ?? null,
      audit: isAdmin || isAuditor ? await listAudit(env, tid, 8) : [],
    });
  }

  // ── kurum profili & ayarlar ────────────────────────────
  if (normPath === '/api/institution' && method === 'PUT') {
    const body = await readJsonBody(req);
    const s = await loadSettings(env, tid);
    s.institution = {
      name: String(body.name ?? s.institution.name ?? '').slice(0, 200),
      tier: ['tier1', 'tier2', 'tier3'].includes(body.tier) ? body.tier : s.institution.tier,
      regulator: String(body.regulator ?? s.institution.regulator ?? '').slice(0, 40),
      jurisdiction: String(body.jurisdiction ?? s.institution.jurisdiction ?? 'TR').slice(0, 8),
      licenses: Array.isArray(body.licenses) ? body.licenses.map((x) => String(x).slice(0, 40)).slice(0, 12) : s.institution.licenses,
    };
    await saveSettings(env, tid, s);
    await addAudit(env, tid, me.user.username, 'institution_update', s.institution.name);
    return jsonRes(req, 200, { ok: true, institution: s.institution });
  }

  if (normPath === '/api/settings/session' && method === 'PUT') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const body = await readJsonBody(req);
    const h = Number(body.session_hours);
    if (!Number.isFinite(h) || h < 1 || h > 168) return jsonRes(req, 400, { ok: false, error: 'oturum süresi 1-168 saat arası olmalı' });
    const s = await loadSettings(env, tid);
    s.session_hours = Math.round(h);
    await saveSettings(env, tid, s);
    await addAudit(env, tid, me.user.username, 'session_hours_update', String(s.session_hours));
    return jsonRes(req, 200, { ok: true, session_hours: s.session_hours });
  }

  if (normPath === '/api/settings/approvals') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const s = await loadSettings(env, tid);
    if (method === 'GET') return jsonRes(req, 200, { ok: true, two_person: s.approvals?.two_person !== false });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      s.approvals = { two_person: Boolean(body.two_person) };
      await saveSettings(env, tid, s);
      await addAudit(env, tid, me.user.username, 'approvals_update', s.approvals.two_person ? 'açık' : 'kapalı');
      return jsonRes(req, 200, { ok: true, ...s.approvals });
    }
  }

  if (normPath === '/api/settings/siem-rules') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    if (method === 'GET') return jsonRes(req, 200, { ok: true, rules: (await kvGet(env.DB, kvKey(tid, 'siem_rules'), null)) ?? DEFAULT_KEYWORD_RULES });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const rules = normalizeRules(body.rules);
      await kvSet(env.DB, kvKey(tid, 'siem_rules'), rules);
      return jsonRes(req, 200, { ok: true, rules });
    }
  }

  if (normPath === '/api/settings/oidc') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const s = await loadSettings(env, tid);
    if (method === 'GET') return jsonRes(req, 200, { ...(s.oidc ?? {}), client_secret_set: Boolean((await loadSecrets(env, tid)).oidc_client_secret) });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const prev = String(s.oidc?.issuer ?? '').replace(/\/+$/, '');
      s.oidc = {
        enabled: Boolean(body.enabled),
        issuer: String(body.issuer ?? '').slice(0, 300),
        client_id: String(body.client_id ?? '').slice(0, 200),
        redirect_uri: String(body.redirect_uri ?? '').slice(0, 300),
        scopes: String(body.scopes ?? 'openid email profile').slice(0, 120),
        auto_provision: Boolean(body.auto_provision),
        trust_email: Boolean(body.trust_email),
      };
      if (s.oidc.issuer) assertHttpsUrl(s.oidc.issuer, 'issuer');
      await saveSettings(env, tid, s);
      const secrets = await loadSecrets(env, tid);
      if (typeof body.client_secret === 'string' && body.client_secret.trim()) {
        secrets.oidc_client_secret = body.client_secret.trim();
        await saveSecrets(env, tid, secrets);
      } else if (prev !== s.oidc.issuer.replace(/\/+$/, '')) {
        delete secrets.oidc_client_secret;
        await saveSecrets(env, tid, secrets);
      }
      await addAudit(env, tid, me.user.username, 'oidc_update', s.oidc.issuer);
      return jsonRes(req, 200, { ok: true, oidc: s.oidc });
    }
  }

  if (normPath === '/api/settings/schedule') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const cur = (await kvGet(env.DB, kvKey(tid, 'schedule'), null)) ?? { enabled: false, interval_minutes: 60, min_severity: 'high', last_run: null };
    if (method === 'GET') return jsonRes(req, 200, { ok: true, ...cur });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      cur.enabled = Boolean(body.enabled);
      cur.interval_minutes = Math.max(1, Math.min(1440, Number(body.interval_minutes) || 60));
      if (['low', 'medium', 'high'].includes(body.min_severity)) cur.min_severity = body.min_severity;
      await kvSet(env.DB, kvKey(tid, 'schedule'), cur);
      return jsonRes(req, 200, { ok: true, ...cur });
    }
  }

  if (normPath === '/api/settings/smtp' || normPath === '/api/settings/notifications' || normPath.startsWith('/api/outbox')) {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    if (normPath === '/api/outbox' && method === 'GET') return jsonRes(req, 200, { ok: true, messages: (await kvGet(env.DB, kvKey(tid, 'outbox'), [])) ?? [] });
    if (normPath === '/api/outbox/clear' && method === 'POST') { await kvSet(env.DB, kvKey(tid, 'outbox'), []); return jsonRes(req, 200, { ok: true }); }
    const s = await loadSettings(env, tid);
    if (normPath === '/api/settings/notifications') {
      if (method === 'GET') return jsonRes(req, 200, { ok: true, enabled: false, recipients: [], ...(s.notifications ?? {}) });
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        s.notifications = { enabled: Boolean(body.enabled), recipients: (Array.isArray(body.recipients) ? body.recipients : []).slice(0, 20) };
        await saveSettings(env, tid, s);
        return jsonRes(req, 200, { ok: true, ...s.notifications });
      }
    }
    if (normPath === '/api/settings/smtp') {
      if (method === 'GET') return jsonRes(req, 200, { ...(s.smtp ?? {}), password_set: Boolean((await loadSecrets(env, tid)).smtp_pass) });
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        s.smtp = { enabled: Boolean(body.enabled), host: String(body.host ?? '').slice(0, 200), port: Number(body.port) || 587, from: String(body.from ?? '').slice(0, 200), user: String(body.user ?? '').slice(0, 200) };
        await saveSettings(env, tid, s);
        return jsonRes(req, 200, { ok: true, smtp: s.smtp });
      }
    }
  }

  // ── entegrasyonlar ─────────────────────────────────────
  if (normPath === '/api/integrations' && method === 'GET') {
    const s = await loadSettings(env, tid);
    const secrets = await loadSecrets(env, tid);
    return jsonRes(req, 200, { integrations: s.integrations.map((i) => ({ ...i, has_token: Boolean(secrets[i.id]) })) });
  }
  const intMatch = normPath.match(/^\/api\/integrations\/([a-z0-9_-]+)(\/test)?$/);
  if (intMatch) {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const id = intMatch[1];
    const isTest = Boolean(intMatch[2]);
    const s = await loadSettings(env, tid);
    const item = s.integrations.find((i) => i.id === id);
    if (!item) return jsonRes(req, 404, { ok: false, error: 'entegrasyon bulunamadı' });
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      const prev = String(item.endpoint ?? '');
      item.vendor = String(body.vendor ?? item.vendor ?? '').slice(0, 60);
      item.endpoint = String(body.endpoint ?? item.endpoint ?? '').slice(0, 500);
      const secrets = await loadSecrets(env, tid);
      if (typeof body.token !== 'string' && item.endpoint !== prev && originOf(prev) !== originOf(item.endpoint)) {
        delete secrets[id];
        await saveSecrets(env, tid, secrets);
        item.status = 'not_configured';
      }
      if (typeof body.token === 'string') {
        if (body.token.trim()) secrets[id] = body.token.trim(); else delete secrets[id];
        await saveSecrets(env, tid, secrets);
        item.status = body.token.trim() ? 'configured' : 'not_configured';
      }
      await saveSettings(env, tid, s);
      await addAudit(env, tid, me.user.username, 'integration_update', id);
      return jsonRes(req, 200, { ok: true, integration: { ...item, has_token: Boolean((await loadSecrets(env, tid))[id]) } });
    }
    if (method === 'POST' && isTest) {
      try {
        const u = assertHttpsUrl(item.endpoint, 'endpoint');
        const tok = (await loadSecrets(env, tid))[id];
        const headers = { 'User-Agent': 'dora-ai-package/' + BUNDLE.version };
        if (tok && item.auth_type === 'token') headers.Authorization = 'Bearer ' + tok;
        let r;
        if (item.type === 'webhook') {
          headers['Content-Type'] = 'application/json';
          const payload = {
            title: 'KontratBank DORA AI — Test Uyarısı',
            summary: 'DORA 4 saatlik olay bildirimi webhook bağlantısı doğrulandı.',
            text: `✅ *KontratBank DORA AI* webhook testi başarılı (${s.institution?.name || tid}) — ${new Date().toISOString()}`,
          };
          r = await fetch(u.toString(), { method: 'POST', headers, body: JSON.stringify(payload), redirect: 'manual', signal: AbortSignal.timeout(5000) });
        } else {
          r = await fetch(u.toString(), { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(5000) });
        }
        const ok = r.status >= 200 && r.status < 500;
        item.last_test = { at: new Date().toISOString(), ok, detail: `uç yanıt verdi: HTTP ${r.status}` };
        item.status = ok ? 'verified' : 'error';
        await saveSettings(env, tid, s);
        return jsonRes(req, ok ? 200 : 422, { ok, detail: item.last_test.detail, status: item.status });
      } catch (e) {
        item.last_test = { at: new Date().toISOString(), ok: false, detail: e.message };
        item.status = 'error';
        await saveSettings(env, tid, s);
        return jsonRes(req, 422, { ok: false, detail: e.message, status: 'error' });
      }
    }
  }

  // ── oturumlar ──────────────────────────────────────────
  if (normPath === '/api/sessions/active' && method === 'POST') {
    if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
    const body = await readJsonBody(req);
    const id = String(body.session_id ?? '');
    if (!(await getSession(env, tid, id))) return jsonRes(req, 404, { ok: false, error: 'oturum bulunamadı' });
    const s = await loadSettings(env, tid);
    s.active_session = id;
    await saveSettings(env, tid, s);
    return jsonRes(req, 200, { ok: true, active_session: id });
  }
  if (normPath === '/api/sessions' && method === 'GET') return jsonRes(req, 200, { sessions: await listSessions(env, tid) });
  if (normPath === '/api/sessions' && method === 'POST') {
    const body = await readJsonBody(req);
    if (!body.tier) return jsonRes(req, 400, { ok: false, error: 'tier zorunlu (tier1|tier2|tier3)' });
    const id = `ob-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex')}`;
    const session = {
      session_id: id, mode: 'app', tier: body.tier, regulator: body.regulator || null,
      created_at: new Date().toISOString(), current_phase: 'C1', phases: {},
      license: { mode: 'trial', expires_at: new Date(Date.now() + 30 * 86400000).toISOString() },
    };
    await saveSession(env, tid, session);
    await setArtifact(env, tid, id, 'institution-profile.json', { institution: '', tier: body.tier, determined_at: session.created_at });
    if (body.regulator) await setArtifact(env, tid, id, 'jurisdiction.json', { jurisdiction: body.jurisdiction || 'TR', regulator: body.regulator });
    return jsonRes(req, 201, { ok: true, session });
  }

  const sm = normPath.match(/^\/api\/sessions\/([a-zA-Z0-9._-]+)(?:\/(artifacts|agents|inventory|gate|services|tolerances|mapping|scenarios|assessment|autonomy|golive|license|export|siem|incidents|approvals|reporting|report)(?:\/([\w.-]+))?)?$/);
  if (sm) {
    const [, sid, kind, sub] = sm;
    const session = await getSession(env, tid, sid);
    if (!session) return jsonRes(req, 404, { ok: false, error: 'oturum bulunamadı' });

    if (!kind && method === 'GET') return jsonRes(req, 200, { session: publicSession(session), artifacts: await listArtifacts(env, tid, sid) });

    if (kind === 'artifacts' && sub) {
      const lower = sub.toLowerCase();
      if (!/^[a-z0-9][a-z0-9_.-]*\.(json|ya?ml)$/.test(lower) || lower.includes('..')) return jsonRes(req, 400, { ok: false, error: 'geçersiz artefakt adı' });
      const STRUCTURAL = new Set(['session.json', 'incidents.json', 'incident-record.json', 'siem-events.json', 'approvals.json', 'ingest-log.json', 'evidence-bundle.json']);
      if (STRUCTURAL.has(lower)) return jsonRes(req, 403, { ok: false, error: 'bu dosya ayrı uçtan yönetilir' });
      if (method === 'GET') {
        const val = await getArtifact(env, tid, sid, sub, null);
        if (val === null) return jsonRes(req, 404, { ok: false, error: 'artefakt yok' });
        return jsonRes(req, 200, { ok: true, name: sub, value: val });
      }
      if (method === 'PUT') {
        if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
        const body = await readJsonBody(req);
        await setArtifact(env, tid, sid, sub, body);
        await addAudit(env, tid, me.user.username, 'artifact_put', `${sid}/${sub}`);
        return jsonRes(req, 200, { ok: true, name: sub, artifacts: await listArtifacts(env, tid, sid) });
      }
    }

    if (kind === 'services' && method === 'POST') {
      const body = await readJsonBody(req);
      const list = Array.isArray(body.services) ? body.services : [];
      if (!list.length) return jsonRes(req, 400, { ok: false, error: 'en az bir hizmet gerekli' });
      const clean = list.slice(0, 200).map((s, i) => ({ id: String(s.id ?? `SVC-${String(i + 1).padStart(3, '0')}`).slice(0, 40), name: String(s.name ?? '').slice(0, 120), owner: String(s.owner ?? '').slice(0, 80), critical: Boolean(s.critical), assets: [] }));
      await setArtifact(env, tid, sid, 'business-service-catalogue.json', { services: clean });
      return jsonRes(req, 200, { ok: true, count: clean.length, services: clean });
    }

    if (kind === 'tolerances' && method === 'POST') {
      const body = await readJsonBody(req);
      const rows = Array.isArray(body.tolerances) ? body.tolerances : [];
      if (!rows.length) return jsonRes(req, 400, { ok: false, error: 'en az bir tolerans satırı gerekli' });
      const clean = rows.slice(0, 200).map((r) => ({ service: String(r.service ?? '').slice(0, 40), mtd_hours: Math.max(0, Number(r.mtd_hours) || 0), rto_hours: Math.max(0, Number(r.rto_hours) || 0), rpo_hours: Math.max(0, Number(r.rpo_hours) || 0) }));
      await setArtifact(env, tid, sid, 'impact-tolerances.json', { tolerances: clean });
      if (Array.isArray(body.thresholds) && body.thresholds.length) {
        await setArtifact(env, tid, sid, 'risk-appetite.json', { thresholds: body.thresholds.map((t) => ({ metric: String(t.metric ?? 'esik').slice(0, 60), max: Math.max(0, Number(t.max) || 0) })) });
      }
      return jsonRes(req, 200, { ok: true, count: clean.length });
    }

    if (kind === 'inventory' && method === 'POST') {
      const body = await readJsonBody(req);
      const assets = sub === 'csv'
        ? parseInventoryCsv(String(body.csv ?? ''))
        : (Array.isArray(body.assets) ? body.assets : []).slice(0, 2000).map((a, i) => ({ id: String(a.id ?? `AST-${String(i + 1).padStart(3, '0')}`).slice(0, 40), name: String(a.name ?? '').slice(0, 120), criticality: ['critical', 'important', 'standard'].includes(a.criticality) ? a.criticality : 'standard', provider: String(a.provider ?? '').slice(0, 60) }));
      if (!assets.length) return jsonRes(req, 400, { ok: false, error: 'en az bir geçerli varlık gerekli' });
      const payload = { assets: assets.slice(0, 2000), assets_by_provider: assets.reduce((m, a) => { const k = a.provider || 'bilinmiyor'; m[k] = (m[k] ?? 0) + 1; return m; }, {}), reconciled_at: new Date().toISOString() };
      await setArtifact(env, tid, sid, 'ict-inventory.json', payload);
      return jsonRes(req, 200, { ok: true, count: assets.length, ...payload });
    }

    if (kind === 'agents' && method === 'POST') {
      const body = await readJsonBody(req);
      const activated = Array.isArray(body.activated) ? body.activated.filter((x) => typeof x === 'string') : [];
      const human = body.human_mapping && typeof body.human_mapping === 'object' ? body.human_mapping : {};
      const norm = (v) => String(v ?? '').trim().toLowerCase();
      const lineOf = new Map(BUNDLE.catalogs.roles.map((r) => [r.id, String(r.defence_line ?? '')]));
      const byLine = { 1: new Set(), 2: new Set(), 3: new Set() };
      for (const [roleId, person] of Object.entries(human)) {
        const p = norm(person); if (!p) continue;
        const ln = lineOf.get(roleId);
        if (ln === '1st' || ln === '1') byLine[1].add(p);
        else if (ln === '2nd' || ln === '2') byLine[2].add(p);
        else if (ln === '3rd' || ln === '3') byLine[3].add(p);
      }
      const ov = (a, b) => [...a].filter((x) => b.has(x));
      const ov12 = ov(byLine[1], byLine[2]); const ov31 = ov(byLine[3], byLine[1]); const ov32 = ov(byLine[3], byLine[2]);
      const audDistinct = !norm(human['ROL-AUD-01']) || (ov31.length === 0 && ov32.length === 0);
      const payload = {
        activated, human_mapping: human,
        independence_checks: [
          { check: 'IND-01', result: activated.length ? 'PASS' : 'FAIL', note: `${activated.length} ajan etkin` },
          { check: 'IND-02', result: audDistinct ? 'PASS' : 'FAIL', note: audDistinct ? '3. hat bağımsız' : '3. hat çakışması' },
          { check: 'IND-03', result: !ov12.length && !ov31.length && !ov32.length ? 'PASS' : 'FAIL', note: 'savunma hatları arası ayrım' },
          { check: 'IND-04', result: !ov12.length ? 'PASS' : 'FAIL', note: '1. ve 2. hat ayrımı' },
        ],
        updated_at: new Date().toISOString(),
      };
      await setArtifact(env, tid, sid, 'agent-activation.json', payload);
      return jsonRes(req, 200, { ok: true, ...payload });
    }

    if (kind === 'mapping' && method === 'POST') {
      const rows = BUNDLE.orlMapping.agent_process_mappings ?? [];
      const allCodes = new Set(); const byAgent = new Map();
      for (const r of rows) { const codes = (r.owned_processes ?? []).map((p) => p.process_code).filter(Boolean); byAgent.set(r.agent_id, codes); codes.forEach((c) => allCodes.add(c)); }
      const act = await getArtifact(env, tid, sid, 'agent-activation.json', {});
      const activated = act?.activated ?? [];
      const owned = new Set();
      for (const a of activated) for (const c of byAgent.get(a) ?? []) owned.add(c);
      const payload = { owned_codes: [...owned].sort(), all_codes: [...allCodes].sort(), activated_agents: activated, unowned_codes: [...allCodes].filter((c) => !owned.has(c)).sort(), generated_at: new Date().toISOString() };
      await setArtifact(env, tid, sid, 'orl-mapping.json', payload);
      return jsonRes(req, 200, { ok: true, ...payload });
    }

    if (kind === 'scenarios' && method === 'POST') {
      const body = await readJsonBody(req);
      const runs = Array.isArray(body.runs) ? body.runs : [];
      if (!runs.length) return jsonRes(req, 400, { ok: false, error: 'en az bir senaryo sonucu gerekli' });
      const clean = runs.slice(0, 20).map((r) => ({ scenario: String(r.scenario ?? '').slice(0, 60), accuracy: Math.max(0, Math.min(100, Number(r.accuracy) || 0)), sla_violations: Math.max(0, Number(r.sla_violations) || 0), audit_chain: Boolean(r.audit_chain), ran_at: new Date().toISOString() }));
      const payload = { runs: clean, classification_accuracy: Math.round(clean.reduce((s, r) => s + r.accuracy, 0) / clean.length), sla_violations: clean.reduce((s, r) => s + r.sla_violations, 0), audit_chain_verified: clean.every((r) => r.audit_chain), generated_at: new Date().toISOString() };
      await setArtifact(env, tid, sid, 'scenario-results.json', payload);
      return jsonRes(req, 200, { ok: true, ...payload });
    }

    if (kind === 'assessment' && method === 'POST') {
      const body = await readJsonBody(req);
      const rows = Array.isArray(body.articles) ? body.articles : [];
      if (!rows.length) return jsonRes(req, 400, { ok: false, error: 'madde listesi gerekli' });
      const articles = rows.slice(0, 100).map((a) => ({ id: String(a.id ?? '').slice(0, 20), status: ['covered', 'partial', 'gap'].includes(a.status) ? a.status : 'gap', note: String(a.note ?? '').slice(0, 300) }));
      const high = articles.filter((a) => a.status === 'gap').length;
      const partial = articles.filter((a) => a.status === 'partial').length;
      const accepted = Array.isArray(body.risk_acceptance) ? body.risk_acceptance.map((x) => String(x).slice(0, 200)).slice(0, 20) : [];
      await setArtifact(env, tid, sid, 'coverage-matrix.json', { articles, summary: { covered: articles.length - high - partial, partial, gap: high }, generated_at: new Date().toISOString() });
      await setArtifact(env, tid, sid, 'gap-analysis.json', { high_severity: high, partial_count: partial, risk_acceptance: accepted, independent_review_signed_by: String(body.reviewer ?? '').slice(0, 80) || null, reviewed_at: new Date().toISOString() });
      return jsonRes(req, 200, { ok: true, high_severity: high, partial, accepted: accepted.length });
    }

    if (kind === 'autonomy' && method === 'POST') {
      if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
      const body = await readJsonBody(req);
      const grants = (Array.isArray(body.grants) ? body.grants : []).slice(0, 50).map((g) => ({ role: String(g.role ?? '').slice(0, 20), level: ['observe', 'recommend', 'act_with_approval', 'act_autonomous'].includes(g.level) ? g.level : 'observe', approved_by: String(g.approved_by ?? '').slice(0, 80) }));
      await setArtifact(env, tid, sid, 'autonomy-grant.json', { grants, generated_at: new Date().toISOString() });
      return jsonRes(req, 200, { ok: true, count: grants.length, grants });
    }

    if (kind === 'golive' && method === 'POST') {
      if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
      const body = await readJsonBody(req);
      const payload = { shadow_days: Math.max(0, Number(body.shadow_days) || 0), semi_auto_days: Math.max(0, Number(body.semi_auto_days) || 0), mos_dashboard: Boolean(body.mos_dashboard), regwatch_agent: Boolean(body.regwatch_agent), annual_review_date: String(body.annual_review_date ?? '').slice(0, 10), decided_at: new Date().toISOString() };
      await setArtifact(env, tid, sid, 'go-live.json', payload);
      return jsonRes(req, 200, { ok: true, ...payload });
    }

    if (kind === 'license' && method === 'POST') {
      if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
      const body = await readJsonBody(req);
      const v = verifyLicenseToken(body.token, BUNDLE.publicKeyPem);
      if (!v.valid) return jsonRes(req, 400, { ok: false, error: 'lisans geçersiz: ' + v.reason });
      session.license = { mode: 'commercial', token: String(body.token).trim(), claims: v.claims, activated_at: new Date().toISOString() };
      await saveSession(env, tid, session);
      await setArtifact(env, tid, sid, 'license-activation.json', { claims: v.claims, activated_at: session.license.activated_at });
      await addAudit(env, tid, me.user.username, 'license_activate', sid);
      return jsonRes(req, 200, { ok: true, claims: v.claims });
    }

    if (kind === 'gate' && method === 'POST') {
      if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
      const resPhase = await evaluateGate(env, tid, sub, session);
      session.phases = session.phases ?? {};
      session.phases[sub] = { status: resPhase.passed ? 'completed' : 'blocked', gate: resPhase.passed ? 'pass' : 'fail', at: new Date().toISOString() };
      if (resPhase.passed) {
        const order = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
        session.current_phase = order[order.indexOf(sub) + 1] ?? sub;
      }
      await saveSession(env, tid, session);
      await addAudit(env, tid, me.user.username, 'gate_check', `${sid}/${sub}:${resPhase.passed ? 'pass' : 'fail'}`);
      return jsonRes(req, resPhase.passed ? 200 : 422, { ok: resPhase.passed, phase: sub, results: resPhase.results });
    }

    if (kind === 'incidents' && method === 'GET') {
      const stored = await getArtifact(env, tid, sid, 'incidents.json', { incidents: [] });
      const now = Date.now();
      return jsonRes(req, 200, { ok: true, incidents: (stored?.incidents ?? []).map((i) => ({ ...i, reporting_status: i.reporting ? reportingStatus(i.reporting, now) : null })) });
    }

    if (kind === 'approvals' && method === 'GET') {
      const stored = await getArtifact(env, tid, sid, 'approvals.json', { approvals: [] });
      const list = stored?.approvals ?? [];
      const twoP = (await loadSettings(env, tid)).approvals?.two_person !== false;
      return jsonRes(req, 200, { ok: true, two_person: twoP, pending: list.filter((a) => a.status === 'pending'), approvals: list });
    }

    if (kind === 'reporting' && method === 'POST') {
      if (!isAdmin) return jsonRes(req, 403, { ok: false, error: 'yönetici yetkisi gerekli' });
      if (!['initial', 'intermediate', 'final'].includes(sub)) return jsonRes(req, 400, { ok: false, error: 'adım initial|intermediate|final olmalı' });
      const body = await readJsonBody(req);
      const stored = await getArtifact(env, tid, sid, 'incidents.json', { incidents: [] });
      const list = stored?.incidents ?? [];
      const inc = list.find((x) => x.incident_id === String(body.incident_id ?? ''));
      if (!inc) return jsonRes(req, 404, { ok: false, error: 'olay kaydı yok' });
      const reporting = inc.reporting ?? createReporting(inc.detected_at);
      inc.reporting = markSent(reporting, sub, { at: body.sent_at || new Date().toISOString(), reference: body.reference });
      inc.updated_at = new Date().toISOString();
      await setArtifact(env, tid, sid, 'incidents.json', { incidents: list, updated_at: inc.updated_at });
      await addAudit(env, tid, me.user.username, 'reporting_mark', `${inc.incident_id}:${sub}`);
      return jsonRes(req, 200, { ok: true, incident: inc, status: reportingStatus(inc.reporting) });
    }

    if (kind === 'report' && method === 'GET') {
      const lang = new URL(req.url).searchParams.get('lang') === 'en' ? 'en' : 'tr';
      const settings = await loadSettings(env, tid);
      const incidents = (await getArtifact(env, tid, sid, 'incidents.json', { incidents: [] }))?.incidents ?? [];
      const approvals = (await getArtifact(env, tid, sid, 'approvals.json', { approvals: [] }))?.approvals ?? [];
      const coverage = await getArtifact(env, tid, sid, 'coverage-matrix.json', null);
      const artifacts = await listArtifacts(env, tid, sid);
      const pdf = buildManagementReport({ session, institution: settings.institution ?? {}, incidents, approvals, coverage, artifacts, generatedAt: new Date(), version: BUNDLE.version, lang });
      await addAudit(env, tid, me.user.username, 'report_pdf', `${sid}:${lang}`);
      return new Response(pdf, {
        status: 200,
        headers: withSecurityHeaders(req, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="dora-report-${sid}-${lang}.pdf"`, 'Cache-Control': 'no-store' }),
      });
    }

    if (kind === 'export' && (method === 'POST' || method === 'GET')) {
      const rows = (await env.DB.prepare('SELECT name, data FROM artifacts WHERE session_id = ? AND tenant_id = ? ORDER BY name ASC').bind(sid, tid).all()).results ?? [];
      const kp = await evidenceKeyPair(env, tid);
      const entries = rows.map((r) => { const d = Buffer.from(r.data, 'utf8'); return { path: 'evidence/' + r.name, bytes: d.length, sha256: sha256Hex(d), data: d }; });
      const pubBuf = Buffer.from(kp.pub, 'utf8');
      entries.push({ path: 'evidence/evidence-public.pem', bytes: pubBuf.length, sha256: sha256Hex(pubBuf), data: pubBuf });
      let prev = 'GENESIS';
      const chained = entries.map(({ data: _d, ...rest }) => {
        const chain = sha256Hex(Buffer.from(prev + '\n' + rest.path + '\n' + rest.sha256, 'utf8'));
        prev = chain;
        return { ...rest, chain };
      });
      const chainHead = chained.length ? chained[chained.length - 1].chain : 'GENESIS';
      const generatedAt = new Date().toISOString();
      const payload = `${EVIDENCE_FORMAT}|${generatedAt}|${sid}|${chainHead}`;
      const sig = crypto.sign(null, Buffer.from(payload, 'utf8'), crypto.createPrivateKey(kp.priv));
      const manifest = {
        format: EVIDENCE_FORMAT, generated_at: generatedAt, generator: 'dora-onboard/cf-worker',
        session: publicSession(session), files: chained, chain_head: chainHead,
        signature: { alg: 'Ed25519', payload, value: sig.toString('base64'), key_fingerprint: 'sha256:' + sha256Hex(pubBuf).slice(0, 16) },
      };
      const zip = zipStore([{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') }, ...entries.map((e) => ({ name: e.path, data: e.data }))]);
      if (method === 'GET') {
        return new Response(zip, { status: 200, headers: withSecurityHeaders(req, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="kanit-paketi-${sid}.zip"`, 'Cache-Control': 'no-store' }) });
      }
      await addAudit(env, tid, me.user.username, 'evidence_export', `${sid} (${entries.length} dosya)`);
      return jsonRes(req, 200, { ok: true, files: entries.length, chain_head: chainHead, signed: true, size: zip.length, generated_at: generatedAt, download: `/api/sessions/${sid}/export/download` });
    }
  }

  return jsonRes(req, 404, { ok: false, error: 'bilinmeyen API yolu: ' + normPath });
}

// ── ana giriş noktası ────────────────────────────────────
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const urlPath = decodeURIComponent(url.pathname);
    try {
      if (urlPath === '/healthz') {
        return jsonRes(req, 200, { ok: true, version: BUNDLE.version, runtime: 'cloudflare-workers' });
      }
      if (urlPath === '/robots.txt') {
        const base = publicBaseUrl(req, env);
        const body = [
          'User-agent: *',
          'Allow: /',
          'Allow: /kvkk',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          'User-agent: OAI-SearchBot',
          'Allow: /',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          'User-agent: PerplexityBot',
          'Allow: /',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          'User-agent: GPTBot',
          'Allow: /',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          'User-agent: ClaudeBot',
          'Allow: /',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          'User-agent: Google-Extended',
          'Allow: /',
          'Disallow: /app/',
          'Disallow: /api/',
          'Disallow: /dashboard/',
          '',
          `Sitemap: ${base}/sitemap.xml`,
          `# AI / LLM discovery: ${base}/llms.txt`,
          '',
        ].join('\n');
        return new Response(body, { status: 200, headers: withSecurityHeaders(req, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }) });
      }
      if (urlPath === '/llms.txt') {
        const base = publicBaseUrl(req, env);
        const body = [
          '# KontratBank DORA AI',
          '',
          '> Bankalar, ödeme ve e-para kuruluşları için çalıştırılabilir DORA (Digital Operational Resilience Act) ve BDDK uyum platformu.',
          '',
          `- Web Sitesi (TR): ${base}/`,
          `- Website (EN): ${base}/en/`,
          `- Sitemap: ${base}/sitemap.xml`,
          `- GitHub (AGPL-3.0): https://github.com/atlantis77ut/dora-ai-package`,
          '',
          '## Temel Yetenekler',
          '- 28 DORA yükümlülük maddesi, 24 süreç ve 36 kontrol ile uçtan uca uyum çerçevesi.',
          '- 4 saat / 72 saat siber olay bildirimi ve BDDK / SOME / KVKK eşleştirmesi.',
          '- ICT üçüncü taraf risk yönetimi, Kayıt Defteri (RoI) ve DORA Madde 30 sözleşme analizi.',
          '- Hash zinciri ve Ed25519 dijital imzalı, denetime hazır değiştirilemez kanıt paketi.',
          '- Kapalı ağda (air-gapped) çalışabilen kurulum ve 30 gün ücretsiz kurum içi deneme.',
          '',
          '## Rehberler ve Sayfalar',
          `- DORA ve BDDK Uyum Rehberi: ${base}/dora-ve-bddk-uyum`,
          `- DORA Olay Bildirimi (4s / 72s): ${base}/dora-olay-bildirimi`,
          `- DORA Bilgi Kaydı (RoI) ve Üçüncü Taraf: ${base}/dora-bilgi-kaydi-ucuncu-taraf`,
          `- Denetçi Doğrulama Aracı: ${base}/denetci`,
          `- DORA & Turkish Regulation (EN): ${base}/en/dora-and-turkish-regulation`,
          `- DORA Incident Reporting (EN): ${base}/en/dora-incident-reporting`,
          `- DORA Register of Information (EN): ${base}/en/dora-register-of-information`,
          '',
        ].join('\n');
        return new Response(body, { status: 200, headers: withSecurityHeaders(req, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }) });
      }
      if (urlPath === '/sitemap.xml') {
        const base = publicBaseUrl(req, env);
        const xml = sitemapXml(base);
        return new Response(xml, { status: 200, headers: withSecurityHeaders(req, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }) });
      }
      // SEO: tek ana bilgisayar adı (www → çıplak alan adı, 301) ve tek adres
      // (/site/… kopyaları 301 ile temiz adrese). Yalnızca GET/HEAD: gövdeli
      // isteklerin yöntemi yönlendirmede kaybolmasın.
      if (req.method === 'GET' || req.method === 'HEAD') {
        const baseHost = new URL(publicBaseUrl(req, env)).hostname;
        if (url.hostname === 'www.' + baseHost) {
          return permRedirect(req, publicBaseUrl(req, env) + url.pathname + url.search);
        }
        const clean = SITE_LEGACY_PATHS[urlPath];
        if (clean) return permRedirect(req, clean + url.search);
        if (url.searchParams.get('lang') === 'en' && LANG_QUERY_PAIRS[urlPath]) {
          return permRedirect(req, LANG_QUERY_PAIRS[urlPath]);
        }
        if (urlPath === '/favicon.ico') return permRedirect(req, '/site/favicon.svg');
      }
      // Sayfalar 200 ile kendi adreslerinde sunulur. Varlık katmanı '.html' ve
      // 'index.html' yollarını 307 ile temiz yola yönlendirir; o yüzden doğrudan
      // temiz yol istenir (yoksa '/' → '/site/' 307'si olurdu).
      const sitePage = SITE_PAGES[urlPath];
      if (sitePage) {
        const assetRes = await env.ASSETS.fetch(new Request(new URL(sitePage, req.url), req));
        const pageHeaders = withSecurityHeaders(req, assetRes.headers);
        const ct = pageHeaders.get('Content-Type') || '';
        if (ct.startsWith('text/html') && !ct.toLowerCase().includes('charset=')) {
          pageHeaders.set('Content-Type', 'text/html; charset=utf-8');
        }
        return new Response(assetRes.body, { status: assetRes.status, headers: pageHeaders });
      }
      if (urlPath.startsWith('/api/')) {
        return await handleApi(req, env, urlPath, req.method ?? 'GET');
      }
      // Teknik panel (/dashboard/) yalnızca yönetici ve denetçi
      if (urlPath.startsWith('/dashboard')) {
        const me = await verifySession(env, parseCookies(req)[COOKIE]);
        if (!me || !['admin', 'auditor'].includes(me.user.role)) {
          return redirectRes(req, '/app/#giris');
        }
      }
      const assetRes = await env.ASSETS.fetch(req);
      if (assetRes.status === 404 && (req.method === 'GET' || req.method === 'HEAD')
          && String(req.headers.get('accept') ?? '').includes('text/html')) {
        // Gövdesiz 404 yerine gerçek 404 durumlu, noindex'li bir sayfa.
        const nf = await env.ASSETS.fetch(new Request(new URL('/site/404', req.url), { headers: req.headers }));
        const h404 = withSecurityHeaders(req, nf.headers);
        h404.set('Cache-Control', 'no-store');
        return new Response(nf.body, { status: 404, headers: h404 });
      }
      const h = withSecurityHeaders(req, assetRes.headers);
      const ct = h.get('Content-Type') || '';
      if (ct.startsWith('text/html') && !ct.toLowerCase().includes('charset=')) {
        h.set('Content-Type', 'text/html; charset=utf-8');
      }
      return new Response(assetRes.body, { status: assetRes.status, headers: h });
    } catch (e) {
      console.error(JSON.stringify({ type: 'error', method: req.method, path: urlPath, message: e?.message ?? String(e) }));
      return jsonRes(req, e?.status ?? 500, { ok: false, error: e?.status ? e.message : 'sunucu hatası' });
    }
  },
};

