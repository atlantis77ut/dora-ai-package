// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveStatic } from '../../src/orl/static.mjs';

const AREAS = ['app', 'dashboard'];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-static-'));
  const put = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), 'x');
  };
  ['app/index.html', 'app/.env', 'app/key.pem', 'dashboard/index.html', 'web-data/secret.key', 'web-data/users.json', 'package.json'].forEach(put);
  return root;
}

test('static: izinli dosya ve alan adı döner', () => {
  const root = fixture();
  assert.equal(resolveStatic(root, '/app/', AREAS).area, 'app');
  assert.equal(resolveStatic(root, '/app/index.html', AREAS).file, path.join(root, 'app', 'index.html'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('static: yetki alanı çözülmüş yoldan gelir', () => {
  const root = fixture();
  assert.equal(resolveStatic(root, '/app/../dashboard/index.html', AREAS).area, 'dashboard');
  assert.equal(resolveStatic(root, '//dashboard/index.html', AREAS).area, 'dashboard');
  fs.rmSync(root, { recursive: true, force: true });
});

test('static: sırlar, gizli dosyalar ve kök dışı reddedilir', () => {
  const root = fixture();
  fs.mkdirSync(root + '-sibling');
  fs.writeFileSync(path.join(root + '-sibling', 'x.html'), 'x');
  const denied = [
    '/web-data/secret.key',
    '/web-data/users.json',
    '/app/../web-data/users.json',
    '/package.json',
    '/app/.env',
    '/app/key.pem',
    '/App/index.html',
    '/app\\..\\web-data\\users.json',
    '/app/index.html::$DATA',
    '/app/index.html\0',
    '/../' + path.basename(root) + '-sibling/x.html',
    '/',
  ];
  for (const p of denied) assert.equal(resolveStatic(root, p, AREAS), null, p);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(root + '-sibling', { recursive: true, force: true });
});

test('static: sunucu sır dosyalarını vermez, bozuk kodlamada ayakta kalır', async () => {
  const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-srv-'));
  const port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = s.address();
      s.close(() => resolve(free));
    });
  });
  const srv = spawn(
    process.execPath,
    [path.join(cli, 'tools/server.mjs'), '--port', String(port), '--data-dir', path.join(tmp, 'data'), '--sessions-dir', path.join(tmp, 'sessions')],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const get = (p) =>
    new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: p }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      }).on('error', reject);
    });
  try {
    await new Promise((resolve, reject) => {
      srv.stdout.once('data', resolve);
      srv.once('exit', () => reject(new Error('sunucu başlamadı')));
    });
    for (const p of ['/web-data/secret.key', '/.gitignore', '/README.md', '/onboarding/license/public-key.pem', '/app/..%2fREADME.md']) {
      assert.equal(await get(p), 404, p);
    }
    for (const p of ['/dashboard/index.html', '/app/..%2fdashboard/index.html', '/docs/DURUM.md']) {
      assert.equal(await get(p), 302, p);
    }
    assert.equal(await get('/%'), 400);
    assert.equal(await get('/%FF'), 400);
    assert.equal(await get('/app/'), 200);
    assert.equal(await get('/healthz'), 200);
  } finally {
    srv.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
