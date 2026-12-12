import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildBundle, verifyBundle, sha256, computeChain, zipStore, unzipStore } from '../../src/orl/evidence.mjs';

function sessionDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dora-ev-'));
  for (const [name, data] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  }
  return dir;
}

const session = { session_id: 'ob-test-1', tier: 'tier2', regulator: 'BDDK', license: { mode: 'trial' } };

test('kanıt: sha256 ve zincir deterministik', () => {
  assert.equal(sha256(Buffer.from('a')), sha256(Buffer.from('a')));
  assert.notEqual(sha256(Buffer.from('a')), sha256(Buffer.from('b')));
  const entries = [
    { path: 'evidence/a.json', bytes: 2, sha256: sha256(Buffer.from('{}')) },
    { path: 'evidence/b.json', bytes: 2, sha256: sha256(Buffer.from('[]')) },
  ];
  const chain = computeChain(entries);
  assert.equal(chain.length, 2);
  assert.notEqual(chain[0].chain, chain[1].chain);
  // deterministik: aynı girdi aynı zinciri üretir
  assert.deepEqual(
    computeChain(entries).map((x) => x.chain),
    chain.map((x) => x.chain),
  );
  // tek bayt değişince zincir değişir
  const changed = computeChain([{ ...entries[0], sha256: sha256(Buffer.from('[]')) }, entries[1]]);
  assert.notEqual(changed[0].chain, chain[0].chain);
});

test('kanıt: imzasız paket oluşturulur ve doğrulanır', () => {
  const dir = sessionDir({ 'a.json': { x: 1 }, 'b.json': { y: 2 } });
  const out = path.join(dir, 'bundle.zip');
  const res = buildBundle({ dir, session, outFile: out });
  assert.equal(res.files, 2);
  assert.equal(res.signed, false);
  const v = verifyBundle(out);
  assert.equal(v.ok, true, JSON.stringify(v.problems));
});

test('kanıt: imzalı paket geçerli', () => {
  const dir = sessionDir({ 'a.json': { x: 1 } });
  const keyFile = path.join(dir, 'key.pem');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const out = path.join(dir, 'bundle.zip');
  const res = buildBundle({ dir, session, outFile: out, keyFile });
  assert.equal(res.signed, true);
  const v = verifyBundle(out, publicKey.export({ type: 'spki', format: 'pem' }).toString());
  assert.equal(v.ok, true, JSON.stringify(v.problems));
  assert.equal(v.signature, 'geçerli');
});

test('kanıt: yanlış açık anahtar imzayı reddeder', () => {
  const dir = sessionDir({ 'a.json': { x: 1 } });
  const keyFile = path.join(dir, 'key.pem');
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const other = crypto.generateKeyPairSync('ed25519').publicKey;
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const out = path.join(dir, 'bundle.zip');
  buildBundle({ dir, session, outFile: out, keyFile });
  const v = verifyBundle(out, other.export({ type: 'spki', format: 'pem' }).toString());
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => p.includes('imza')));
});

test('kanıt: değiştirilmiş dosya içeriği yakalanır', () => {
  const dir = sessionDir({ 'a.json': { x: 1 }, 'b.json': { y: 2 } });
  const out = path.join(dir, 'bundle.zip');
  buildBundle({ dir, session, outFile: out });
  // paketteki b.json'u kurcalamak için yeniden yaz: aynı manifest, farklı içerik
  const buf = fs.readFileSync(out);
  const tampered = Buffer.from(buf);
  const needle = Buffer.from('"x": 1');
  const i = tampered.indexOf(needle);
  assert.ok(i > 0, 'içerik pakette bulunmalı');
  tampered[i + needle.length - 1] = 0x39; // 1 -> 9
  const bad = path.join(dir, 'bundle-bad.zip');
  fs.writeFileSync(bad, tampered);
  const v = verifyBundle(bad);
  assert.equal(v.ok, false);
  assert.ok(v.problems.some((p) => p.includes('değişmiş') || p.includes('zincir')), JSON.stringify(v.problems));
});

test('kanıt: lisans anahtarı pakete girmez', () => {
  const lic = { mode: 'commercial', token: 'GIZLI-LISANS-ANAHTARI', claims: { licensee: 'Banka' } };
  const dir = sessionDir({ 'session.json': { session_id: 'ob-test-1', license: lic }, 'a.json': { x: 1 } });
  const out = path.join(dir, 'bundle.zip');
  buildBundle({ dir, session: { ...session, license: lic }, outFile: out });
  const raw = fs.readFileSync(out);
  assert.equal(raw.includes(Buffer.from('GIZLI-LISANS-ANAHTARI')), false);
  const entry = unzipStore(raw).find((e) => e.name === 'evidence/session.json');
  const s = JSON.parse(entry.data.toString('utf8'));
  assert.equal(s.license.token_redacted, true);
  assert.equal(s.license.claims.licensee, 'Banka');
  assert.equal(verifyBundle(out).ok, true);
});

test('kanıt: eski imza bloğunun değiştirilmiş manifeste aktarılması reddedilir', () => {
  const dir = sessionDir({ 'a.json': { x: 1 } });
  const keyFile = path.join(dir, 'key.pem');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const origZip = path.join(dir, 'orig.zip');
  const orig = buildBundle({ dir, session, outFile: origZip, keyFile });

  // Dosya değiştirilir, hash ve zincir yeniden hesaplanır ama eski imza bloğu korunur
  const forgedData = Buffer.from(JSON.stringify({ x: 999 }), 'utf8');
  const forgedEntry = { path: 'evidence/a.json', bytes: forgedData.length, sha256: sha256(forgedData) };
  const forgedChain = computeChain([forgedEntry]);
  const forgedManifest = {
    ...orig.manifest,
    files: forgedChain,
    chain_head: forgedChain[0].chain,
    // orig.manifest.signature bilerek olduğu gibi bırakılır
  };
  const forgedZip = path.join(dir, 'forged.zip');
  fs.writeFileSync(
    forgedZip,
    zipStore([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(forgedManifest, null, 2), 'utf8') },
      { name: 'evidence/a.json', data: forgedData },
    ]),
  );
  const v = verifyBundle(forgedZip, pubPem);
  assert.equal(v.ok, false);
  assert.equal(v.signature, 'geçersiz');
  assert.ok(v.problems.some((p) => p.includes('imza yükü manifest ile uyuşmuyor')));
});

test('kanıt: girdi sınırı ve bozuk boyut unzipStore tarafından reddedilir', () => {
  const good = zipStore([{ name: 'a.txt', data: Buffer.from('merhaba', 'utf8') }]);
  const manyEntries = Buffer.from(good);
  manyEntries.writeUInt16LE(5001, manyEntries.length - 12); // EOCD total entries > MAX_UNZIP_ENTRIES
  assert.throws(() => unzipStore(manyEntries), /girdi sınırı/);
});
