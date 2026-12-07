// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isBlockedAddress, isBlockedHostname, expandIPv6, safeFetch, guardedLookup } from '../../src/orl/netguard.mjs';

test('netguard: IPv6 açma', () => {
  assert.deepEqual(expandIPv6('::1'), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(expandIPv6('::ffff:127.0.0.1'), [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
  assert.deepEqual(expandIPv6('::ffff:7f00:1'), [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
  assert.equal(expandIPv6('1::2::3'), null);
  assert.equal(expandIPv6('zz::1'), null);
});

test('netguard: atlatma biçimleri engellenir', () => {
  const blocked = [
    '127.0.0.1', '127.8.8.8', '0.0.0.0', '169.254.169.254', '100.100.100.200', '168.63.129.16', '224.0.0.1', '255.255.255.255',
    '::1', '::', '[::1]', '::ffff:127.0.0.1', '::ffff:7f00:1', '[::ffff:a9fe:a9fe]', '::ffff:169.254.169.254',
    '0:0:0:0:0:ffff:7f00:0001', '64:ff9b::a9fe:a9fe', '::7f00:1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', 'fd00:ec2::254',
  ];
  for (const a of blocked) assert.equal(isBlockedAddress(a), true, a);
  const names = ['localhost', 'localhost.', 'LOCALHOST', 'foo.localhost', 'metadata.google.internal.', 'metadata', ''];
  for (const n of names) assert.equal(isBlockedHostname(n), true, n);
  // URL ayrıştırıcısının ürettiği biçimler
  for (const u of ['http://[::ffff:127.0.0.1]/', 'http://2130706433/', 'http://0x7f.1/', 'http://localhost./']) {
    assert.equal(isBlockedHostname(new URL(u).hostname), true, u);
  }
});

test('netguard: kurum içi ve genel adresler serbest', () => {
  for (const a of ['10.0.0.5', '192.168.1.10', '172.16.0.2', '100.64.0.1', '8.8.8.8', '2001:db8::1', 'fd12:3456::1', '::ffff:10.0.0.5']) {
    assert.equal(isBlockedAddress(a), false, a);
  }
  for (const n of ['splunk.ornek.local', 'siem.example.com']) assert.equal(isBlockedHostname(n), false, n);
  assert.equal(isBlockedAddress('127.0.0.1', { allowLoopback: true }), false);
  assert.equal(isBlockedAddress('::ffff:127.0.0.1', { allowLoopback: true }), false);
  assert.equal(isBlockedAddress('169.254.169.254', { allowLoopback: true }), true, 'meta veri her zaman yasak');
});

test('netguard: DNS çözümü denetlenir (ad iç adrese çözülürse ret)', async () => {
  // "localhost" hosts dosyasından döngüye çözülür; ad denetimini atlayıp doğrudan lookup sınanır
  const call = (allow, opts) =>
    new Promise((resolve) => guardedLookup(allow)('localhost', opts, (err, addr) => resolve(err ? err.code : addr)));
  assert.equal(await call(false, {}), 'EBLOCKED');
  assert.equal(await call(false, { all: true }), 'EBLOCKED');
  const list = await call(true, { all: true });
  assert.ok(Array.isArray(list) && list.length > 0, 'all:true dizi döner');
  assert.equal(typeof (await call(true, {})), 'string');
});

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s));
  });
}

test('netguard: döngü izin yoksa reddedilir, adla da (DNS denetimi)', async () => {
  const s = await server((req, res) => res.end('ok'));
  const { port } = s.address();
  try {
    await assert.rejects(() => safeFetch(`http://127.0.0.1:${port}/`), /yasak/);
    await assert.rejects(() => safeFetch(`http://[::ffff:127.0.0.1]:${port}/`), /yasak/);
    const ok = await safeFetch(`http://127.0.0.1:${port}/`, { allowLoopback: true });
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'ok');
  } finally {
    s.close();
  }
});

test('netguard: yönlendirme izlenmez, boyut ve süre sınırı', async () => {
  const s = await server((req, res) => {
    if (req.url === '/redir') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
      return res.end();
    }
    if (req.url === '/big') return res.end(Buffer.alloc(2048, 'a'));
    if (req.url === '/slow') return setTimeout(() => res.end('late'), 2000);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ method: req.method, body: '' }));
  });
  const base = `http://127.0.0.1:${s.address().port}`;
  const opts = { allowLoopback: true };
  try {
    const r = await safeFetch(base + '/redir', opts);
    assert.equal(r.status, 302);
    assert.equal(r.ok, false);
    await assert.rejects(() => safeFetch(base + '/big', { ...opts, maxBytes: 1024 }), /sınır/);
    await assert.rejects(() => safeFetch(base + '/slow', { ...opts, timeoutMs: 200 }), /zaman aşımı/);
    const j = await (await safeFetch(base + '/x', { ...opts, method: 'POST', body: '{}' })).json();
    assert.equal(j.method, 'POST');
    await assert.rejects(() => safeFetch('file:///etc/passwd'), /http/);
    await assert.rejects(() => safeFetch('http://u:p@example.com/'), /kimlik/);
  } finally {
    s.close();
  }
});

test('netguard: SIIT, 6to4, Teredo, yerel NAT64 ve fec0 biçimleri', () => {
  for (const a of ['::ffff:0:7f00:1', '::ffff:0:169.254.169.254', '2002:a9fe:a9fe::1', '2002:7f00:1::', '2001:0:4136:e378::1', '64:ff9b:1::a9fe:a9fe', 'fec0::1']) {
    assert.equal(isBlockedAddress(a), true, a);
  }
  assert.equal(isBlockedAddress('2002:808:808::1'), false, '6to4 ile genel adres serbest');
});

test('netguard: discardBody gövdeyi beklemez', async () => {
  const s = await server((req, res) => {
    res.writeHead(200);
    res.write('a');
    // gövde hiç bitmez
  });
  const base = `http://127.0.0.1:${s.address().port}`;
  try {
    const r = await safeFetch(base + '/', { allowLoopback: true, discardBody: true, timeoutMs: 2000 });
    assert.equal(r.status, 200);
  } finally {
    s.closeAllConnections?.();
    s.close();
  }
});
