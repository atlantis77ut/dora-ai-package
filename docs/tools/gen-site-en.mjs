#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// İngilizce sayfaları ve rehber sayfalarını (TR + EN) site/ altına üretir:
//   site/en/index.html, site/en/privacy.html   ← site/index.html ve kvkk.html + site.js EN sözlüğü
//   site/<tr-slug>.html, site/en/<en-slug>.html ← docs/tools/site-content.mjs
// Üretilen dosyalar depoya girer; TR kaynak ya da EN sözlüğü değişince yeniden çalıştırın.
//
// Kullanım: node docs/tools/gen-site-en.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, SOURCES, UPDATED } from './site-content.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '../../site');
const ORIGIN = 'https://kontratbank.com';
const read = (p) => fs.readFileSync(path.join(SITE, p), 'utf8');
const write = (p, s) => {
  fs.mkdirSync(path.dirname(path.join(SITE, p)), { recursive: true });
  fs.writeFileSync(path.join(SITE, p), s, 'utf8');
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Adres haritası (TR ↔ EN). worker.mjs'teki SITE_PAGES ile aynı olmalı. ──
export const PAIRS = [
  { tr: '/', en: '/en/' },
  { tr: '/kvkk', en: '/en/privacy' },
  ...PAGES.map((p) => ({ tr: '/' + p.tr.slug, en: '/en/' + p.en.slug })),
];
const trToEn = Object.fromEntries(PAIRS.map((p) => [p.tr, p.en]));

// ── EN sözlüğü (site.js içindeki const EN = {...}) ──
const js = read('site.js');
const m = js.match(/const EN = (\{[\s\S]*?\n  \});/);
if (!m) throw new Error('site.js içinde EN sözlüğü bulunamadı');
const EN = new Function('return ' + m[1])();

const hreflangBlock = (trPath, enPath) =>
  `<link rel="alternate" hreflang="tr" href="${ORIGIN}${trPath}">\n` +
  `<link rel="alternate" hreflang="en" href="${ORIGIN}${enPath}">\n` +
  `<link rel="alternate" hreflang="x-default" href="${ORIGIN}${trPath}">`;

let untranslated = 0;
function translateBody(html) {
  return html.replace(/<([a-z0-9]+)((?:\s[^>]*?)?)\sdata-i18n="([^"]+)"([^>]*)>([^<]*)<\/\1>/g, (all, tag, a1, key, a2, inner) => {
    if (!(key in EN)) { untranslated++; return all; }
    return `<${tag}${a1} data-i18n="${key}"${a2}>${esc(EN[key]).replace(/&quot;/g, '"')}</${tag}>`;
  });
}

const ARIA = {
  'Ana menü': 'Main menu',
  'Mobil alt menü': 'Mobile bottom menu',
  'Açık temaya geç': 'Switch to light theme',
  'Dil seçimi': 'Language',
};

function rewriteLinks(html) {
  return html
    .replace(/href="([^"]*)"/g, (all, h) => {
      if (trToEn[h]) return `href="${trToEn[h]}"`;
      if (h.startsWith('/#')) return `href="/en/${h.slice(1)}"`;
      if (h.startsWith('/api/public/sample-report.pdf') && !h.includes('lang=')) return `href="${h}?lang=en"`;
      return all;
    })
    .replace(/aria-label="([^"]*)"/g, (all, v) => (ARIA[v] ? `aria-label="${ARIA[v]}"` : all));
}

function enSwitch(trPath, enPath) {
  return '      <div class="lang-switch" role="group" aria-label="Language">\n' +
    `        <a class="lang-opt" href="${trPath}" hreflang="tr" lang="tr">TR</a>\n` +
    `        <a class="lang-opt active" href="${enPath}" hreflang="en" lang="en" aria-current="true">EN</a>\n` +
    '      </div>';
}

const IMG = {
  tr: { url: ORIGIN + '/site/og-kontratbank-tr.png', alt: 'KontratBank DORA AI — DORA &amp; BDDK Uyum Platformu' },
  en: { url: ORIGIN + '/site/og-kontratbank-en.png', alt: 'KontratBank DORA AI — DORA &amp; BDDK Compliance Platform' },
};

