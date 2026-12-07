// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ingest } from '../../src/orl/ingest.mjs';

test('ingest: oturum durumu ve alım kaydı dışarıdan ezilemez', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-ing-'));
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-drop-'));
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ session_id: 'ob-1' }));
  fs.writeFileSync(path.join(from, 'Session.json'), JSON.stringify({ session_id: 'sahte' }));
  fs.writeFileSync(path.join(from, 'ingest-log.json'), '[]');
  fs.writeFileSync(path.join(from, 'notlar.json'), JSON.stringify({ a: 1 }));
  const r = ingest({ dir, from });
  assert.deepEqual(r.ingested.map((e) => e.file), ['notlar.json']);
  assert.deepEqual(r.rejected.map((e) => e.file).sort(), ['Session.json', 'ingest-log.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).session_id, 'ob-1');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(from, { recursive: true, force: true });
});

test('ingest: sembolik bağlantı izlenmez', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-ing-'));
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-drop-'));
  const outside = path.join(os.tmpdir(), `dora-outside-${process.pid}.json`);
  fs.writeFileSync(outside, JSON.stringify({ gizli: true }));
  try {
    fs.symlinkSync(outside, path.join(from, 'baglanti.json'), 'file');
  } catch {
    t.skip('bu sistemde sembolik bağlantı oluşturulamıyor');
    return;
  }
  try {
    const r = ingest({ dir, from });
    assert.equal(r.ingested.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'baglanti.json')), false);
  } finally {
    fs.rmSync(outside, { force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
});
