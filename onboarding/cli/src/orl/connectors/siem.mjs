// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// SIEM konnektörü — gerçek olay çekme (test değil).
// Desteklenen ürünler: splunk, elastic, sentinel, qradar, generic.
// İstekler netguard.safeFetch ile gider: DNS çözümü denetlenir, yönlendirme izlenmez,
// yanıt boyutu ve süre sınırlıdır.

import { safeFetch, isBlockedHostname, BLOCKED_MESSAGE } from '../netguard.mjs';

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export const SIEM_VENDORS = ['splunk', 'elastic', 'sentinel', 'qradar', 'generic'];

/** Test/mock: yerel sahte SIEM döngü adresinde çalıştığında açıkça izin verilir. */
function allowLoopback() {
  return process.env.DORA_ALLOW_LOOPBACK_SIEM === '1';
}

/**
 * Sunucunun kendi ağına (döngü), bağlantı-yerel veya bulut meta veri adresine istek
 * asla meşru değildir; SSRF'i engellemek için reddedilir. RFC1918 (10.x, 172.16-31,
 * 192.168) BİLİNÇLİ OLARAK serbesttir: kurum içi SIEM genelde bu aralıktadır ve ucu
 * zaten yalnız yönetici yapılandırabilir. Ad çözümü bağlantı anında ayrıca denetlenir.
 */
export function isBlockedEndpointHost(hostname) {
  return isBlockedHostname(hostname, { allowLoopback: allowLoopback() });
}

function allowHttp() {
  return process.env.DORA_ALLOW_HTTP_SIEM === '1';
}

function assertEndpoint(endpoint) {
  let u;
  try {
    u = new URL(String(endpoint));
  } catch {
    throw new Error('endpoint geçerli bir URL değil');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('yalnız http/https desteklenir');
  // bulut meta veri / döngü / bağlantı-yerel uç: kimlik bilgisi sızdırma ve SSRF riski
  if (isBlockedEndpointHost(u.hostname)) throw new Error(BLOCKED_MESSAGE);
  const host = String(u.hostname).toLowerCase().replace(/^\[|\]$/g, '');
  const isLoop = host === 'localhost' || host === '::1' || /^127\./.test(host);
  if (u.protocol !== 'https:' && !allowHttp() && !(isLoop && allowLoopback())) {
    throw new Error('SIEM ucu https olmalı (şifresiz http için DORA_ALLOW_HTTP_SIEM=1 gerekir)');
  }
  return u;
}

/** SIEM isteği: SSRF korumalı, 15 sn, 5 MB. */
export function siemFetch(url, init = {}) {
  return safeFetch(url, { timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, allowLoopback: allowLoopback(), ...init });
}

function joinUrl(endpoint, suffix) {
  return String(endpoint).replace(/\/+$/, '') + suffix;
}

function getPath(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    if (p in cur) {
      cur = cur[p];
      continue;
    }
    // büyük/küçük harf duyarsız eşleşme (Sentinel: TimeGenerated, Severity…)
    const alt = Object.keys(cur).find((k) => k.toLowerCase() === p.toLowerCase());
    if (!alt) return undefined;
    cur = cur[alt];
  }
  return cur;
}