function setMeta(html, { title, desc, ogTitle, ogDesc, twTitle, twDesc, url, jsonld }) {
  let h = html;
  const sub = (re, to) => { if (!re.test(h)) throw new Error('meta bulunamadı: ' + re); h = h.replace(re, to); };
  sub(/<title>.*?<\/title>/s, `<title>${esc(title)}</title>`);
  sub(/(<meta name="description" content=")[^"]*(")/, (a, p, q) => p + esc(desc) + q);
  sub(/(<link rel="canonical" href=")[^"]*(")/, (a, p, q) => p + url + q);
  sub(/(<meta property="og:url" content=")[^"]*(")/, (a, p, q) => p + url + q);
  sub(/<meta property="og:locale" content="tr_TR">/, '<meta property="og:locale" content="en_US">');
  h = h.replace(/\n<meta property="og:locale:alternate" content="en_US">/, '\n<meta property="og:locale:alternate" content="tr_TR">');
  sub(/(<meta property="og:title" content=")[^"]*(")/, (a, p, q) => p + esc(ogTitle) + q);
  sub(/(<meta property="og:description" content=")[^"]*(")/, (a, p, q) => p + esc(ogDesc) + q);
  if (twTitle) sub(/(<meta name="twitter:title" content=")[^"]*(")/, (a, p, q) => p + esc(twTitle) + q);
  if (twDesc) sub(/(<meta name="twitter:description" content=")[^"]*(")/, (a, p, q) => p + esc(twDesc) + q);
  sub(/(<meta property="og:image" content=")[^"]*(")/, (a, p, q) => p + IMG.en.url + q);
  sub(/(<meta name="twitter:image" content=")[^"]*(")/, (a, p, q) => p + IMG.en.url + q);
  sub(/(<meta property="og:image:alt" content=")[^"]*(")/, (a, p, q) => p + IMG.en.alt + q);
  sub(/(<meta name="twitter:image:alt" content=")[^"]*(")/, (a, p, q) => p + IMG.en.alt + q);
  if (jsonld) h = h.replace(/(<script type="application\/ld\+json">\n)[\s\S]*?(\n<\/script>)/, (a, p, q) => p + JSON.stringify(jsonld) + q);
  return h;
}

// ── 1) /en/ ana sayfa ──
{
  let h = read('index.html');
  h = translateBody(h);
  // Terminal örneğindeki sabit CLI çıktısı (data-i18n taşımaz)
  for (const [from, to] of [
    ['✓ Tüm katalog şemaya uyuyor', '✓ All catalogs match the schema'],
    ['14 dosya · 15 şema', '14 files · 15 schemas'],
    ['Kanıt paketi hazır:', 'Evidence pack ready:'],
    ['✓ PAKET GEÇERLİ</span> — içerik ve zincir tutarlı', '✓ PACK VALID</span> — content and chain are consistent'],
  ]) {
    if (!h.includes(from)) throw new Error('terminal satırı bulunamadı: ' + from);
    h = h.replace(from, to);
  }
  h = h.replace('<html lang="tr"', '<html lang="en"');
  h = rewriteLinks(h);
  h = h.replace(/      <div class="lang-switch"[\s\S]*?\n      <\/div>/, enSwitch('/', '/en/'));
  const ld = JSON.parse(h.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1]);
  ld.url = ORIGIN + '/en/';
  ld.inLanguage = 'en';
  ld.image = IMG.en.url;
  ld.description = 'DORA (Digital Operational Resilience Act) and BDDK compliance, incident reporting, third-party risk and evidence management platform for financial institutions.';
  ld.offers.description = '30-day free institutional trial workspace';
  ld.publisher.url = ORIGIN + '/en/';
  h = setMeta(h, {
    title: 'KontratBank DORA AI — DORA & BDDK Compliance Platform',
    desc: 'Executable DORA and BDDK compliance for banks and payment institutions: 28 articles, 24 processes, 36 controls, signed evidence chain. 30-day free trial.',
    ogTitle: 'KontratBank DORA AI — Executable DORA & BDDK Compliance Platform',
    ogDesc: 'DORA compliance that doesn’t stay on paper: 28 articles, 24 processes, 36 controls, 4-hour incident notification and an Ed25519-signed evidence pack.',
    twTitle: 'KontratBank DORA AI — DORA & BDDK Compliance Platform',
    twDesc: '28 DORA articles, 24 processes, 36 controls and an Ed25519 evidence chain for financial institutions. 30-day free trial.',
    url: ORIGIN + '/en/',
    jsonld: ld,
  });
  write('en/index.html', banner(h));
}

// ── 2) /en/privacy ──
{
  let h = read('kvkk.html');
  h = translateBody(h);
  h = h.replace('<html lang="tr"', '<html lang="en"');
  h = rewriteLinks(h);
  h = h.replace(/      <div class="lang-switch"[\s\S]*?\n      <\/div>/, enSwitch('/kvkk', '/en/privacy'));
  h = setMeta(h, {
    title: 'Privacy Notice (KVKK) and Privacy Policy — KontratBank DORA AI',
    desc: 'Privacy notice under Turkish Law No. 6698 (KVKK), data security, cookies and privacy policy of the KontratBank DORA AI platform.',
    ogTitle: 'Privacy Notice (KVKK) and Privacy Policy — KontratBank DORA AI',
    ogDesc: 'Privacy notice under Turkish Law No. 6698 (KVKK), data security, cookies and privacy policy of the KontratBank DORA AI platform.',
    url: ORIGIN + '/en/privacy',
  });
  write('en/privacy.html', banner(h));
}

// ── 3) rehber sayfaları ──
const L = {
  tr: {
    lang: 'tr', locale: 'tr_TR', home: '/', homeLabel: 'Ana sayfa', guides: 'Rehberler', priv: 'KVKK', privPath: '/kvkk',
    menu: 'Ana menü', skip: 'İçeriğe geç', login: 'Giriş', trial: 'Ücretsiz Dene', theme: 'Açık temaya geç', langLabel: 'Dil seçimi',
    footTrial: 'Ücretsiz dene', footPriv: 'KVKK & Gizlilik', copy: '© 2026 KontratBank / ustauretim · AGPL-3.0 (çekirdek)',
    updated: 'Son güncelleme', related: 'Diğer rehberler', cta: 'DORA hazırlığınızı 2 dakikada ölçün', ctaBtn: 'Ücretsiz hesap oluştur (30 gün)',
    ctaP: 'Hazırlık testi ana sayfada; hesap açmadan çözülür.', quiz: 'Hazırlık testine git',
  },
  en: {
    lang: 'en', locale: 'en_US', home: '/en/', homeLabel: 'Home', guides: 'Guides', priv: 'Privacy', privPath: '/en/privacy',
    menu: 'Main menu', skip: 'Skip to content', login: 'Sign in', trial: 'Start free trial', theme: 'Switch to light theme', langLabel: 'Language',
    footTrial: 'Start free trial', footPriv: 'Privacy', copy: '© 2026 KontratBank / ustauretim · AGPL-3.0 (core)',
    updated: 'Last updated', related: 'More guides', cta: 'Measure your DORA readiness in 2 minutes', ctaBtn: 'Create free account (30 days)',
    ctaP: 'The readiness quiz is on the home page and needs no account.', quiz: 'Go to the readiness quiz',
  },
};

const THEME_BTN = (label) => `      <button type="button" class="icon-btn" id="themeToggle" aria-label="${label}">
        <svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4"></circle>
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>
        </svg>
        <svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>
      </button>`;

function banner(html) {
  return html.replace('<!doctype html>', '<!doctype html>\n<!-- Otomatik üretildi: docs/tools/gen-site-en.mjs — elle düzenlemeyin, kaynağı değiştirip yeniden üretin -->');
}

function renderGuide(page, lang) {
  const c = page[lang];
  const o = lang === 'tr' ? 'en' : 'tr';
  const t = L[lang];
  const pathOf = (p, lg) => (lg === 'tr' ? '/' : '/en/') + p[lg].slug;
  const url = ORIGIN + pathOf(page, lang);
  const trPath = pathOf(page, 'tr');
  const enPath = pathOf(page, 'en');
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline: c.h1,
        description: c.desc,
        inLanguage: lang,
        image: IMG[lang].url,
        datePublished: page.published ?? UPDATED,
        dateModified: UPDATED,
        mainEntityOfPage: url,
        author: { '@type': 'Organization', name: 'KontratBank / ustauretim', url: ORIGIN + '/' },
        publisher: { '@type': 'Organization', name: 'KontratBank / ustauretim', url: ORIGIN + '/' },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: t.homeLabel, item: ORIGIN + t.home },
          { '@type': 'ListItem', position: 2, name: c.h1, item: url },
        ],
      },
    ],
  };
  const scenarios = {
    incident: {
      tr: 'Ödeme hizmeti kesildiğinde ilk tespit saatini, etkilenen işlemleri ve hizmetin geri döndüğü zamanı ayrı kaydedin. Sağlayıcının olay kaydını kendi zaman çizelgenizle karşılaştırın.',
      en: 'When a payment service fails, record the detection time, affected transactions and recovery time separately. Compare your timeline with the provider’s incident log.',
      target: 'thirdparty',
    },
    thirdparty: {
      tr: 'İki ayrı ödeme sağlayıcısının aynı bulut bölgesine bağlı olduğunu düşünün. Bölge devre dışı kaldığında yedek sağlayıcıya geçişi test edin. Testte kesintiyi kimin kaydedeceğini ve bildirim kararını kimin vereceğini belirleyin.',
      en: 'Suppose both payment providers rely on the same cloud region. Test whether you can switch providers during a regional outage. Identify who logs the disruption and who decides whether to report it.',
      target: 'incident',
    },
    turkey: {
      tr: 'Türkiye’deki bir sağlayıcı bir AB bankasına hizmet veriyorsa önce sözleşmenin taraflarını ve hizmeti alan tüzel kişiyi belirleyin. Bankanın talep ettiği kanıtları, sağlayıcının kendi yükümlülüklerinden ayrı bir sütunda takip edin.',
      en: 'When a Turkish provider serves an EU bank, identify the contracting parties and the legal entity using the service. Track evidence requested by the bank separately from the provider’s own obligations.',
      target: 'thirdparty',
    },
  };
  const example = scenarios[page.id];
  const next = PAGES.find((p) => p.id === example?.target);
  const body = c.sections.map((s, index) => {
    let out = `    <h2>${esc(s.h)}</h2>\n`;
    for (const p of s.p ?? []) out += `    <p>${esc(p)}</p>\n`;
    if (s.ul) out += '    <ul>\n' + s.ul.map((x) => `      <li>${esc(x)}</li>\n`).join('') + '    </ul>\n';
    if (index === 0 && next) {
      out += `    <h2>${lang === 'tr' ? 'Uygulama örneği' : 'Worked example'}</h2>\n`;
      out += `    <p>${esc(example[lang])} <a href="${pathOf(next, lang)}">${esc(next[lang].h1)}</a></p>\n`;
    }
    return out;
  }).join('');
  const sources = c.sourceKeys.map((k) => `      <li><a href="${SOURCES[k].url}" rel="noopener">${esc(SOURCES[k].label)}</a></li>\n`).join('');
  const related = PAGES.filter((p) => p.id !== page.id)
    .map((p) => `      <li><a href="${pathOf(p, lang)}">${esc(p[lang].h1)}</a></li>\n`).join('');
  const sw = (lang === 'tr'
    ? `        <a class="lang-opt active" href="${trPath}" hreflang="tr" lang="tr" aria-current="true">TR</a>\n        <a class="lang-opt" href="${enPath}" hreflang="en" lang="en">EN</a>\n`
    : `        <a class="lang-opt" href="${trPath}" hreflang="tr" lang="tr">TR</a>\n        <a class="lang-opt active" href="${enPath}" hreflang="en" lang="en" aria-current="true">EN</a>\n`);
  return `<!doctype html>
<!-- Otomatik üretildi: docs/tools/gen-site-en.mjs (kaynak: docs/tools/site-content.mjs) — elle düzenlemeyin -->
<html lang="${t.lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(c.title)}</title>
<meta name="description" content="${esc(c.desc)}">
<meta name="robots" content="index,follow">
<link rel="canonical" href="${url}">
${hreflangBlock(trPath, enPath)}
<meta property="og:site_name" content="KontratBank DORA AI">
<meta property="og:locale" content="${t.locale}">
<meta property="og:locale:alternate" content="${L[o].locale}">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(c.title)}">
<meta property="og:description" content="${esc(c.desc)}">
<meta property="og:type" content="article">
<meta property="og:image" content="${IMG[lang].url}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="${IMG[lang].alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(c.title)}">
<meta name="twitter:description" content="${esc(c.desc)}">
<meta name="twitter:image" content="${IMG[lang].url}">
<meta name="twitter:image:alt" content="${IMG[lang].alt}">
<script type="application/ld+json">
${JSON.stringify(ld)}
</script>
<link rel="icon" type="image/svg+xml" href="/site/favicon.svg">
<meta name="theme-color" content="#0b1020">
<link rel="stylesheet" href="/site/site.css">
</head>
<body>
<a class="skip-link" href="#main">${t.skip}</a>

<header class="site">
  <div class="inner">
    <a class="brand" href="${t.home}">
      <span class="brand-mark" aria-hidden="true">K</span>
      <span>KontratBank</span>
    </a>

    <nav class="desktop-nav" aria-label="${t.menu}">
      <a href="${t.home}">${t.homeLabel}</a>
      <a href="${t.home}#rehber" class="active">${t.guides}</a>
      <a href="${t.privPath}">${t.priv}</a>
    </nav>

    <div class="header-actions">
      <a class="hdr-btn hide-xs" href="/app/#giris">${t.login}</a>
      <a class="hdr-btn primary hide-xs" href="/app/#kayit">${t.trial}</a>
${THEME_BTN(t.theme)}
      <div class="lang-switch" role="group" aria-label="${t.langLabel}">
${sw}      </div>
    </div>
  </div>
</header>

<main class="container" id="main" style="max-width:860px">
  <div class="doc-card">
    <p class="note"><a href="${t.home}">${t.homeLabel}</a> › <a href="${t.home}#rehber">${t.guides}</a></p>
    <h1>${esc(c.h1)}</h1>
    <p>${esc(c.lead)}</p>
    <p class="note">${t.updated}: ${UPDATED}</p>

${body}
    <p class="note">${esc(c.note)}</p>

    <h2>${esc(c.sourcesH)}</h2>
    <ul>
${sources}    </ul>

    <h2>${t.related}</h2>
    <ul>
${related}    </ul>

    <h2>${t.cta}</h2>
    <p>${t.ctaP}</p>
    <p><a class="btn primary" href="/app/#kayit">${t.ctaBtn}</a> <a class="btn" href="${t.home}#hazirlik">${t.quiz}</a></p>
  </div>
</main>

<footer class="site-footer">
  <div class="container row">
    <div>${t.copy}</div>
    <div>
      <a href="${t.home}">${t.homeLabel}</a> ·
      <a href="/app/#kayit">${t.footTrial}</a> ·
      <a href="/app/#giris">${t.login}</a> ·
      <a href="${t.privPath}">${t.footPriv}</a>
    </div>
  </div>
</footer>

<script src="/site/site.js" defer></script>
</body>
</html>
`;
}

for (const p of PAGES) {
  write(p.tr.slug + '.html', renderGuide(p, 'tr'));
  write('en/' + p.en.slug + '.html', renderGuide(p, 'en'));
}

// ── Uzunluk ve tutarlılık denetimi ──
let bad = 0;
for (const p of PAGES) for (const lg of ['tr', 'en']) {
  const c = p[lg];
  if (c.title.length > 65) { console.error('başlık > 65:', c.slug, c.title.length); bad++; }
  if (c.desc.length > 155) { console.error('açıklama > 155:', c.slug, c.desc.length); bad++; }
}
for (const [n, v] of [['en/index title', 'KontratBank DORA AI — DORA & BDDK Compliance Platform']]) if (v.length > 65) bad++;
console.log(`✔ ${2 + PAGES.length * 2} sayfa üretildi; çevrilemeyen i18n düğümü: ${untranslated}`);
if (bad) process.exit(1);
