(() => {
  const root = document.documentElement;

  // ── Tema (koyu varsayılan, açık/koyu kalıcı) ──────────────────────
  const savedTheme = (() => {
    try { return localStorage.getItem('kb_theme'); } catch { return null; }
  })();
  root.dataset.theme = savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'dark';

  const themeBtn = document.getElementById('themeToggle');
  function syncThemeBtn() {
    if (!themeBtn) return;
    const isDark = root.dataset.theme !== 'light';
    const isEn = root.lang === 'en';
    const label = isEn
      ? (isDark ? 'Switch to light theme' : 'Switch to dark theme')
      : (isDark ? 'Açık temaya geç' : 'Koyu temaya geç');
    themeBtn.setAttribute('aria-label', label);
    themeBtn.setAttribute('title', label);
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      try { localStorage.setItem('kb_theme', next); } catch {}
      syncThemeBtn();
    });
  }

  // ── Dil Değiştirici (TR | EN) ─────────────────────────────────────
  const EN = {
    'nav.overview': 'Overview',
    'nav.what': 'Why',
    'nav.phases': '6 Phases',
    'nav.evidence': 'Evidence',
    'nav.license': 'License',
    'nav.kvkk': 'Privacy',
    'hdr.login': 'Sign in',
    'hdr.trial': 'Free Trial',
    'strip.title': 'DORA & BDDK Compliance Platform',
    'strip.cta': 'Start 30-day free trial →',
    'card1.title': '28 DORA articles, 24 processes and 36 controls in one executable framework',
    'card1.meta': 'ORL Lifecycle · C1–C6',
    'card1.badge': 'Gate Verified',
    'card2.title': '4-hour initial incident reporting, BDDK classification and timeline workflow',
    'card2.meta': 'Incident & Risk Ops',
    'card2.badge': 'Real-Time',
    'card3.title': 'Hash-chained and Ed25519-signed audit evidence bundle in a single file',
    'card3.meta': 'Audit-Ready Output',
    'card3.badge': 'Ed25519',
    't.dora': 'DORA',
    't.doraVal': '28/28 articles',
    't.proc': 'Processes',
    't.ctrl': 'Controls',
    't.roles': 'Agent Roles',
    't.schema': 'JSON Schemas',
    't.phases': 'ORL Phases',
    't.trial': 'Trial',
    't.trialVal': '30 days free',
    'hero.h1': 'Executable DORA compliance — not static paperwork',
    'hero.sub': 'Open source for financial institutions · AGPL-3.0',
    'hero.lead': '28 obligation articles mapped to 24 processes and 36 controls. Every control has an evidence specification, every phase has a release gate. If a criterion fails, the tool stops — “box-ticking” is blocked technically.',
    'hero.cta1': 'Create free account (30 days)',
    'hero.cta2': 'Sign in',
    'nedir.h2': 'Where compliance breaks down',
    'nedir.sub': 'DORA programs stall at the same three failure points. KontratBank DORA AI solves all three in one place.',
    'nedir.c1h': 'Processes stay in documents',
    'nedir.c1p': 'Risk framework in Word, incidents in Excel, evidence in email. When auditors ask for proof, nothing connects.',
    'nedir.c2h': 'Deadlines slip',
    'nedir.c2p': 'Who owns the 4-hour initial notification and when the clock starts is rarely codified.',
    'nedir.c3h': 'Undefined agent authority',
    'nedir.c3p': 'Which decisions AI agents can make and where human sign-off is mandatory stays ambiguous.',
    'nasil.h2': 'Six phases, each with an enforceable gate',
    'nasil.sub': 'Onboarding progresses through the ORL lifecycle. Executable criteria are evaluated at the end of every phase; on failure, the tool exits with code 2 and blocks the next phase.',
    'p.c1': 'Critical business services',
    'p.c2': 'Impact tolerances',
    'p.c3': 'Resource mapping',
    'p.c4': 'Scenario testing',
    'p.c5': 'Self-assessment',
    'p.c6': 'Transition to operations',
    'kanit.h2': 'Evidence chain in a single bundle',
    'kanit.sub': 'All session artifacts are sealed with a SHA-256 hash chain and Ed25519 signature. Auditors verify with one file; a single byte change invalidates the bundle.',
    'kanit.note': 'Zero npm dependencies for CLI setup. Runs air-gapped with a standalone dashboard.',
    'fiyat.h2': 'Licensing',
    'fiyat.sub': 'Core is AGPL-3.0: free for inspection, evaluation and internal use. Proprietary embedding, commercial SaaS and 24/7 support are covered under a commercial license.',
    'fiyat.note': 'For commercial licensing and pilots, contact',
    'band.h2': 'First step: launch your isolated 30-day institution workspace.',
    'band.sub': 'No installation required. Spin up an isolated DORA workspace for your institution in seconds.',
    'band.cta1': 'Create free account',
    'band.cta2': 'Sign in',
    'foot.copy': '© 2026 KontratBank / ustauretim · AGPL-3.0 (core)',
    'foot.trial': 'Free trial',
    'foot.login': 'Sign in',
    'foot.kvkk': 'Privacy & KVKK',
    'foot.home': 'Home',
    'mob.overview': 'Overview',
    'mob.phases': '6 Phases',
    'mob.evidence': 'Evidence',
    'mob.kvkk': 'Privacy',
    'mob.login': 'Sign in',
    'mob.trial': 'Free',
    'kvkk.h1': 'KVKK Disclosure & Privacy Policy',
    'kvkk.updated': 'Last updated: December 2026 · Domain:',
  };

  // İlk yüklemede Türkçe varsayılan metinleri sakla
  const TR = {};
  const i18nNodes = Array.from(document.querySelectorAll('[data-i18n]'));
  for (const el of i18nNodes) {
    TR[el.dataset.i18n] = el.textContent;
  }

  const langBtns = Array.from(document.querySelectorAll('.lang-opt[data-lang]'));

  function applyLang(lang) {
    const code = lang === 'en' ? 'en' : 'tr';
    root.lang = code;
    for (const el of i18nNodes) {
      const key = el.dataset.i18n;
      const val = code === 'en' ? EN[key] : TR[key];
      if (val !== undefined) el.textContent = val;
    }
    for (const b of langBtns) {
      const on = b.dataset.lang === code;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    syncThemeBtn();
  }

  const urlLang = new URLSearchParams(location.search).get('lang');
  const savedLang = (() => {
    try { return localStorage.getItem('kb_lang'); } catch { return null; }
  })();
  applyLang(urlLang || savedLang || 'tr');

  for (const b of langBtns) {
    b.addEventListener('click', () => {
      const next = b.dataset.lang === 'en' ? 'en' : 'tr';
      try { localStorage.setItem('kb_lang', next); } catch {}
      applyLang(next);
    });
  }

  // ── Aktif bölüm vurgusu (üst + mobil alt menü) ────────────────────
  const navLinks = Array.from(document.querySelectorAll('nav.desktop-nav a[href^="#"], nav.cmc-bottom-nav a[href^="#"]'));
  function setActiveHash(hash) {
    const target = hash || '#ozet';
    for (const a of navLinks) {
      a.classList.toggle('active', a.getAttribute('href') === target);
    }
  }
  if (navLinks.length) {
    setActiveHash(location.hash || '#ozet');
    window.addEventListener('hashchange', () => setActiveHash(location.hash));
  }
})();
