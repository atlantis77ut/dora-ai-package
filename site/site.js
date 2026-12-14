(() => {
  const root = document.documentElement;
  const saved = (() => {
    try { return localStorage.getItem('kb_theme'); } catch { return null; }
  })();
  const initial = saved === 'light' || saved === 'dark' ? saved : 'dark';
  root.dataset.theme = initial;

  const btn = document.getElementById('themeToggle');
  function syncBtn() {
    if (!btn) return;
    const isDark = root.dataset.theme !== 'light';
    btn.setAttribute('aria-label', isDark ? 'Açık temaya geç' : 'Koyu temaya geç');
    btn.setAttribute('title', isDark ? 'Açık tema' : 'Koyu tema');
  }
  syncBtn();

  if (btn) {
    btn.addEventListener('click', () => {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.dataset.theme = next;
      try { localStorage.setItem('kb_theme', next); } catch {}
      syncBtn();
    });
  }

  // Aktif bölüm vurgusu (üst + mobil alt menü)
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
