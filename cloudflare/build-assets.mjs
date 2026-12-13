#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Cloudflare Workers dağıtımı için statik varlıkları (app/, dashboard/, site/)
// ve YAML kataloglarını (catalogs.generated.mjs) derler.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '../onboarding/cli/src/orl/yaml.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PUB = path.join(HERE, 'public');

function readYaml(rel) {
  return parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

const procDir = path.join(ROOT, 'data/processes');
const processes = fs
  .readdirSync(procDir)
  .filter((f) => f.endsWith('.yaml'))
  .sort()
  .flatMap((f) => readYaml('data/processes/' + f).processes ?? []);

const controls = readYaml('data/controls/controls-catalog.yaml').controls ?? [];
const roles = readYaml('data/roles/roles-catalog.yaml').roles ?? [];
const terms = readYaml('data/glossary/glossary-full.yaml').terms ?? [];
const articles = readYaml('data/mapping/dora-articles.yaml').articles ?? [];
const orlMapping = readYaml('data/orl-integration/agent-to-orl-mapping.yaml');
const lifecycle = readYaml('onboarding/orl-lifecycle.yaml');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'onboarding/cli/package.json'), 'utf8'));
const publicKeyPem = fs.existsSync(path.join(ROOT, 'onboarding/license/public-key.pem'))
  ? fs.readFileSync(path.join(ROOT, 'onboarding/license/public-key.pem'), 'utf8')
  : '';

const bundle = {
  version: pkg.version,
  publicKeyPem,
  counts: {
    processes: processes.length,
    controls: controls.length,
    roles: roles.length,
    terms: terms.length,
  },
  catalogs: { processes, controls, roles, terms, articles },
  orlMapping,
  lifecycle,
};

fs.writeFileSync(
  path.join(HERE, 'catalogs.generated.mjs'),
  `// Otomatik üretildi — cloudflare/build-assets.mjs\nexport const BUNDLE = ${JSON.stringify(bundle)};\n`,
  'utf8',
);

// Statik dosyaları cloudflare/public/ altına kopyala
const ALLOWED_EXT = new Set(['.html', '.css', '.js', '.json', '.png', '.svg', '.ico']);
fs.rmSync(PUB, { recursive: true, force: true });
for (const area of ['app', 'dashboard', 'site']) {
  const srcDir = path.join(ROOT, area);
  if (!fs.existsSync(srcDir)) continue;
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name.startsWith('_') || e.name === 'package.json') continue;
      const full = path.join(d, e.name);
      const nextRel = path.join(rel, e.name);
      if (e.isDirectory()) {
        walk(full, nextRel);
      } else if (ALLOWED_EXT.has(path.extname(e.name).toLowerCase())) {
        const dest = path.join(PUB, area, nextRel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(full, dest);
      }
    }
  };
  walk(srcDir, '');
}

console.log(`✔ catalogs.generated.mjs ve cloudflare/public/ hazır (${processes.length} süreç, ${controls.length} kontrol, ${roles.length} rol, ${terms.length} terim)`);
