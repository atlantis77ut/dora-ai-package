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
    'hero.eyebrow': 'Open source · DORA · financial institutions',
    'hero.h1a': 'DORA compliance that doesn’t stay on paper —',
    'hero.h1b': 'executable',
    'hero.h1c': 'framework.',
    'hero.lead': '28 obligation articles mapped to 24 processes and 36 controls. Every control has an evidence specification, every phase has a release gate. If a criterion fails, the tool stops — “box-ticking” is blocked technically.',
    'hero.cta1': 'Create free account (30 days)',
    'hero.pdf': 'Sample Board Report (PDF)',
    'hero.cta2': 'Sign in',
    'quiz.h2': '2-Minute DORA & BDDK Readiness Score',
    'quiz.sub': 'No signup required. Answer 8 questions to see your readiness score and top compliance gaps instantly.',
    'quiz.start': 'Select answers above',
    'quiz.cta1': 'Open 30-day workspace →',
    'quiz.cta2': 'Sample PDF Report',
    's.dora': 'DORA articles',
    's.proc': 'Processes',
    's.ctrl': 'Controls',
    's.roles': 'Agent roles',
    's.schema': 'JSON schemas',
    's.phases': 'ORL phases',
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
    'kvkk.h2_1': '1. Data Controller',
    'kvkk.p1': 'Under Law No. 6698 on the Protection of Personal Data (KVKK) and applicable privacy regulations, your personal data is processed within the scope of the DORA AI compliance platform operated on kontratbank.com for the purposes and legal bases stated below. Contact: iletisim@ustauretim.com.',
    'kvkk.h2_2': '2. Personal Data Processed',
    'kvkk.l2_1': 'Identity & Contact: Full name, corporate email address, institution name.',
    'kvkk.l2_2': 'Account & Security: Password hash (PBKDF2-SHA256, never stored in plaintext), two-factor authentication (TOTP) status, session and audit trail logs, IP address.',
    'kvkk.l2_3': 'Institutional Compliance Data: DORA compliance, asset, contract, and incident records entered into your institution’s isolated tenant workspace.',
    'kvkk.h2_3': '3. Processing Purposes & Legal Basis',
    'kvkk.p3': 'Data is processed to create platform accounts, provide isolated institutional workspaces, and fulfill information security and audit trail obligations under KVKK Art. 5/2-(c), 5/2-(ç), and 5/2-(f).',
    'kvkk.h2_4': '4. Security, Cookies & Data Isolation',
    'kvkk.l4_1': 'Tenant Isolation: Each institution’s data is isolated by a unique tenant identifier and never shared with other tenants.',
    'kvkk.l4_2': 'Encryption: All traffic is encrypted via TLS 1.2/1.3 (HSTS); integration secrets are encrypted with AES-256-GCM.',
    'kvkk.l4_3': 'Cookies: Only strictly necessary HttpOnly; Secure cookies are used for session and security; no third-party advertising trackers are placed.',
    'kvkk.l4_4': 'Bot Protection: Cloudflare Turnstile is used on the registration form to prevent abuse.',
    'kvkk.h2_5': '5. Your Rights (KVKK Art. 11)',
    'kvkk.p5': 'To request access, correction, or deletion of your personal data, please contact iletisim@ustauretim.com.',
    'nav.guides': 'Guides',
    'a11y.skip': 'Skip to content',
    'guides.h2': 'DORA and BDDK guides',
    'guides.sub': 'Short summaries based on the official texts; not legal advice.',
    'guides.1t': 'DORA major ICT incident reporting',
    'guides.1p': 'The three reports and their time limits: 4 hours, 72 hours, one month.',
    'guides.2t': 'Register of information and third-party risk',
    'guides.2p': 'DORA Articles 28–30: the register, yearly reporting and key contract provisions.',
    'guides.3t': 'DORA and BDDK for institutions in Türkiye',
    'guides.3p': 'How the DORA baseline and local rules are combined: the stricter rule wins.',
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
    document.querySelectorAll('a[href^="/api/public/sample-report.pdf"]').forEach((a) => {
      a.setAttribute('href', code === 'en' ? '/api/public/sample-report.pdf?lang=en' : '/api/public/sample-report.pdf');
    });
    if (typeof renderQuiz === 'function') renderQuiz();
    window.dispatchEvent(new CustomEvent('kb-lang-change', { detail: { lang: code } }));
  }

  // ── 2 Dakikalık DORA & BDDK Hazırlık Testi ────────────────────────
  const QUIZ_ITEMS = [
    { id: 'svc', tr: 'Kritik iş hizmetleri ve kesinti toleransları (MTD/RTO) yazılı ve onaylı mı?', en: 'Are critical business services and impact tolerances (MTD/RTO) formally approved?', gapTr: 'C1–C2 Hizmet & Tolerans Haritası', gapEn: 'C1–C2 Service & Tolerance Map' },
    { id: 'inc', tr: 'Büyük olaylarda 4 saatlik ilk bildirim akışı ve sorumlusu tanımlı mı?', en: 'Is the 4-hour initial incident reporting workflow and owner defined?', gapTr: '4 Saat Olay Bildirim Akışı', gapEn: '4-Hour Incident Reporting' },
    { id: 'roi', tr: 'Kritik ICT tedarikçileri ve alt yüklenicileri tek kayıt defterinde (RoI) izleniyor mu?', en: 'Are critical ICT third-party providers tracked in a Register of Information (RoI)?', gapTr: 'ICT Üçüncü Taraf Kayıt Defteri (RoI)', gapEn: 'ICT Register of Information (RoI)' },
    { id: 'tst', tr: 'Yıllık senaryo ve felaket kurtarma testleri kanıtlanabilir kayıtlarla yapılıyor mu?', en: 'Are annual resilience scenario tests run with verifiable records?', gapTr: 'C4 Senaryo & Dayanıklılık Testleri', gapEn: 'C4 Scenario & Resilience Tests' },
    { id: 'evd', tr: 'Denetim kanıtları değiştirilemez (hash zinciri / imzalı) formatta saklanıyor mu?', en: 'Is audit evidence sealed in a tamper-evident (hash-chained / signed) format?', gapTr: 'Ed25519 İmzalı Kanıt Zinciri', gapEn: 'Ed25519 Signed Evidence Chain' },
    { id: 'fou', tr: 'Kritik onaylarda iki kişili onay (four-eyes) ve 3. savunma hattı ayrımı uygulanıyor mu?', en: 'Are two-person approvals (four-eyes) and 3rd-line audit separation enforced?', gapTr: 'İki Kişili Onay & 3. Savunma Hattı', gapEn: 'Four-Eyes & 3rd-Line Separation' },
    { id: 'bdd', tr: 'DORA maddeleri ile BDDK BGYS / KVKK kontrolleri çapraz eşleştirilmiş mi?', en: 'Are DORA articles cross-mapped to local regulator (BDDK / KVKK) controls?', gapTr: 'DORA ↔ BDDK Çapraz Eşleştirme', gapEn: 'DORA ↔ Regulator Cross-Walk' },
    { id: 'agt', tr: 'AI ajanları veya otomasyonların yetki sınırları ve insan onayı kapıları tanımlı mı?', en: 'Are AI agent authority limits and human-in-the-loop gates defined?', gapTr: 'Ajan Yetki & İnsan Onayı Kapıları', gapEn: 'Agent Authority & Human Gates' },
  ];
  const quizAnswers = {};
  const quizList = document.getElementById('quizList');

  function updateQuizScore() {
    if (!quizList) return;
    const isEn = root.lang === 'en';
    const answered = Object.keys(quizAnswers).length;
    const raw = Object.values(quizAnswers).reduce((a, b) => a + b, 0);
    const score = Math.round((raw / (QUIZ_ITEMS.length * 2)) * 100);
    const scoreEl = document.getElementById('quizScore');
    const tierEl = document.getElementById('quizTier');
    const gapsEl = document.getElementById('quizGaps');
    if (scoreEl) scoreEl.textContent = `${score} / 100`;
    if (tierEl) {
      if (answered === 0) {
        tierEl.textContent = isEn ? 'Select answers above' : 'Soruları işaretleyin';
      } else if (score < 45) {
        tierEl.textContent = isEn ? 'High Gap — Urgent Action' : 'Yüksek Açık — Acil Öncelik';
      } else if (score < 80) {
        tierEl.textContent = isEn ? 'In Progress — Partial Readiness' : 'Gelişmekte — Kısmi Hazırlık';
      } else {
        tierEl.textContent = isEn ? 'Audit-Ready Trajectory' : 'Denetime Yakın Seviye';
      }
    }
    if (gapsEl) {
      const gaps = QUIZ_ITEMS.filter((q) => quizAnswers[q.id] !== undefined && quizAnswers[q.id] < 2)
        .slice(0, 3)
        .map((q) => (isEn ? q.gapEn : q.gapTr));
      if (gaps.length) {
        gapsEl.textContent = (isEn ? 'Priority gaps: ' : 'Öncelikli eksikler: ') + gaps.join(' · ');
      } else if (answered === QUIZ_ITEMS.length) {
        gapsEl.textContent = isEn ? 'Strong baseline — verify with Ed25519 evidence exports.' : 'Güçlü temel — Ed25519 kanıt paketleriyle denetime sabitleyebilirsiniz.';
      } else {
        gapsEl.textContent = '';
      }
    }
  }

  function renderQuiz() {
    if (!quizList) return;
    const isEn = root.lang === 'en';
    const labels = isEn ? [['Yes', 2, 'on-ok'], ['Partial', 1, 'on-warn'], ['No', 0, 'on']] : [['Evet', 2, 'on-ok'], ['Kısmen', 1, 'on-warn'], ['Hayır', 0, 'on']];
    quizList.innerHTML = '';
    for (const q of QUIZ_ITEMS) {
      const row = document.createElement('div');
      row.className = 'quiz-row';
      const txt = document.createElement('div');
      txt.className = 'quiz-q';
      txt.textContent = isEn ? q.en : q.tr;
      const opts = document.createElement('div');
      opts.className = 'quiz-opts';
      for (const [lbl, val, cls] of labels) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-btn' + (quizAnswers[q.id] === val ? ' ' + cls : '');
        b.textContent = lbl;
        b.addEventListener('click', () => {
          quizAnswers[q.id] = val;
          renderQuiz();
        });
        opts.appendChild(b);
      }
      row.appendChild(txt);
      row.appendChild(opts);
      quizList.appendChild(row);
    }
    updateQuizScore();
  }

  const urlLang = new URLSearchParams(location.search).get('lang');
  const savedLang = (() => {
    try { return localStorage.getItem('kb_lang'); } catch { return null; }
  })();
  if (langBtns.length) {
    // Eski düğmeli anahtar (yalnız /denetci): metni JS ile değiştirir.
    applyLang(urlLang || savedLang || 'tr');
    for (const b of langBtns) {
      b.addEventListener('click', () => {
        const next = b.dataset.lang === 'en' ? 'en' : 'tr';
        try { localStorage.setItem('kb_lang', next); } catch {}
        applyLang(next);
      });
    }
  } else {
    // Gerçek bağlantılı dil anahtarı: dil sayfanın kendi <html lang> değeridir,
    // metin sunucudan hazır gelir (TR: /, EN: /en/).
    applyLang(root.lang === 'en' ? 'en' : 'tr');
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
