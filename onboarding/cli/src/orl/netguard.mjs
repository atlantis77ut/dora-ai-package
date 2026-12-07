// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Dışarı giden HTTP istekleri için SSRF koruması (bağımlılıksız).
//
// - Ad DNS ile çözülür, her adres denetlenir ve bağlantı denetlenen adrese kurulur
//   (DNS yeniden bağlama ile denetim ve bağlantı arasında adres değişemez).
// - Yönlendirme izlenmez; yanıt boyutu ve toplam süre sınırlıdır.
// - Döngü, bağlantı-yerel, belirtilmemiş, çok noktaya yayın ve bulut meta veri adresleri
//   reddedilir. RFC1918 ve CGNAT BİLİNÇLİ OLARAK serbesttir: kurum içi SIEM/IdP oradadır
//   ve uçları yalnız yönetici yapılandırabilir.

import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

export const BLOCKED_MESSAGE = 'yerel/bağlantı-yerel adrese istek yasak';

const BLOCKED_NAMES = new Set(['localhost', 'metadata', 'metadata.google.internal', 'metadata.goog', 'instance-data', 'instance-data.ec2.internal']);
const METADATA_V4 = new Set(['169.254.169.254', '100.100.100.200', '168.63.129.16']);

/** Köşeli parantez, sondaki noktalar ve büyük harf temizlenir. */
export function normalizeHost(hostname) {
  return String(hostname ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

function v4Parts(ip) {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((x) => x <= 255) ? p : null;
}

/** IPv6 metnini 8 adet 16 bitlik parçaya açar (gömülü IPv4 dahil); geçersizse null. */
export function expandIPv6(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  const tail = s.match(/:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (tail) {
    const p = v4Parts(tail[1]);
    if (!p) return null;
    s = s.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

function blockedV4(p, allowLoopback) {
  const [a, b] = p;
  if (a === 127) return !allowLoopback;
  if (a === 0) return true; // "bu ağ" / belirtilmemiş
  if (a === 169 && b === 254) return true; // bağlantı-yerel + bulut meta veri
  if (a >= 224) return true; // çok noktaya yayın, ayrılmış, yayın
  return METADATA_V4.has(p.join('.'));
}

/** Bir IP adresi (v4 ya da v6) dışarı istek için yasak mı? */
export function isBlockedAddress(address, { allowLoopback = false } = {}) {
  const ip = normalizeHost(address);
  const v4 = v4Parts(ip);
  if (v4) return blockedV4(v4, allowLoopback);
  const g = expandIPv6(ip);
  if (!g) return true; // çözümlenemeyen adres: güvenli taraf
  const zeroPrefix = (n) => g.slice(0, n).every((x) => x === 0);
  // IPv4-eşlemeli (::ffff:a.b.c.d), IPv4-uyumlu (::a.b.c.d) ve NAT64 (64:ff9b::/96)
  const embedded = () => [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  if (zeroPrefix(5) && g[5] === 0xffff) return blockedV4(embedded(), allowLoopback);
  // SIIT (::ffff:0:a.b.c.d)
  if (zeroPrefix(4) && g[4] === 0xffff && g[5] === 0) return blockedV4(embedded(), allowLoopback);
  // 6to4 (2002:aabb:ccdd::/48): gömülü IPv4 ikinci ve üçüncü grupta
  if (g[0] === 0x2002) return blockedV4([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255], allowLoopback);
  // Teredo (2001:0::/32) ve yerel NAT64 (64:ff9b:1::/48): gömülü adres her yere çıkabilir
  if (g[0] === 0x2001 && g[1] === 0) return true;
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return blockedV4(embedded(), allowLoopback);
  if (zeroPrefix(7) && g[7] === 1) return !allowLoopback; // ::1
  if (zeroPrefix(6)) return true; // ::, ::a.b.c.d (eski biçim)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // bağlantı-yerel fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true; // eski site-yerel fec0::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // çok noktaya yayın
  if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g.slice(2, 7).every((x) => x === 0) && g[7] === 0x254) return true; // AWS IMDS
  return false;
}

/** Ad ya da IP metni düzeyinde denetim (DNS yok). Ad için gerçek denetim bağlantıdadır. */
export function isBlockedHostname(hostname, { allowLoopback = false } = {}) {
  const h = normalizeHost(hostname);
  if (!h) return true;
  if (net.isIP(h)) return isBlockedAddress(h, { allowLoopback });
  if (h === 'localhost' || h.endsWith('.localhost')) return !allowLoopback;
  return BLOCKED_NAMES.has(h);
}

/** net/http `lookup` seçeneği: çözülen her adres denetlenir (testler için dışa açık). */
export function guardedLookup(allowLoopback) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    const opts = typeof options === 'number' ? { family: options } : { ...(options ?? {}) };
    dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = Array.isArray(addresses) ? addresses : [];
      if (!list.length || list.some((a) => isBlockedAddress(a.address, { allowLoopback }))) {
        const e = new Error(BLOCKED_MESSAGE);
        e.code = 'EBLOCKED';
        return callback(e);
      }
      if (opts.all) return callback(null, list);
      return callback(null, list[0].address, list[0].family);
    });
  };
}

/**
 * fetch benzeri, SSRF korumalı istek. Dönen nesne: { ok, status, headers.get(), text(), json() }.
 * Ek seçenekler: timeoutMs (toplam süre), maxBytes, allowLoopback, discardBody.
 */
export function safeFetch(url, { method = 'GET', headers = {}, body, timeoutMs = 15_000, maxBytes = 5 * 1024 * 1024, allowLoopback = false, discardBody = false } = {}) {
  let u;
  try {
    u = url instanceof URL ? url : new URL(String(url));
  } catch {
    return Promise.reject(new Error('endpoint geçerli bir URL değil'));
  }
  if (!/^https?:$/.test(u.protocol)) return Promise.reject(new Error('yalnız http/https desteklenir'));
  if (u.username || u.password) return Promise.reject(new Error('URL içinde kimlik bilgisi desteklenmez'));
  const host = normalizeHost(u.hostname);
  if (isBlockedHostname(host, { allowLoopback })) return Promise.reject(new Error(BLOCKED_MESSAGE));

  const payload = body === undefined || body === null ? null : Buffer.from(typeof body === 'string' ? body : String(body));
  const reqHeaders = { ...headers };
  if (payload) reqHeaders['content-length'] = String(payload.length);
  if (body instanceof URLSearchParams && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
    reqHeaders['content-type'] = 'application/x-www-form-urlencoded';
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(v);
    };
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: host,
        port: u.port || undefined,
        path: (u.pathname || '/') + u.search,
        method,
        headers: reqHeaders,
        lookup: guardedLookup(allowLoopback),
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const get = (name) => {
          const v = res.headers[String(name).toLowerCase()];
          return Array.isArray(v) ? v.join(', ') : (v ?? null);
        };
        const make = (buf) => ({
          ok: status >= 200 && status < 300,
          status,
          headers: { get },
          text: async () => buf.toString('utf8'),
          json: async () => JSON.parse(buf.toString('utf8')),
        });
        if (discardBody) {
          // gövde okunmaz: sonsuz/damla akış soketi tutmasın
          res.destroy();
          req.destroy();
          return finish(resolve, make(Buffer.alloc(0)));
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > maxBytes) {
          res.destroy();
          return finish(reject, new Error(`yanıt çok büyük: ${declared} bayt (sınır ${Math.round(maxBytes / 1048576)} MB)`));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            finish(reject, new Error(`yanıt ${Math.round(maxBytes / 1048576)} MB sınırını aştı`));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => finish(resolve, make(Buffer.concat(chunks))));
        res.on('error', (e) => finish(reject, e));
      },
    );
    const timer = setTimeout(() => {
      const e = new Error(`zaman aşımı (${Math.round(timeoutMs / 1000)} sn)`);
      e.name = 'AbortError';
      req.destroy(e);
      finish(reject, e);
    }, timeoutMs);
    req.on('error', (e) => finish(reject, e));
    if (payload) req.write(payload);
    req.end();
  });
}