function pick(obj, keys) {
  for (const k of keys) {
    const v = getPath(obj, k);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function toIso(v) {
  if (!v) return new Date().toISOString();
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function severityOf(v) {
  const s = String(v ?? '').toLowerCase();
  if (['critical', 'kritik', '5', 'high'].includes(s)) return 'high';
  if (['medium', 'orta', '4', '3', 'warning', 'warn'].includes(s)) return 'medium';
  return 'low';
}

export function normalizeEvent(vendor, raw, i) {
  return {
    id: String(pick(raw, ['id', '_id', 'event_id', 'eventid', 'EventID']) ?? `${vendor}-${i}`),
    ts: toIso(pick(raw, ['@timestamp', 'timestamp', 'time', '_time', 'event_time', 'starttime'])),
    severity: severityOf(pick(raw, ['severity', 'level', 'priority', 'risk_score', 'urgency'])),
    source: String(pick(raw, ['host', 'hostname', 'src_ip', 'source', 'device', 'logsource']) ?? vendor),
    title: String(pick(raw, ['message', 'signature', 'rule_name', 'event_name', 'description', 'name']) ?? 'olay').slice(0, 300),
    raw,
  };
}

function authHeaders(vendor, token) {
  if (!token) return {};
  if (vendor === 'elastic') {
    // API key veya kullanıcı:parola (basic) desteklenir
    const value = token.includes(':') ? 'Basic ' + Buffer.from(token).toString('base64') : 'ApiKey ' + token;
    return { Authorization: value };
  }
  if (vendor === 'qradar') return { SEC: token };
  return { Authorization: 'Bearer ' + token };
}

async function postJson(url, body, headers) {
  const res = await siemFetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`SIEM yanıtı: HTTP ${res.status}`);
  return res.text();
}

/**
 * Olayları çeker. Dönen: { vendor, fetched_at, count, events, truncated }
 */
export async function fetchSiemEvents(cfg, { limit = 100, sinceMinutes = 1440, query } = {}) {
  const vendor = String(cfg.vendor ?? '').toLowerCase();
  const endpoint = assertEndpoint(cfg.endpoint);
  if (!SIEM_VENDORS.includes(vendor)) throw new Error(`desteklenmeyen SIEM ürünü: ${vendor || '(boş)'}`);
  const headers = authHeaders(vendor, cfg.token);
  const n = Math.max(1, Math.min(500, Number(limit) || 100));

  let rawEvents = [];

  if (vendor === 'splunk') {
    const since = Math.max(1, Math.floor(sinceMinutes / 60));
    const search = query || `search index=* | head ${n}`;
    const body = new URLSearchParams({
      search,
      output_mode: 'json',
      earliest_time: `-${since}h`,
      latest_time: 'now',
    });
    const res = await siemFetch(joinUrl(endpoint, '/services/search/jobs/export'), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Splunk yanıtı: HTTP ${res.status}`);
    const text = await res.text();
    rawEvents = text
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .map((x) => x.result ?? x);
  } else if (vendor === 'elastic') {
    const text = await postJson(
      joinUrl(endpoint, '/_search'),
      {
        size: n,
        sort: [{ '@timestamp': 'desc' }],
        query: query
          ? { query_string: { query } }
          : { range: { '@timestamp': { gte: `now-${Math.max(1, sinceMinutes)}m` } } },
      },
      headers,
    );
    const doc = JSON.parse(text);
    rawEvents = (doc.hits?.hits ?? []).map((h) => h._source ?? h);
  } else if (vendor === 'sentinel') {
    const text = await postJson(
      endpoint.toString(),
      {
        query: query || 'SecurityEvent | take 100',
        timespan: `PT${Math.max(5, sinceMinutes)}M`,
      },
      headers,
    );
    const doc = JSON.parse(text);
    const table = doc.tables?.[0];
    if (table?.columns && table?.rows) {
      rawEvents = table.rows.map((row) => Object.fromEntries(table.columns.map((c, i) => [c.name, row[i]])));
    }
  } else if (vendor === 'qradar') {
    const u = new URL(joinUrl(endpoint, '/api/ariel/searches'));
    if (query) u.searchParams.set('query_expression', query);
    const res = await siemFetch(u, { headers: { ...headers, accept: 'application/json' } });
    if (!res.ok) throw new Error(`QRadar yanıtı: HTTP ${res.status}`);
    const doc = JSON.parse(await res.text());
    rawEvents = doc.events ?? doc.flows ?? [];
  } else {
    const u = new URL(endpoint);
    u.searchParams.set('limit', String(n));
    if (query) u.searchParams.set('q', query);
    const res = await siemFetch(u, { headers: { ...headers, accept: 'application/json' } });
    if (!res.ok) throw new Error(`SIEM yanıtı: HTTP ${res.status}`);
    const doc = JSON.parse(await res.text());
    rawEvents = Array.isArray(doc) ? doc : (doc.events ?? doc.data ?? doc.items ?? []);
  }

  const sliced = rawEvents.slice(0, n);
  return {
    vendor,
    fetched_at: new Date().toISOString(),
    count: sliced.length,
    truncated: rawEvents.length > sliced.length,
    events: sliced.map((r, i) => normalizeEvent(vendor, r, i)),
  };
}
