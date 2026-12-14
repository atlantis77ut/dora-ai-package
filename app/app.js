// DORA AI Ajan Paketi — uygulama arayüzü (bağımlılıksız ES modülü)
// Roller: admin (teknik her şey) · user (iş arayüzü, teknik detay yok)

import { t, LANGS, normalizeLang, helpSteps } from './i18n.js';
import { translateUi } from './i18n-ui.js';
import { qrSvg } from './qr.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

const savedLang = (() => {
  try {
    return localStorage.getItem('dora_lang');
  } catch {
    return null;
  }
})();

const state = {
  lang: normalizeLang(savedLang ?? (navigator.language || 'tr')),
  version: '—',
  user: null,
  role: null,
  tenant: null,
  needsBootstrap: false,
  selfSignup: false,
  turnstileSiteKey: '',
  settings: { institution: {}, integrations: [] },
  sessions: [],
  activeSession: null,
  counts: {},
  roles: [],
  phases: [],
};

const PHASE_LABELS = {
  C1: 'Hizmetlerin belirlenmesi',
  C2: 'Kesinti toleransları',
  C3: 'Kaynakların haritalanması',
  C4: 'Senaryo testleri',
  C5: 'Öz değerlendirme',
  C6: 'Canlıya geçiş',
};

const INT_LABELS = {
  siem: { title: 'Olay izleme sistemi', hint: 'Güvenlik olaylarını toplar (SIEM)', vendors: ['splunk', 'elastic', 'qradar', 'sentinel', 'wazuh'] },
  itsm: { title: 'Destek / talep sistemi', hint: 'Olay kayıtlarının açıldığı sistem (ITSM)', vendors: ['servicenow', 'jira', 'freshservice', 'topdesk'] },
  grc: { title: 'Uyum yönetimi', hint: 'Kontroller ve risk kayıtları (GRC)', vendors: ['archer', 'servicenow_grc', 'metricstream', 'logicmanager'] },
  cmdb: { title: 'Varlık envanteri', hint: 'Sunucu ve sistem listesi (CMDB)', vendors: ['servicenow_cmdb', 'device42', 'custom_api'] },
  webhook: { title: 'Uyarı Webhook (Teams / Slack)', hint: '4 saat olay bildirimi ve kritik SLA alarmları', vendors: ['microsoft_teams', 'slack', 'generic_webhook'] },
};

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function toast(msg, kind = '') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show ' + kind;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.className = 'toast ' + kind), 3600);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', 'X-Dora-CSRF': '1' },
    credentials: 'same-origin',
    ...options,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* boş */
  }
  if (res.status === 401 && !['/api/auth/login', '/api/auth/2fa/verify', '/api/auth/bootstrap'].includes(path)) {
    if (state.user) toast('Oturum sona erdi, yeniden giriş yapın', 'bad');
    state.user = null;
    state.role = null;
    renderLogin('login');
    throw new Error('giriş gerekli');
  }
  if (!res.ok) throw new Error(data.error || data.detail || `HTTP ${res.status}`);
  return data;
}

/* ── giriş / ilk kurulum ──────────────────────────────── */

function resetToken() {
  const m = location.hash.match(/reset=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

function renderReset(token) {
  $('#nav').innerHTML = '';
  $('#title').textContent = 'Yeni parola';
  $('#subtitle').textContent = 'Sıfırlama bağlantısıyla parolanızı belirleyin';
  $('#sessionPill').textContent = 'parola sıfırlama';
  $('#sessionPill').className = 'pill warn';
  view.innerHTML = `
    <div class="card" style="max-width:430px">
      <h2>Yeni parola belirle</h2>
      <p class="sub">En az 8 karakter. Bağlantı 30 dakika geçerlidir ve tek kullanımlıktır.</p>
      <div class="row"><label>Yeni parola</label><input id="rPass" type="password" autocomplete="new-password"></div>
      <div class="row"><label>Tekrar</label><input id="rPass2" type="password" autocomplete="new-password"></div>
      <div class="actions"><button class="primary" id="rGo">Parolayı kaydet</button><span class="sub" id="rErr"></span></div>
    </div>`;
  $('#rGo').addEventListener('click', async () => {
    if ($('#rPass').value !== $('#rPass2').value) {
      $('#rErr').textContent = 'Parolalar aynı değil';
      return;
    }
    try {
      const r = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dora-CSRF': '1' },
        body: JSON.stringify({ token, password: $('#rPass').value }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'sıfırlanamadı');
      toast('Parola güncellendi, giriş yapabilirsiniz', 'ok');
      location.hash = '';
      renderLogin('login');
    } catch (e) {
      $('#rErr').textContent = e.message;
    }
  });
}

function renderOtp(challenge) {
  $('#nav').innerHTML = '';
  $('#title').textContent = 'İki adımlı doğrulama';
  $('#subtitle').textContent = 'Doğrulama uygulamanızdaki 6 haneli kodu girin';
  view.innerHTML = `
    <div class="card" style="max-width:430px">
      <h2>Doğrulama kodu</h2>
      <p class="sub">Kodu kaybettiyseniz kurtarma kodlarınızdan birini kullanabilirsiniz.</p>
      <div class="row"><label>Kod</label><input id="otpCode" autocomplete="one-time-code" placeholder="123456"></div>
      <div class="actions"><button class="primary" id="otpGo">Doğrula</button><span class="sub" id="otpErr"></span></div>
    </div>`;
  const go = async () => {
    try {
      await api('/api/auth/2fa/verify', { method: 'POST', body: JSON.stringify({ challenge, code: $('#otpCode').value }) });
      state.needsBootstrap = false;
      navKey = null;
      await loadState();
      if (!location.hash || location.hash === '#giris') location.hash = isAdmin() ? '#genel' : '#durum';
      render();
    } catch (e) {
      $('#otpErr').textContent = e.message;
    }
  };
  $('#otpGo').addEventListener('click', go);
  $('#otpCode').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
  });
}

function renderLogin(mode = 'login') {
  const bootstrap = mode === 'bootstrap' || state.needsBootstrap;
  const register = !bootstrap && mode === 'register' && state.selfSignup;
  $('#title').textContent = bootstrap ? 'İlk kurulum' : register ? 'Ücretsiz hesap oluştur' : 'Giriş';
  $('#subtitle').textContent = bootstrap
    ? 'Yönetici hesabını oluşturun'
    : register
      ? 'Kurumunuz için izole 30 günlük DORA çalışma alanı açın'
      : 'Kurum hesabınızla giriş yapın';
  $('#sessionPill').textContent = 'giriş yapılmadı';
  $('#sessionPill').className = 'pill';
  $('#nav').innerHTML = '';
  view.innerHTML = `
    <div class="card" style="max-width:440px">
      <h2>${bootstrap ? 'Yönetici hesabı oluştur' : register ? 'Yeni kurum hesabı (30 gün ücretsiz)' : 'Giriş'}</h2>
      <p class="sub">${bootstrap
        ? 'Bu kurulumda henüz kullanıcı yok. İlk hesap yönetici olarak oluşturulur.'
        : register
          ? 'Her kurum kendi izole çalışma alanına sahip olur; verileriniz başka kullanıcılarla paylaşılmaz.'
          : 'Kullanıcı adı veya kurumsal e-postanızla giriş yapın.'}</p>
      ${bootstrap ? '<div class="row"><label>Kurulum anahtarı</label><input id="bSetup" autocomplete="off" placeholder="web-data/bootstrap-token dosyasındaki değer"></div>' : ''}
      ${register ? '<div class="row"><label>Kurum adı</label><input id="bCompany" autocomplete="organization" placeholder="Örnek Finans A.Ş."></div>' : ''}
      ${bootstrap || register ? '<div class="row"><label>Ad soyad</label><input id="bName" autocomplete="name" placeholder="Ad Soyad"></div>' : ''}
      <div class="row"><label>${register ? 'Kurumsal e-posta' : 'Kullanıcı adı / E-posta'}</label><input id="bUser" type="${register ? 'email' : 'text'}" autocomplete="username" placeholder="${register ? 'ad.soyad@kurum.com' : 'admin'}"></div>
      <div class="row"><label>Parola</label><input id="bPass" type="password" autocomplete="${bootstrap || register ? 'new-password' : 'current-password'}" placeholder="en az 8 karakter"></div>
      ${register && state.turnstileSiteKey ? '<div id="tsWidget" style="margin:12px 0"></div>' : ''}
      ${register ? '<p class="sub" style="font-size:12px">Hesap oluşturarak <a href="/kvkk" target="_blank" rel="noopener">KVKK Aydınlatma Metni</a>ni okuduğunuzu onaylarsınız.</p>' : ''}
      <div class="actions">
        <button class="primary" id="bGo">${bootstrap ? 'Hesabı oluştur' : register ? 'Hesap oluştur ve başla' : 'Giriş yap'}</button>
        <span class="sub" id="bErr"></span>
      </div>
      ${bootstrap ? '' : register
        ? '<div class="actions" style="margin-top:12px"><a class="ghost" href="#giris" style="padding:7px 12px">Zaten hesabım var — Giriş yap</a><a class="ghost" href="/" style="padding:7px 12px">← Ana sayfa</a></div>'
        : `${state.selfSignup ? '<div class="actions" style="margin-top:12px"><a class="ghost" href="#kayit" style="padding:7px 12px">Ücretsiz hesap oluştur →</a><a class="ghost" href="/" style="padding:7px 12px">← Ana sayfa</a></div>' : ''}<div class="actions"><a class="ghost" id="ssoGo" style="display:none;padding:8px 14px" href="#">Kurumsal hesapla giriş (SSO)</a></div>`}
      <div class="sub" id="ssoErr" style="margin-top:8px"></div>
    </div>`;

  let tsToken = '';
  let tsWidgetId = null;
  if (register && state.turnstileSiteKey) {
    const mountTs = () => {
      const box = $('#tsWidget');
      if (!box) return;
      if (window.turnstile) {
        tsWidgetId = window.turnstile.render(box, {
          sitekey: state.turnstileSiteKey,
          action: 'signup',
          theme: 'dark',
          callback: (tok) => { tsToken = tok; },
          'expired-callback': () => { tsToken = ''; },
          'error-callback': () => { tsToken = ''; },
        });
      } else {
        setTimeout(mountTs, 200);
      }
    };
    mountTs();
  }

  const go = async () => {
    const btn = $('#bGo');
    if (register && state.turnstileSiteKey && !tsToken) {
      $('#bErr').textContent = 'Lütfen bot doğrulamasını tamamlayın';
      return;
    }
    btn.disabled = true;
    btn.textContent = 'bekleyin…';
    $('#bErr').textContent = '';
    try {
      const payload = bootstrap
        ? { username: $('#bUser').value, password: $('#bPass').value, name: $('#bName')?.value, setup_token: $('#bSetup')?.value.trim() }
        : register
          ? { company: $('#bCompany')?.value, name: $('#bName')?.value, username: $('#bUser').value, password: $('#bPass').value, 'cf-turnstile-response': tsToken }
          : { username: $('#bUser').value, password: $('#bPass').value };
      const endpoint = bootstrap ? '/api/auth/bootstrap' : register ? '/api/auth/register' : '/api/auth/login';
      const res = await api(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (res.otp_required) {
        renderOtp(res.challenge);
        return;
      }
      state.needsBootstrap = false;
      navKey = null;
      await loadState();
      if (!location.hash || location.hash === '#giris' || location.hash === '#kayit') location.hash = isAdmin() ? '#genel' : '#durum';
      render();
    } catch (e) {
      $('#bErr').textContent = e.message;
      if (register && tsWidgetId !== null && window.turnstile) {
        tsToken = '';
        window.turnstile.reset(tsWidgetId);
      }
      btn.disabled = false;
      btn.textContent = bootstrap ? 'Hesabı oluştur' : register ? 'Hesap oluştur ve başla' : 'Giriş yap';
    }
  };
  const ssoErr = location.hash.match(/[#&]giris=([^&]*)/);
  if (ssoErr) {
    const box = $('#ssoErr');
    if (box) box.textContent = 'SSO: ' + decodeURIComponent(ssoErr[1]);
  }
  fetch('/api/auth/oidc/status')
    .then((r) => r.json())
    .then((s) => {
      const btn = $('#ssoGo');
      if (btn && s.enabled) {
        btn.style.display = 'inline-block';
        btn.href = '/api/auth/oidc/start';
      }
    })
    .catch(() => {});

  $('#bGo').addEventListener('click', go);
  view.querySelectorAll('input').forEach((i) =>
    i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    }),
  );
}

/* ── durum yükleme ────────────────────────────────────── */

async function loadState() {
  const st = await fetch('/api/auth/status').then((r) => r.json());
  state.version = st.version;
  state.needsBootstrap = Boolean(st.needsBootstrap);
  state.selfSignup = Boolean(st.selfSignup);
  state.turnstileSiteKey = st.turnstileSiteKey || '';
  $('#ver').textContent = 'v' + st.version;
  if (state.needsBootstrap) return;

  const me = await fetch('/api/auth/me');
  if (me.status === 401) {
    state.user = null;
    return;
  }
  const meBody = await me.json();
  state.user = meBody.user;
  state.role = state.user.role;
  state.tenant = meBody.tenant || null;
  state.exp = meBody.exp;
  state.sessionHours = meBody.session_hours;

  const s = await api('/api/state');
  state.settings = s.settings;
  state.sessions = s.sessions || [];
  state.activeSession = s.activeSession;
  state.counts = s.counts || {};

  const [roles, lifecycle] = await Promise.all([
    api('/api/catalog/roles').catch(() => ({ roles: [] })),
    api('/api/lifecycle').catch(() => ({ phases: [] })),
  ]);
  state.roles = roles.roles || [];
  state.phases = lifecycle.phases || [];
}

const isAdmin = () => state.role === 'admin';

/* ── ortak parçalar ───────────────────────────────────── */

const stat = (n, label, hint) =>
  `<div class="stat"><div class="l">${label}</div><div class="n">${n ?? '—'}</div><div class="h">${hint}</div></div>`;

const noSession = (msg) => `
  <div class="card">
    <h2>Henüz kurulum başlamadı</h2>
    <p class="sub">${esc(msg)}</p>
    <div class="actions"><button class="primary" id="newSession">Kurulumu başlat</button></div>
  </div>`;

async function seedDemoData(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Demo yükleniyor…'; }
  try {
    const r = await api('/api/demo/seed', { method: 'POST', body: '{}' });
    toast('Örnek kurum verisi yüklendi (' + (r.session?.session_id || 'demo') + ')', 'ok');
    await loadState();
    render();
  } catch (e) {
    toast('Demo yüklenemedi: ' + e.message, 'bad');
    if (btn) { btn.disabled = false; btn.textContent = 'Örnek kurum verisi yükle (10 sn demo)'; }
  }
}

async function createSession() {
  const tier = state.settings.institution?.tier || 'tier2';
  const regulator = state.settings.institution?.regulator || 'BDDK';
  const jurisdiction = state.settings.institution?.jurisdiction || 'TR';
  try {
    const r = await api('/api/sessions', { method: 'POST', body: JSON.stringify({ tier, regulator, jurisdiction }) });
    toast('Kurulum başlatıldı', 'ok');
    await loadState();
    render();
  } catch (e) {
    toast('Başlatılamadı: ' + e.message, 'bad');
  }
}

/* ── kullanıcı görünümleri (teknik detay yok) ─────────── */

function viewDurum() {
  const inst = state.settings.institution || {};
  const s = state.activeSession;
  const phases = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
  const done = phases.filter((p) => s?.phases?.[p]?.status === 'completed').length;

  return `
    <div class="card">
      <h2>Hoş geldiniz${inst.name ? ', ' + esc(inst.name) : ''}</h2>
      <p class="sub">Kurulumunuzun neresinde olduğunuzu aşağıda görebilirsiniz.</p>
      <div class="grid k3">
        ${stat(done + ' / 6', 'Tamamlanan adım', done === 0 ? 'henüz başlanmadı' : done === 6 ? 'kurulum tamam' : 'devam ediyor')}
        ${stat(inst.tier ? inst.tier.replace('tier', 'Seviye ') : '—', 'Kurum seviyesi', inst.regulator ? 'otorite: ' + inst.regulator : 'otorite seçilmedi')}
        ${stat(state.settings.integrations.filter((i) => i.status !== 'not_configured').length + ' / 4', 'Bağlı sistem', 'olay, destek, uyum, envanter')}
      </div>
      <div class="actions">
        ${done === 0 ? '<button class="primary" data-action="newSession">Kurulumu başlat</button>' : ''}
        ${isAdmin() ? '<button class="ghost-btn" data-action="seedDemo">Örnek kurum verisi yükle (10 sn demo)</button>' : ''}
        <a class="ghost" href="#kurum" style="padding:8px 14px">Kurum bilgileri</a>
        <a class="ghost" href="#baglantilar" style="padding:8px 14px">Sistem bağlantıları</a>
      </div>
    </div>

    <div class="card">
      <h2>Kurulum adımları</h2>
      <p class="sub">Her adım tamamlandığında bir sonrakine geçilir.</p>
      <div class="phases">
        ${phases
          .map((id, i) => {
            const st = s?.phases?.[id];
            const label = st?.status === 'completed' ? 'tamamlandı' : st?.status === 'blocked' ? 'bekliyor' : 'sırada';
            const cls = st?.status === 'completed' ? 'ok' : st?.status === 'blocked' ? 'warn' : '';
            return `<div class="phase"><div class="id">Adım ${i + 1}</div>
              <div class="nm">${PHASE_LABELS[id]}</div>
              <div class="st"><span class="pill ${cls}">${label}</span></div></div>`;
          })
          .join('')}
      </div>
    </div>`;
}

function viewKurum() {
  const i = state.settings.institution || {};
  return `
    <div class="card">
      <h2>Kurum bilgileri</h2>
      <p class="sub">Bu bilgiler kurulum ve raporlarda kullanılır.</p>
      <div class="row"><label>Kurum adı</label><input id="fName" value="${esc(i.name)}" placeholder="Örnek Bankası A.Ş."></div>
      <div class="row"><label>Kurum büyüklüğü</label>
        <select id="fTier">
          <option value="">seçilmedi</option>
          <option value="tier1" ${i.tier === 'tier1' ? 'selected' : ''}>Büyük / sistemik</option>
          <option value="tier2" ${i.tier === 'tier2' ? 'selected' : ''}>Orta ölçek</option>
          <option value="tier3" ${i.tier === 'tier3' ? 'selected' : ''}>Küçük / kamu</option>
        </select>
      </div>
      <div class="row"><label>Denetleyici kurum</label>
        <select id="fReg">
          <option value="">seçilmedi</option>
          ${['BDDK', 'TCMB', 'SEDDK', 'SPK', 'EBA', 'ESMA', 'EIOPA', 'FCA', 'BaFin'].map((r) => `<option value="${r}" ${i.regulator === r ? 'selected' : ''}>${r}</option>`).join('')}
        </select>
      </div>
      <div class="row"><label>Faaliyet ülkesi</label>
        <select id="fJur">
          ${['TR', 'DE', 'FR', 'NL', 'IE', 'EU'].map((j) => `<option value="${j}" ${i.jurisdiction === j ? 'selected' : ''}>${j}</option>`).join('')}
        </select>
      </div>
      <div class="row"><label>Faaliyet alanları</label><input id="fLic" value="${esc((i.licenses || []).join(', '))}" placeholder="mevduat, sigorta, ödeme"></div>
      <div class="actions"><button class="primary" id="saveInst">Kaydet</button></div>
    </div>`;
}

function viewBaglantilar() {
  const list = state.settings.integrations || [];
  return `
    <div class="card">
      <h2>Sistem bağlantıları</h2>
      <p class="sub">Kurumunuzun kullandığı sistemleri bağlayın. Parola ve anahtarlar şifreli olarak saklanır, ekranda gösterilmez.</p>
      ${list
        .map((i) => {
          const meta = INT_LABELS[i.type] || { title: i.label ?? i.id, hint: '', vendors: [] };
          const ok = i.status === 'verified';
          return `
          <div class="int" data-id="${esc(i.id)}">
            <header><div><b>${esc(meta.title)}</b><div class="sub">${esc(meta.hint)}</div></div>
              ${ok ? '<span class="pill ok">bağlandı</span>' : i.status === 'error' ? '<span class="pill bad">bağlanamadı</span>' : i.status === 'configured' ? '<span class="pill warn">kaydedildi</span>' : '<span class="pill">kurulmadı</span>'}
            </header>
            <div class="grid k2">
              <div><label class="sub">Ürün</label><input class="iv" value="${esc(i.vendor)}" list="v-${esc(i.id)}" placeholder="ürün adı"><datalist id="v-${esc(i.id)}">${(meta.vendors || []).map((v) => `<option value="${v}">`).join('')}</datalist></div>
              <div><label class="sub">Bağlantı adresi</label><input class="ie" value="${esc(i.endpoint)}" placeholder="https://…"></div>
            </div>
            <div style="margin-top:10px"><label class="sub">Erişim anahtarı ${i.has_token ? '<span class="pill ok">kayıtlı</span>' : ''}</label><input class="it" type="password" placeholder="${i.has_token ? 'değiştirmek için yeni değer' : 'anahtar / parola'}"></div>
            <div class="actions">
              <button class="primary isave">Kaydet</button>
              <button class="ghost-btn itest" ${i.endpoint ? '' : 'disabled'}>Bağlantıyı dene</button>
              ${i.last_test ? `<span class="sub">son deneme: ${new Date(i.last_test.at).toLocaleString('tr-TR')}</span>` : ''}
            </div>
          </div>`;
        })
        .join('')}
    </div>`;
}

function viewVarliklar() {
  const s = state.activeSession;
  if (!s) return noSession('Varlık listesini girmek için kurulumu başlatın.');
  return `
    <div class="card">
      <h2>Varlıklarım</h2>
      <p class="sub">Sunucu ve sistemlerinizi satır satır girin: <b>ad, kritiklik, tedarikçi</b></p>
      <div class="actions" style="margin-bottom:10px">
        <input type="file" id="csvFile" accept=".csv,text/csv" style="display:none">
        <label class="ghost" for="csvFile" id="csvPick" style="padding:8px 14px;cursor:pointer">Dosya seç</label>
        <span class="sub" id="csvName">Dosya seçilmedi</span>
        <a class="ghost" href="/api/templates/inventory.csv" style="padding:8px 14px">Şablon indir</a>
      </div>
      <textarea id="csv" placeholder="Core Banking, kritik, Vendor X
API Gateway, önemli, Vendor Y
Raporlama, standart, iç ekip"></textarea>
      <div class="actions">
        <button class="primary" id="importInv">Listeyi kaydet</button>
        <button class="ghost-btn" id="loadInv">Kayıtlı listeyi göster</button>
      </div>
      <div id="invResult"></div>
    </div>`;
}

function viewSorumlular() {
  const s = state.activeSession;
  if (!s) return noSession('Sorumlu atamak için kurulumu başlatın.');
  const friendly = {
    'ROL-INС-01': '', // güvenlik ağı
  };
  return `
    <div class="card">
      <h2>Sorumlular</h2>
      <p class="sub">Her görev için kurumunuzda kimin sorumlu olacağını yazın.</p>
      <table>
        <thead><tr><th></th><th>Görev</th><th>Sorumlu kişi</th></tr></thead>
        <tbody>
          ${state.roles
            .map(
              (r) => `<tr>
                <td><input type="checkbox" class="ag" data-id="${esc(r.id)}" ${['ROL-INC-01', 'ROL-CIO-01', 'ROL-RSK-01', 'ROL-CMP-01'].includes(r.id) ? 'checked' : ''}></td>
                <td>${esc((state.lang === 'en' ? (r.name?.en ?? r.name?.tr) : (r.name?.tr ?? r.name?.en)) ?? r.id)}</td>
                <td><input class="hm" data-id="${esc(r.id)}" placeholder="ad soyad"></td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
      <div class="actions">
        <button class="primary" id="saveAgents">Kaydet</button>
        <button class="ghost-btn" id="loadAgents">Kayıtlı atamaları göster</button>
      </div>
      <div id="agentResult"></div>
    </div>`;
}

function viewBelgeler() {
  const s = state.activeSession;
  if (!s) return noSession('Belgeler kurulum başladığında oluşur.');
  return `
    <div class="card">
      <h2>Belgeler</h2>
      <p class="sub">Kurulum sırasında üretilen kayıtlar. İndirip denetim dosyanıza ekleyebilirsiniz.</p>
      <div class="actions">
        <button class="primary" id="expBuild2">Kanıt paketi oluştur</button>
        <a class="ghost" id="expDownload2" style="display:none;padding:8px 14px" href="#">Kanıt paketini indir</a>
      </div>
      <table>
        <thead><tr><th>Belge</th><th class="num">Boyut</th><th>Tarih</th><th></th></tr></thead>
        <tbody id="artBody"><tr><td colspan="4" class="sub">Yükleniyor…</td></tr></tbody>
      </table>
    </div>`;
}

/* ── yönetici görünümleri ─────────────────────────────── */

function viewGenel() {
  const inst = state.settings.institution || {};
  const counts = state.counts;
  const session = state.activeSession;
  const phases = state.phases.length ? state.phases : ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'].map((id) => ({ id, name: { tr: PHASE_LABELS[id] } }));
  return `
    <div class="grid k4">
      ${stat(counts.processes, 'Süreç', '5 sütun')}
      ${stat(counts.controls, 'Kontrol', 'kanıt şartnameli')}
      ${stat(counts.roles, 'Ajan', 'üç savunma hattı')}
      ${stat(counts.terms, 'Terim', 'DORA sözlüğü')}
    </div>
    <div class="card">
      <h2>Kurum</h2>
      <p class="sub">${inst.name ? esc(inst.name) : 'Kurum adı girilmedi'} · ${esc(inst.tier || 'tier yok')} · ${esc(inst.regulator || 'regülatör yok')} · ${esc(inst.jurisdiction || 'TR')}</p>
      <div class="actions">
        <a class="ghost" href="#kurum" style="padding:8px 14px">Kurum profili</a>
        <a class="ghost" href="/dashboard/" style="padding:8px 14px">Teknik panel</a>
      </div>
    </div>
    <div class="card">
      <h2>Kurulum fazları</h2>
      <p class="sub">${session ? 'Aktif oturum: ' + esc(session.session_id) : 'Oturum yok'}</p>
      <div class="phases">
        ${phases
          .map((p) => {
            const st = session?.phases?.[p.id];
            const label = st?.status === 'completed' ? 'tamamlandı' : st?.status === 'blocked' ? 'kapı kapalı' : 'başlanmadı';
            return `<div class="phase"><div class="id">${esc(p.id)}</div><div class="nm">${esc(p.name?.tr ?? '')}</div>
              <div class="st"><span class="pill ${st?.status === 'completed' ? 'ok' : st?.status === 'blocked' ? 'bad' : ''}">${label}</span></div></div>`;
          })
          .join('')}
      </div>
      <div class="actions">
        ${session ? '<button class="ghost-btn" id="newSession">Yeni oturum</button>' : '<button class="primary" id="newSession">Oturum oluştur</button>'}
        <button class="primary" data-action="seedDemo">Örnek kurum verisi yükle (10 sn demo)</button>
        ${session ? `<a class="ghost" href="/api/sessions/${encodeURIComponent(session.session_id)}/report.pdf?lang=${encodeURIComponent(state.lang)}" target="_blank" rel="noopener" style="padding:8px 14px">PDF Yönetim Raporu ↗</a>` : ''}
      </div>
    </div>
    <div class="card">
      <h2>Oturumlar</h2>
      <table><thead><tr><th>Oturum</th><th>Tier</th><th>Regülatör</th><th>Faz</th><th class="num">Artefakt</th><th>Oluşturma</th></tr></thead>
      <tbody>${state.sessions.length
        ? state.sessions
            .map(
              (s) => `<tr><td class="mono">${esc(s.session_id)}</td><td>${esc(s.tier ?? '—')}</td><td>${esc(s.regulator ?? '—')}</td>
              <td>${esc(s.current_phase ?? '—')}</td><td class="num">${s.artifacts ?? 0}</td>
              <td>${s.created_at ? new Date(s.created_at).toLocaleString('tr-TR') : '—'}</td></tr>`,
            )
            .join('')
        : '<tr><td colspan="6" class="sub">Oturum yok.</td></tr>'}</tbody></table>
      ${
        state.sessions.length > 1
          ? `<div class="actions"><label class="sub">Aktif oturum</label>
             <select id="activeSess">${state.sessions
               .map((s) => `<option value="${esc(s.session_id)}" ${s.session_id === state.activeSession?.session_id ? 'selected' : ''}>${esc(s.session_id)}</option>`)
               .join('')}</select></div>`
          : ''
      }
    </div>`;
}

function viewYonetim() {
  return `
    <div class="card">
      <h2>Kullanıcılar</h2>
      <p class="sub">Yöneticiler teknik paneli ve ayarları görür; kullanıcılar yalnız iş arayüzünü görür.</p>
      <table><thead><tr><th>Kullanıcı</th><th>Ad</th><th>Rol</th><th>Son giriş</th><th></th></tr></thead>
      <tbody id="userBody"><tr><td colspan="5" class="sub">Yükleniyor…</td></tr></tbody></table>
      <div class="actions" style="margin-top:12px">
        <a class="ghost" href="/api/audit.csv" style="padding:8px 14px">İşlem kaydını CSV indir</a>
      </div>
      <h2 style="margin-top:22px">Yeni kullanıcı</h2>
      <div class="grid k4">
        <div><label class="sub">Kullanıcı adı</label><input id="uName" placeholder="kullanici"></div>
        <div><label class="sub">Ad soyad</label><input id="uFull" placeholder="Ad Soyad"></div>
        <div><label class="sub">Parola</label><input id="uPass" type="password" placeholder="en az 8"></div>
        <div><label class="sub">Rol</label><select id="uRole"><option value="user">Kullanıcı</option><option value="auditor">Denetçi (salt-okunur)</option><option value="admin">Yönetici</option></select></div>
      </div>
      <div class="actions">
        <button class="primary" id="uAdd">Kullanıcı ekle</button>
        <label class="sub"><input type="checkbox" id="uInvite" style="width:auto"> davet e-postası gönder</label>
      </div>
    </div>
    <div class="card">
      <h2>Kurumsal giriş (SSO / OIDC)</h2>
      <p class="sub">Kimlik sağlayıcınızın keşif belgesini kullanır. Anahtar <code>web-data/secrets.json</code> içinde tutulur.</p>
      <div class="grid k2">
        <div><label class="sub">Issuer</label><input id="oidcIssuer" placeholder="https://login.microsoftonline.com/…/v2.0"></div>
        <div><label class="sub">Client ID</label><input id="oidcClient" placeholder="uygulama kimliği"></div>
      </div>
      <div class="grid k2" style="margin-top:10px">
        <div><label class="sub">Redirect URI</label><input id="oidcRedirect" placeholder="http://sunucu:8080/api/auth/oidc/callback"></div>
        <div><label class="sub">Client secret</label><input id="oidcSecret" type="password" placeholder="boş bırakılırsa değişmez"></div>
      </div>
      <div class="actions">
        <label class="sub"><input type="checkbox" id="oidcEnabled" style="width:auto"> Etkin</label>
        <label class="sub"><input type="checkbox" id="oidcAuto" style="width:auto"> Bilinmeyen kullanıcıyı otomatik aç (rol: kullanıcı)</label>
        <label class="sub" title="IdP email_verified göndermiyorsa (ör. Entra ID) yerel hesaba e-postayla bağlamaya izin verir. Yalnız kurumun kendi IdP'sinde açın."><input type="checkbox" id="oidcTrustEmail" style="width:auto"> IdP e-postasına güven</label>
        <button class="primary" id="oidcSave">Kaydet</button>
        <span class="sub" id="oidcMsg"></span>
      </div>
    </div>

    <div class="card">
      <h2>Bildirimler</h2>
      <p class="sub">Raporlama süresi yaklaşan/geçen olaylar ve bekleyen onay talepleri için e-posta.
        SMTP ayarları dolu olmalı; gönderilemezse kuyruğa düşer.</p>
      <div class="grid k2">
        <div><label class="sub"><input type="checkbox" id="notifOn" style="width:auto"> Etkin</label></div>
        <div><label class="sub">Alıcılar (virgülle; boşsa yönetici e-postaları)</label>
          <input id="notifTo" placeholder="yonetim@ornek.local, risk@ornek.local"></div>
      </div>
      <div class="actions">
        <button class="primary" id="notifSave">Kaydet</button>
        <button class="ghost-btn" id="notifScan">Şimdi tara</button>
        <span class="sub" id="notifLast"></span>
      </div>
    </div>

    <div class="card">
      <h2>Onay akışı (dört göz)</h2>
      <p class="sub">Açıkken olay sınıflandırması ve canlıya geçiş <b>ikinci bir yöneticinin</b> onayına gider.
        Talebi oluşturan kişi kendi talebini onaylayamaz.</p>
      <div class="actions">
        <label class="sub"><input type="checkbox" id="aprOn" style="width:auto"> Etkin</label>
        <button class="primary" id="aprSave">Kaydet</button>
        <button class="ghost-btn" id="aprRefresh">Yenile</button>
      </div>
      <div id="aprList" class="sub" style="margin-top:12px">yükleniyor…</div>
    </div>

    <div class="card">
      <h2>E-posta (SMTP)</h2>
      <p class="sub">Davet, parola bağlantısı ve bildirim gönderimi. Parola <code>web-data/secrets.json</code> içinde tutulur.</p>
      <div class="grid k3">
        <div><label class="sub">Sunucu</label><input id="smtpHost" placeholder="smtp.ornek.local"></div>
        <div><label class="sub">Port</label><input id="smtpPort" type="number" value="587"></div>
        <div><label class="sub">Gönderen</label><input id="smtpFrom" placeholder="dora@ornek.local"></div>
      </div>
      <div class="grid k3" style="margin-top:10px">
        <div><label class="sub">Kullanıcı</label><input id="smtpUser" placeholder="kullanici@ornek.local"></div>
        <div><label class="sub">Parola</label><input id="smtpPass" type="password" placeholder="boş bırakılırsa değişmez"></div>
        <div><label class="sub">Seçenekler</label>
          <label class="sub"><input type="checkbox" id="smtpSecure" style="width:auto"> SSL (465)</label>
          <label class="sub"><input type="checkbox" id="smtpSelf" style="width:auto"> self-signed kabul</label>
          <label class="sub" title="Kapalıyken TLS sunmayan sunucuya ileti gönderilmez (aynı makinedeki aktarıcı hariç)."><input type="checkbox" id="smtpPlain" style="width:auto"> şifresiz aktarıcıya izin ver (önerilmez)</label>
        </div>
      </div>
      <div class="actions">
        <label class="sub"><input type="checkbox" id="smtpOn" style="width:auto"> Etkin</label>
        <button class="primary" id="smtpSave">Kaydet</button>
        <input id="smtpTestTo" placeholder="test@ornek.local" style="max-width:220px">
        <button class="ghost-btn" id="smtpTest">Test gönder</button>
        <button class="ghost-btn" id="smtpFlush">Kuyruğu gönder</button>
        <span class="sub" id="smtpMsg"></span>
      </div>
    </div>

    <div class="card">
      <h2>Oturum süresi</h2>
      <p class="sub">Giriş yaptıktan sonra oturumun kaç saat açık kalacağı (1-168).</p>
      <div class="grid k3">
        <div><label class="sub">Saat</label><input id="sHours" type="number" min="1" max="168" value="${esc(state.settings.session_hours ?? 8)}"></div>
        <div style="display:flex;align-items:flex-end"><button class="primary" id="sSave">Kaydet</button></div>
      </div>
    </div>
    <div class="card">
      <h2>İşlem kaydı</h2>
      <p class="sub">Son 150 işlem (giriş, kayıt, kullanıcı değişikliği).</p>
      <div id="auditBody" class="sub">Yükleniyor…</div>
    </div>`;
}

/* ── davranışlar ──────────────────────────────────────── */

function bindCommon() {
  $('#activeSess')?.addEventListener('change', async (e) => {
    try {
      await api('/api/sessions/active', { method: 'POST', body: JSON.stringify({ session_id: e.target.value }) });
      toast('Aktif oturum değiştirildi', 'ok');
      await loadState();
      render();
    } catch (err) {
      toast('Değiştirilemedi: ' + err.message, 'bad');
    }
  });
  // "yeni oturum" düğmesi aşağıdaki global delegated listener ile bağlanır (661. satır);
  // burada ayrıca bağlanmaz — çift dinleyici her tıklamada iki oturum oluşturuyordu.
}

// Tüm sayfalarda geçerli: "kurulumu başlat" düğmesi
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action="newSession"], #newSession');
  if (b) {
    e.preventDefault();
    createSession();
    return;
  }
  const d = e.target.closest('[data-action="seedDemo"]');
  if (d) {
    e.preventDefault();
    seedDemoData(d);
  }
});

function bindKurum() {
  $('#saveInst')?.addEventListener('click', async () => {
    try {
      const payload = {
        name: $('#fName').value.trim(),
        tier: $('#fTier').value,
        regulator: $('#fReg').value,
        jurisdiction: $('#fJur').value,
        licenses: $('#fLic').value.split(',').map((s) => s.trim()).filter(Boolean),
      };
      await api('/api/institution', { method: 'PUT', body: JSON.stringify(payload) });
      toast('Kaydedildi', 'ok');
      await loadState();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });
}

function bindBaglantilar() {
  document.querySelectorAll('.int').forEach((card) => {
    const id = card.dataset.id;
    card.querySelector('.isave')?.addEventListener('click', async () => {
      try {
        await api('/api/integrations/' + id, {
          method: 'PUT',
          body: JSON.stringify({
            vendor: card.querySelector('.iv').value.trim(),
            endpoint: card.querySelector('.ie').value.trim(),
            auth_type: 'token',
            token: card.querySelector('.it').value.trim() || undefined,
          }),
        });
        toast('Bağlantı kaydedildi', 'ok');
        await loadState();
        render();
      } catch (e) {
        toast('Kaydedilemedi: ' + e.message, 'bad');
      }
    });
    card.querySelector('.itest')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'deneniyor…';
      try {
        const r = await api('/api/integrations/' + id + '/test', { method: 'POST', body: '{}' });
        toast('Bağlantı başarılı: ' + r.detail, 'ok');
      } catch (e) {
        toast('Bağlantı kurulamadı: ' + e.message, 'bad');
      }
      await loadState();
      render();
    });
  });
}

function bindVarliklar() {
  const fileInput = $('#csvFile');
  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const nameEl = $('#csvName');
      if (nameEl) nameEl.textContent = file.name;
      const text = await file.text();
      $('#csv').value = text.trim();
      try {
        const r = await api(`/api/sessions/${state.activeSession.session_id}/inventory/csv`, {
          method: 'POST',
          body: JSON.stringify({ csv: text }),
        });
        toast(`${r.count} varlık dosyadan yüklendi`, 'ok');
        renderInvTable(r);
      } catch (e) {
        toast('Dosya yüklenemedi: ' + e.message, 'bad');
      }
    });
  }

  const parseCsv = (raw) =>
    raw
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l, i) => {
        const [name, criticality, provider] = l.split(',').map((x) => (x ?? '').trim());
        const map = { kritik: 'critical', 'önemli': 'important', önemli: 'important', standart: 'standard' };
        return { id: `AST-${String(i + 1).padStart(3, '0')}`, name: name || '—', criticality: map[(criticality || '').toLowerCase()] || 'standard', provider: provider || '' };
      });

  $('#importInv')?.addEventListener('click', async () => {
    const assets = parseCsv($('#csv').value.trim());
    if (!assets.length) return toast('Liste boş', 'bad');
    try {
      const r = await api(`/api/sessions/${state.activeSession.session_id}/inventory`, { method: 'POST', body: JSON.stringify({ assets }) });
      toast(`${r.count} varlık kaydedildi`, 'ok');
      renderInvTable(r);
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });
  $('#loadInv')?.addEventListener('click', loadInv);
}

async function loadInv() {
  try {
    const r = await api(`/api/sessions/${state.activeSession.session_id}/artifacts/ict-inventory.json`);
    renderInvTable(r.value);
  } catch {
    toast('Kayıtlı liste yok', 'bad');
  }
}

function renderInvTable(payload) {
  const assets = payload.assets || payload || [];
  const box = $('#invResult');
  if (!box) return;
  const label = { critical: 'kritik', important: 'önemli', standard: 'standart' };
  box.innerHTML = `<table style="margin-top:14px"><thead><tr><th>Ad</th><th>Kritiklik</th><th>Tedarikçi</th></tr></thead><tbody>
    ${assets.map((a) => `<tr><td>${esc(a.name)}</td><td><span class="pill ${a.criticality === 'critical' ? 'bad' : a.criticality === 'important' ? 'warn' : ''}">${label[a.criticality] ?? esc(a.criticality)}</span></td><td>${esc(a.provider ?? '')}</td></tr>`).join('')}
  </tbody></table>`;
}

function bindSorumlular() {
  $('#saveAgents')?.addEventListener('click', async () => {
    const activated = [...document.querySelectorAll('.ag:checked')].map((c) => c.dataset.id);
    const human_mapping = {};
    document.querySelectorAll('.hm').forEach((i) => {
      if (i.value.trim()) human_mapping[i.dataset.id] = i.value.trim();
    });
    if (!activated.length) return toast('En az bir görev seçin', 'bad');
    try {
      const r = await api(`/api/sessions/${state.activeSession.session_id}/agents`, { method: 'POST', body: JSON.stringify({ activated, human_mapping }) });
      toast('Atamalar kaydedildi', 'ok');
      const box = $('#agentResult');
      if (box) box.innerHTML = `<div class="actions">${r.independence_checks.map((c) => `<span class="pill ok">${esc(c.check)} uygun</span>`).join('')}</div>`;
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });
  $('#loadAgents')?.addEventListener('click', loadAgents);
}

async function loadAgents() {
  try {
    const r = await api(`/api/sessions/${state.activeSession.session_id}/artifacts/agent-activation.json`);
    document.querySelectorAll('.ag').forEach((c) => (c.checked = (r.value.activated || []).includes(c.dataset.id)));
    document.querySelectorAll('.hm').forEach((i) => (i.value = r.value.human_mapping?.[i.dataset.id] ?? ''));
    toast('Kayıtlı atamalar yüklendi', 'ok');
  } catch {
    toast('Kayıt yok', 'bad');
  }
}

const ART_LABELS = {
  'institution-profile.json': 'Kurum profili',
  'jurisdiction.json': 'Denetleyici bilgisi',
  'business-service-catalogue.json': 'Hizmet listesi',
  'impact-tolerances.json': 'Kesinti toleransları',
  'risk-appetite.json': 'Risk eşikleri',
  'sla-overrides.json': 'Bildirim süreleri',
  'ict-inventory.json': 'Varlık listesi',
  'agent-activation.json': 'Sorumlu atamaları',
  'orl-mapping.json': 'Görev eşlemesi',
  'coverage-matrix.json': 'Kapsam tablosu',
  'gap-analysis.json': 'Eksik analizi',
  'autonomy-grant.json': 'Yetki tanımları',
  'go-live.json': 'Canlıya geçiş kaydı',
  'session.json': 'Oturum',
};

function bindBelgeExport() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  const btn = $('#expBuild2');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      const r = await api(`/api/sessions/${sid}/export`, { method: 'POST', body: '{}' });
      const dl = $('#expDownload2');
      dl.href = r.download;
      dl.style.display = 'inline-block';
      toast(`Kanıt paketi hazır: ${r.files} dosya`, 'ok');
    } catch (e) {
      toast('Oluşturulamadı: ' + e.message, 'bad');
    }
  });
  if ($('#expDownload2')) $('#expDownload2').addEventListener('click', () => {});
}

async function loadArtifacts() {
  const body = $('#artBody');
  if (!body) return;
  try {
    const r = await api(`/api/sessions/${state.activeSession.session_id}`);
    const arts = (r.artifacts || []).filter((a) => a.name !== 'session.json');
    body.innerHTML = arts.length
      ? arts
          .map(
            (a) => `<tr><td>${esc(ART_LABELS[a.name] ?? a.name)}</td><td class="num">${(a.size / 1024).toFixed(1)} KB</td>
            <td>${new Date(a.modified).toLocaleDateString('tr-TR')}</td>
            <td><button class="ghost-btn art-open" data-name="${esc(a.name)}">indir</button></td></tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="sub">Henüz belge yok.</td></tr>';
    document.querySelectorAll('.art-open').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const r2 = await api(`/api/sessions/${state.activeSession.session_id}/artifacts/${b.dataset.name}`);
          const blob = new Blob([JSON.stringify(r2.value, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = b.dataset.name;
          a.click();
          URL.revokeObjectURL(url);
        } catch (e) {
          toast('İndirilemedi: ' + e.message, 'bad');
        }
      }),
    );
  } catch (e) {
    body.innerHTML = `<tr><td colspan="4" class="sub">${esc(e.message)}</td></tr>`;
  }
}

function bindYonetim() {
  loadUsers();
  loadAudit();
  loadApprovals();
  loadNotifications();

  $('#notifSave')?.addEventListener('click', async () => {
    try {
      const recipients = ($('#notifTo').value || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      await api('/api/settings/notifications', {
        method: 'PUT',
        body: JSON.stringify({ enabled: $('#notifOn').checked, recipients }),
      });
      toast('Bildirim ayarları kaydedildi', 'ok');
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#notifScan')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/settings/notifications/scan', { method: 'POST', body: '{}' });
      toast(`Tarama: ${r.events ?? 0} uyarı · ${r.sent ?? 0} e-posta`, (r.problems ?? []).length ? 'bad' : 'ok');
      loadNotifications();
      loadAudit();
    } catch (e) {
      toast('Taranamadı: ' + e.message, 'bad');
    }
  });

  $('#aprSave')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/settings/approvals', { method: 'PUT', body: JSON.stringify({ two_person: $('#aprOn').checked }) });
      toast(r.two_person ? 'Dört göz onayı açık' : 'Dört göz onayı kapalı', 'ok');
      loadAudit();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });
  $('#aprRefresh')?.addEventListener('click', loadApprovals);

  api('/api/settings/smtp')
    .then((s) => {
      if ($('#smtpHost')) $('#smtpHost').value = s.host ?? '';
      if ($('#smtpPort')) $('#smtpPort').value = s.port ?? 587;
      if ($('#smtpFrom')) $('#smtpFrom').value = s.from ?? '';
      if ($('#smtpUser')) $('#smtpUser').value = s.user ?? '';
      if ($('#smtpOn')) $('#smtpOn').checked = Boolean(s.enabled);
      if ($('#smtpSecure')) $('#smtpSecure').checked = Boolean(s.secure);
      if ($('#smtpSelf')) $('#smtpSelf').checked = Boolean(s.allow_self_signed);
      if ($('#smtpPlain')) $('#smtpPlain').checked = Boolean(s.allow_plaintext);
    })
    .catch(() => {});

  $('#smtpSave')?.addEventListener('click', async () => {
    try {
      await api('/api/settings/smtp', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: $('#smtpOn').checked,
          host: $('#smtpHost').value.trim(),
          port: Number($('#smtpPort').value),
          from: $('#smtpFrom').value.trim(),
          user: $('#smtpUser').value.trim(),
          password: $('#smtpPass').value || undefined,
          secure: $('#smtpSecure').checked,
          allow_self_signed: $('#smtpSelf').checked,
          allow_plaintext: $('#smtpPlain').checked,
        }),
      });
      toast('SMTP ayarları kaydedildi', 'ok');
      loadAudit();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#smtpTest')?.addEventListener('click', async () => {
    const to = $('#smtpTestTo').value.trim();
    if (!to) return toast('Alıcı adresi girin', 'bad');
    try {
      const r = await api('/api/settings/smtp/test', { method: 'POST', body: JSON.stringify({ to }) });
      toast(r.sent ? 'Test iletisi gönderildi' : 'Kuyruğa alındı: ' + r.error, r.sent ? 'ok' : 'bad');
    } catch (e) {
      toast('Gönderilemedi: ' + e.message, 'bad');
    }
  });

  $('#smtpFlush')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/outbox/flush', { method: 'POST', body: '{}' });
      toast(`Kuyruk: ${r.sent} gönderildi · ${r.failed} başarısız`, r.failed ? 'bad' : 'ok');
    } catch (e) {
      toast('Kuyruk gönderilemedi: ' + e.message, 'bad');
    }
  });

  api('/api/settings/oidc')
    .then((c) => {
      if ($('#oidcIssuer')) $('#oidcIssuer').value = c.issuer ?? '';
      if ($('#oidcClient')) $('#oidcClient').value = c.client_id ?? '';
      if ($('#oidcRedirect')) $('#oidcRedirect').value = c.redirect_uri ?? '';
      if ($('#oidcEnabled')) $('#oidcEnabled').checked = Boolean(c.enabled);
      if ($('#oidcAuto')) $('#oidcAuto').checked = Boolean(c.auto_provision);
      if ($('#oidcTrustEmail')) $('#oidcTrustEmail').checked = Boolean(c.trust_email);
    })
    .catch(() => {});

  $('#oidcSave')?.addEventListener('click', async () => {
    try {
      await api('/api/settings/oidc', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: $('#oidcEnabled').checked,
          issuer: $('#oidcIssuer').value.trim(),
          client_id: $('#oidcClient').value.trim(),
          redirect_uri: $('#oidcRedirect').value.trim(),
          client_secret: $('#oidcSecret').value.trim() || undefined,
          auto_provision: $('#oidcAuto').checked,
          trust_email: $('#oidcTrustEmail').checked,
        }),
      });
      toast('SSO ayarları kaydedildi', 'ok');
      loadAudit();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#sSave')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/settings/session', { method: 'PUT', body: JSON.stringify({ session_hours: Number($('#sHours').value) }) });
      toast('Oturum süresi ' + r.session_hours + ' saat olarak kaydedildi', 'ok');
      state.settings.session_hours = r.session_hours;
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });
  $('#uAdd')?.addEventListener('click', async () => {
    try {
      await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: $('#uName').value,
          name: $('#uFull').value,
          password: $('#uPass').value,
          role: $('#uRole').value,
          send_invite: $('#uInvite')?.checked ?? false,
        }),
      });
      toast('Kullanıcı eklendi', 'ok');
      $('#uName').value = $('#uFull').value = $('#uPass').value = '';
      loadUsers();
      loadAudit();
    } catch (e) {
      toast('Eklenemedi: ' + e.message, 'bad');
    }
  });
}

async function loadNotifications() {
  try {
    const n = await api('/api/settings/notifications');
    if ($('#notifOn')) $('#notifOn').checked = Boolean(n.enabled);
    if ($('#notifTo')) $('#notifTo').value = (n.recipients ?? []).join(', ');
    const box = $('#notifLast');
    if (box) {
      box.textContent = n.last_run
        ? `son tarama: ${new Date(n.last_run.at).toLocaleString('tr-TR')} · ${n.last_run.events ?? 0} uyarı · ${n.last_run.sent ?? 0} e-posta`
        : 'henüz taranmadı';
    }
  } catch {
    /* yönetici değilse */
  }
}

async function loadApprovals() {
  const box = $('#aprList');
  const sid = state.activeSession?.session_id;
  if (!box || !sid) return;
  try {
    const s = await api('/api/settings/approvals');
    if ($('#aprOn')) $('#aprOn').checked = Boolean(s.two_person);
    const r = await api(`/api/sessions/${sid}/approvals`);
    const pending = r.pending ?? [];
    box.innerHTML = pending.length
      ? `<table><thead><tr><th>Talep</th><th>Hedef</th><th>Talep eden</th><th>Zaman</th><th></th></tr></thead><tbody>
          ${pending
            .map(
              (a) => `<tr data-id="${esc(a.id)}">
                <td>${esc(a.type)}</td>
                <td class="mono">${esc(a.target)}</td>
                <td>${esc(a.requested_by)}</td>
                <td>${new Date(a.requested_at).toLocaleString('tr-TR')}</td>
                <td><button class="ghost-btn apr-ok">onayla</button>
                    <button class="ghost-btn apr-no">reddet</button></td>
              </tr>`,
            )
            .join('')}
        </tbody></table>`
      : '<span class="sub">Bekleyen talep yok.</span>';

    box.querySelectorAll('tr[data-id]').forEach((tr) => {
      const decide = async (decision) => {
        try {
          await api(`/api/sessions/${sid}/approvals/${tr.dataset.id}`, {
            method: 'POST',
            body: JSON.stringify({ decision }),
          });
          toast(decision === 'approved' ? 'Talep onaylandı ve uygulandı' : 'Talep reddedildi', 'ok');
          loadApprovals();
          loadAudit();
        } catch (e) {
          toast('Karar verilemedi: ' + e.message, 'bad');
        }
      };
      tr.querySelector('.apr-ok')?.addEventListener('click', () => decide('approved'));
      tr.querySelector('.apr-no')?.addEventListener('click', () => decide('rejected'));
    });
  } catch (e) {
    box.textContent = 'Talepler yüklenemedi: ' + e.message;
  }
}

async function loadUsers() {
  try {
    const r = await api('/api/users');
    const body = $('#userBody');
    if (!body) return;
    body.innerHTML = r.users
      .map(
        (u) => `<tr><td class="mono">${esc(u.username)}</td><td>${esc(u.name ?? '')}</td>
        <td><select class="u-role" data-id="${esc(u.id)}" ${u.username === state.user.username ? 'disabled' : ''}>
          <option value="user" ${u.role === 'user' ? 'selected' : ''}>kullanıcı</option>
          <option value="auditor" ${u.role === 'auditor' ? 'selected' : ''}>denetçi</option>
          <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>yönetici</option>
        </select></td>
        <td>${u.last_login ? new Date(u.last_login).toLocaleString('tr-TR') : '—'}</td>
        <td>${u.username === state.user.username
          ? '<span class="sub">siz</span>'
          : `<button class="ghost-btn u-pw" data-id="${esc(u.id)}" data-name="${esc(u.username)}">parola sıfırla</button>
             <button class="ghost-btn u-link" data-id="${esc(u.id)}" data-name="${esc(u.username)}">sıfırlama bağlantısı</button>
             <button class="ghost-btn u-invite" data-id="${esc(u.id)}" data-name="${esc(u.username)}">davet gönder</button>
             <button class="ghost-btn u-del" data-id="${esc(u.id)}">sil</button>`}</td></tr>`,
      )
      .join('');
    document.querySelectorAll('.u-role').forEach((sel) =>
      sel.addEventListener('change', async () => {
        try {
          await api('/api/users/' + sel.dataset.id, { method: 'PATCH', body: JSON.stringify({ role: sel.value }) });
          toast('Rol güncellendi', 'ok');
          loadUsers();
          loadAudit();
        } catch (e) {
          toast('Rol değiştirilemedi: ' + e.message, 'bad');
          loadUsers();
        }
      }),
    );
    document.querySelectorAll('.u-invite').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const r = await api('/api/users/' + b.dataset.id + '/reset-link', {
            method: 'POST',
            body: JSON.stringify({ send_email: true }),
          });
          if (r.email?.sent) toast('Davet e-postası gönderildi', 'ok');
          else toast('E-posta gönderilemedi: ' + (r.email?.error ?? 'bilinmeyen') + ' — bağlantı panoya kopyalandı', 'bad');
          if (r.url) await navigator.clipboard?.writeText(location.origin + r.url).catch(() => {});
          loadAudit();
        } catch (e) {
          toast('Davet gönderilemedi: ' + e.message, 'bad');
        }
      }),
    );
    document.querySelectorAll('.u-link').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const r = await api('/api/users/' + b.dataset.id + '/reset-link', { method: 'POST', body: '{}' });
          const url = location.origin + r.url;
          await navigator.clipboard?.writeText(url).catch(() => {});
          alert(`${b.dataset.name} için tek kullanımlık bağlantı (30 dk):\n\n${url}\n\nPanoya kopyalandı (izin varsa).`);
          loadAudit();
        } catch (e) {
          toast('Bağlantı üretilemedi: ' + e.message, 'bad');
        }
      }),
    );
    document.querySelectorAll('.u-pw').forEach((b) =>
      b.addEventListener('click', async () => {
        const yeni = prompt(`${b.dataset.name} için yeni parola (en az 8 karakter):`);
        if (!yeni) return;
        try {
          await api('/api/users/' + b.dataset.id, { method: 'PATCH', body: JSON.stringify({ password: yeni }) });
          toast('Parola sıfırlandı', 'ok');
          loadAudit();
        } catch (e) {
          toast('Sıfırlanamadı: ' + e.message, 'bad');
        }
      }),
    );
    document.querySelectorAll('.u-del').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api('/api/users/' + b.dataset.id, { method: 'DELETE' });
          toast('Kullanıcı silindi', 'ok');
          loadUsers();
          loadAudit();
        } catch (e) {
          toast('Silinemedi: ' + e.message, 'bad');
        }
      }),
    );
  } catch (e) {
    toast(e.message, 'bad');
  }
}

async function loadAudit() {
  try {
    const r = await api('/api/audit');
    const box = $('#auditBody');
    if (!box) return;
    box.innerHTML = r.entries.length
      ? `<table><thead><tr><th>Zaman</th><th>Kullanıcı</th><th>İşlem</th><th>Hedef</th></tr></thead><tbody>
        ${r.entries.map((e) => `<tr><td>${new Date(e.at).toLocaleString('tr-TR')}</td><td>${esc(e.user)}</td><td>${esc(e.action)}</td><td class="mono">${esc(e.target ?? '')}</td></tr>`).join('')}
      </tbody></table>`
      : '<span class="sub">Kayıt yok.</span>';
  } catch {
    /* yönetici değilse */
  }
}


function viewKurulum() {
  const s = state.activeSession;
  if (!s) return noSession('Kuruluma başlamak için bir oturum gerekir.');
  const step = (s.current_phase || 'C1').replace('C', '');
  return `
    <div class="card">
      <h2>Kurulum sihirbazı</h2>
      <p class="sub">Sıradaki adım: <b>${esc(s.current_phase || 'C1')}</b> · ${esc(PHASE_LABELS[s.current_phase] || '')}</p>
      <div class="actions">
        <button class="ghost-btn" data-gate="C1">1. adımı denetle</button>
        <button class="ghost-btn" data-gate="C2">2. adımı denetle</button>
        <button class="ghost-btn" data-gate="C3">3. adımı denetle</button>
        <button class="ghost-btn" data-gate="C4">4. adımı denetle</button>
        <button class="ghost-btn" data-gate="C5">5. adımı denetle</button>
        <button class="ghost-btn" data-gate="C6">6. adımı denetle</button>
      </div>
      <div id="gateResult" style="margin-top:12px"></div>
    </div>

    <div class="card">
      <h2>Adım 1 · Hizmetleriniz</h2>
      <p class="sub">Kritik hizmetlerinizi ve sahiplerini girin. En az bir hizmet gerekir.</p>
      <table id="svcTable">
        <thead><tr><th>Hizmet adı</th><th>Sahibi</th><th>Kritik mi</th><th></th></tr></thead>
        <tbody>
          <tr><td><input class="svc-name" placeholder="Ödeme hizmetleri"></td><td><input class="svc-owner" placeholder="Ödeme Direktörü"></td>
            <td><input type="checkbox" class="svc-crit" checked></td><td><button class="ghost-btn svc-del">sil</button></td></tr>
          <tr><td><input class="svc-name" placeholder="Mevduat işlemleri"></td><td><input class="svc-owner" placeholder="Bireysel Bankacılık"></td>
            <td><input type="checkbox" class="svc-crit" checked></td><td><button class="ghost-btn svc-del">sil</button></td></tr>
        </tbody>
      </table>
      <div class="actions">
        <button class="ghost-btn" id="svcAdd">+ satır ekle</button>
        <button class="primary" id="svcSave">Hizmetleri kaydet</button>
      </div>
      <div id="svcResult"></div>
    </div>

    <div class="card">
      <h2>Adım 2 · Kesinti toleransları</h2>
      <p class="sub">Her hizmet için kabul edilebilir kesinti süreleri (saat).</p>
      <div id="tolRows"></div>
      <div class="actions">
        <button class="ghost-btn" id="tolLoad">Hizmetleri getir</button>
        <button class="primary" id="tolSave">Toleransları kaydet</button>
      </div>
      <div class="row" style="margin-top:14px"><label>Yıllık kesinti sınırı (dakika)</label><input id="tolRisk" type="number" value="240"></div>
      <div id="tolResult"></div>
    </div>

    <div class="card">
      <h2>Adım 3 · Varlık ve sorumlu eşlemesi</h2>
      <p class="sub">Envanter ve sorumlular tamamsa görev eşlemesini oluşturun.</p>
      <div id="step3Info" class="sub">yükleniyor…</div>
      <div class="actions">
        <button class="primary" id="mapBuild">Görev eşlemesini oluştur</button>
        <a class="ghost" href="#envanter" style="padding:8px 14px">Envanter</a>
        <a class="ghost" href="#ajanlar" style="padding:8px 14px">Sorumlular</a>
      </div>
      <div id="mapResult"></div>
    </div>

    <div class="card">
      <h2>Adım 4 · Senaryo testleri</h2>
      <p class="sub">Her senaryo için ölçüm sonucunu girin. Üç senaryo tamamlanınca adım kapanır.</p>
      <table id="scnTable">
        <thead><tr><th>Senaryo</th><th>Doğruluk %</th><th>SLA ihlali</th><th>Hash zinciri</th></tr></thead>
        <tbody>
          <tr><td>Büyük olay</td><td><input class="scn-acc" type="number" min="0" max="100" value="100"></td><td><input class="scn-sla" type="number" min="0" value="0"></td><td><input type="checkbox" class="scn-chain" checked></td></tr>
          <tr><td>Tedarikçi çıkışı</td><td><input class="scn-acc" type="number" min="0" max="100" value="100"></td><td><input class="scn-sla" type="number" min="0" value="0"></td><td><input type="checkbox" class="scn-chain" checked></td></tr>
          <tr><td>Regülatör talebi</td><td><input class="scn-acc" type="number" min="0" max="100" value="100"></td><td><input class="scn-sla" type="number" min="0" value="0"></td><td><input type="checkbox" class="scn-chain" checked></td></tr>
        </tbody>
      </table>
      <div class="actions"><button class="primary" id="scnSave">Sonuçları kaydet</button></div>
      <div id="scnResult"></div>
    </div>

    <div class="card">
      <h2>Adım 5 · Öz değerlendirme</h2>
      <p class="sub">Her DORA maddesi için kapsama durumunu işaretleyin, bağımsız doğrulayanı yazın.</p>
      <div id="artList" class="sub">yükleniyor…</div>
      <div class="row" style="margin-top:12px"><label>Bağımsız doğrulayan</label><input id="revName" placeholder="ad soyad"></div>
      <div class="row"><label>Kabul edilen riskler</label><input id="riskAcc" placeholder="virgülle ayırın (boş bırakılabilir)"></div>
      <div class="actions"><button class="primary" id="asmSave">Değerlendirmeyi kaydet</button></div>
      <div id="asmResult"></div>
    </div>

    <div class="card">
      <h2>Adım 6 · Canlıya geçiş</h2>
      <p class="sub">Ajan otonomi seviyeleri ve geçiş ölçütleri. Üretim için ticari lisans gerekir.</p>
      <div id="autoList" class="sub">yükleniyor…</div>
      <div class="grid k3" style="margin-top:14px">
        <div><label class="sub">Gölge mod (gün)</label><input id="shadowDays" type="number" min="0" value="14"></div>
        <div><label class="sub">Yarı-otomatik (gün)</label><input id="semiDays" type="number" min="0" value="30"></div>
        <div><label class="sub">Yıllık gözden geçirme</label><input id="reviewDate" type="date"></div>
      </div>
      <div class="actions">
        <label class="sub"><input type="checkbox" id="mosChk" style="width:auto"> MOS panosu hazır</label>
        <label class="sub"><input type="checkbox" id="regChk" style="width:auto"> Düzenleme izleme ajanı aktif</label>
        <button class="primary" id="liveSave">Geçiş kaydını kaydet</button>
      </div>
      <div id="liveResult"></div>
      <h2 style="margin-top:18px">Lisans</h2>
      <p class="sub">Ticari lisans anahtarını yapıştırın (DORA-LIC-v1…). Deneme modunda 6. adım kapanmaz.</p>
      <textarea id="licToken" placeholder="DORA-LIC-v1.…" style="min-height:80px"></textarea>
      <div class="actions"><button class="ghost-btn" id="licSave">Lisansı etkinleştir</button></div>
      <div id="licResult"></div>
    </div>

    <div class="card">
      <h2>Kanıt paketi</h2>
      <p class="sub">Altı adımın tüm kayıtlarını tek zip dosyasında toplar; her dosyanın sha256 özeti ve
        hash zinciri manifestte yer alır, paket kurumun kanıt anahtarıyla imzalanır.</p>
      <div class="actions">
        <button class="primary" id="expBuild">Paketi oluştur</button>
        <a class="ghost" id="expDownload" style="display:none;padding:8px 14px" href="#">İndir</a>
      </div>
      <div id="expResult"></div>
      <div class="actions" style="margin-top:12px">
        <a class="ghost" id="repPdf" style="padding:8px 14px" href="#">Yonetim raporu (PDF)</a>
        <span class="sub">Kurum, fazlar, olaylar, sureler, onaylar, kapsama ozeti</span>
      </div>
    </div>`;
}

function bindKurulum() {
  const sid = state.activeSession?.session_id;
  const rowHtml = (name = '', owner = '', crit = true) => `
    <tr><td><input class="svc-name" value="${esc(name)}" placeholder="Hizmet adı"></td>
    <td><input class="svc-owner" value="${esc(owner)}" placeholder="Sahibi"></td>
    <td><input type="checkbox" class="svc-crit" ${crit ? 'checked' : ''}></td>
    <td><button class="ghost-btn svc-del">sil</button></td></tr>`;

  $('#svcAdd')?.addEventListener('click', () => {
    $('#svcTable tbody').insertAdjacentHTML('beforeend', rowHtml());
    document.querySelectorAll('.svc-del').forEach((b) => (b.onclick = () => b.closest('tr').remove()));
  });
  document.querySelectorAll('.svc-del').forEach((b) => (b.onclick = () => b.closest('tr').remove()));

  $('#svcSave')?.addEventListener('click', async () => {
    const services = [...document.querySelectorAll('#svcTable tbody tr')]
      .map((tr) => ({
        name: tr.querySelector('.svc-name').value.trim(),
        owner: tr.querySelector('.svc-owner').value.trim(),
        critical: tr.querySelector('.svc-crit').checked,
      }))
      .filter((s) => s.name);
    if (!services.length) return toast('En az bir hizmet adı girin', 'bad');
    try {
      const r = await api(`/api/sessions/${sid}/services`, { method: 'POST', body: JSON.stringify({ services }) });
      toast(`${r.count} hizmet kaydedildi`, 'ok');
      $('#svcResult').innerHTML = `<div class="sub" style="margin-top:10px">Kaydedildi: ${r.count} hizmet</div>`;
      loadTolerances();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#tolLoad')?.addEventListener('click', loadTolerances);
  $('#tolSave')?.addEventListener('click', async () => {
    const rows = [...document.querySelectorAll('.tol-row')].map((tr) => ({
      service: tr.dataset.service,
      mtd_hours: Number(tr.querySelector('.tol-mtd').value) || 0,
      rto_hours: Number(tr.querySelector('.tol-rto').value) || 0,
      rpo_hours: Number(tr.querySelector('.tol-rpo').value) || 0,
    }));
    if (!rows.length) return toast('Önce hizmetleri yükleyin', 'bad');
    try {
      await api(`/api/sessions/${sid}/tolerances`, {
        method: 'POST',
        body: JSON.stringify({
          tolerances: rows,
          thresholds: [{ metric: 'yillik_kesinti_dk', max: Number($('#tolRisk')?.value) || 240 }],
        }),
      });
      toast('Toleranslar kaydedildi', 'ok');
      await loadState();
      render();
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  document.querySelectorAll('[data-gate]').forEach((b) =>
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const r = await api(`/api/sessions/${sid}/gate/${b.dataset.gate}`, { method: 'POST', body: '{}' });
        showGate(b.dataset.gate, r.results, true);
      } catch (e) {
        // 422 gövdesinde sonuçlar var
        const msg = String(e.message || '');
        toast('Kapı geçilmedi', 'bad');
        try {
          const raw = await fetch(`/api/sessions/${sid}/gate/${b.dataset.gate}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dora-CSRF': '1' }, body: '{}' });
          const body = await raw.json();
          showGate(b.dataset.gate, body.results ?? [], Boolean(body.ok));
        } catch {
          showGate(b.dataset.gate, [{ id: '-', passed: false, detail: msg }], false);
        }
      } finally {
        b.disabled = false;
      }
    }),
  );
  loadServices();
  loadTolerances();
  loadStep3();
  loadScenarios();
  loadArticles();
  loadAssessment();
  loadAutonomy();
  loadStep6Values();
  bindKurulumSteps(sid);
}

function showGate(phase, results, ok) {
  const box = $('#gateResult');
  if (!box) return;
  box.innerHTML = `<div class="card" style="background:#0f1626">
    <h2>${esc(PHASE_LABELS[phase] || phase)} · ${ok ? '<span class="ok">geçti</span>' : '<span class="bad">eksik var</span>'}</h2>
    <table><tbody>
      ${(results || [])
        .map(
          (r) => `<tr><td style="width:30px">${r.passed ? '<span class="ok">✔</span>' : '<span class="bad">✘</span>'}</td>
          <td>${esc(r.detail)}</td>${isAdmin() ? `<td class="mono" style="width:70px">${esc(r.id)}</td>` : ''}</tr>`,
        )
        .join('')}
    </tbody></table>
  </div>`;
}


const SCENARIO_NAMES = ['Büyük olay', 'Tedarikçi çıkışı', 'Regülatör talebi'];
const AUTONOMY_LABELS = {
  observe: 'Yalnız izler',
  recommend: 'Önerir',
  act_with_approval: 'Onayla uygular',
  act_autonomous: 'Otonom',
};

async function loadStep3() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  let inv = 0, agents = 0;
  try {
    const a = await api(`/api/sessions/${sid}/artifacts/ict-inventory.json`);
    inv = Array.isArray(a.value?.assets) ? a.value.assets.length : 0;
  } catch { /* yok */ }
  try {
    const b = await api(`/api/sessions/${sid}/artifacts/agent-activation.json`);
    agents = Array.isArray(b.value?.activated) ? b.value.activated.length : 0;
  } catch { /* yok */ }
  const box = $('#step3Info');
  if (box) box.innerHTML = `Envanterde <b>${inv}</b> varlık · <b>${agents}</b> sorumlu ajan tanımlı`;
}

async function loadArticles() {
  const box = $('#artList');
  if (!box) return;
  try {
    const r = await api('/api/catalog/articles');
    const sid = state.activeSession?.session_id;
    let existing = {};
    try {
      const c = await api(`/api/sessions/${sid}/artifacts/coverage-matrix.json`);
      existing = Object.fromEntries((c.value.articles ?? []).map((a) => [a.id, a.status]));
    } catch { /* yok */ }
    box.innerHTML = `<table><thead><tr><th>Madde</th><th>Başlık</th><th>Durum</th></tr></thead><tbody>
      ${r.articles
        .map(
          (a) => `<tr><td class="mono">${esc(a.id)}</td><td>${esc(a.title)}</td>
          <td><select class="art-status" data-id="${esc(a.id)}">
            ${['covered', 'partial', 'gap']
              .map((s) => `<option value="${s}" ${(existing[a.id] ?? a.status) === s ? 'selected' : ''}>${{ covered: 'kapsandı', partial: 'kısmi', gap: 'boşluk' }[s]}</option>`)
              .join('')}
          </select></td></tr>`,
        )
        .join('')}
    </tbody></table>`;
  } catch (e) {
    box.textContent = 'Maddeler yüklenemedi: ' + e.message;
  }
}

function loadAutonomy() {
  const box = $('#autoList');
  if (!box) return;
  box.innerHTML = `<table><thead><tr><th>Görev</th><th>Otonomi seviyesi</th></tr></thead><tbody>
    ${state.roles
      .map(
        (r) => `<tr><td>${esc(r.name?.tr ?? r.id)}</td>
        <td><select class="auto-level" data-id="${esc(r.id)}">
          ${Object.entries(AUTONOMY_LABELS)
            .map(([v, l]) => `<option value="${v}" ${v === 'recommend' ? 'selected' : ''}>${l}</option>`)
            .join('')}
        </select></td></tr>`,
      )
      .join('')}
  </tbody></table>`;
}

async function loadStep6Values() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  try {
    const g = await api(`/api/sessions/${sid}/artifacts/go-live.json`);
    if ($('#shadowDays')) $('#shadowDays').value = g.value.shadow_days ?? 14;
    if ($('#semiDays')) $('#semiDays').value = g.value.semi_auto_days ?? 30;
    if ($('#reviewDate')) $('#reviewDate').value = g.value.annual_review_date ?? '';
    if ($('#mosChk')) $('#mosChk').checked = Boolean(g.value.mos_dashboard);
    if ($('#regChk')) $('#regChk').checked = Boolean(g.value.regwatch_agent);
  } catch { /* yok */ }
  try {
    const a = await api(`/api/sessions/${sid}/artifacts/autonomy-grant.json`);
    const map = Object.fromEntries((a.value.grants ?? []).map((g) => [g.role, g.level]));
    document.querySelectorAll('.auto-level').forEach((sel) => {
      if (map[sel.dataset.id]) sel.value = map[sel.dataset.id];
    });
  } catch { /* yok */ }
}


function viewSiem() {
  const s = state.activeSession;
  if (!s) return noSession('SIEM olaylarını görmek için kurulum oturumu gerekir.');
  const siem = (state.settings.integrations || []).find((i) => i.id === 'siem');
  return `
    <div class="card">
      <h2>SIEM olayları</h2>
      <p class="sub">Bağlantı: ${siem?.vendor ? esc(siem.vendor) : 'ürün seçilmedi'} · ${siem?.endpoint ? esc(siem.endpoint) : 'adres yok'}</p>
      <div class="grid k3">
        <div><label class="sub">Sorgu (ürün dilinde, isteğe bağlı)</label><input id="siemQuery" placeholder="index=security severity=high"></div>
        <div><label class="sub">Son kaç dakika</label><input id="siemSince" type="number" value="1440" min="5"></div>
        <div><label class="sub">En fazla olay</label><input id="siemLimit" type="number" value="100" min="1" max="500"></div>
      </div>
      <div class="actions">
        <button class="primary" id="siemFetch">Olayları çek</button>
        <a class="ghost" href="#entegrasyonlar" style="padding:8px 14px">Bağlantıyı düzenle</a>
      </div>
      <div id="siemResult"></div>
    </div>

    <div class="card">
      <h2>Olay kayıtları</h2>
      <p class="sub">Yüksek önemli olaylardan taslak DORA kaydı üretin; eksik alanları doldurup aktif kayda yükseltin.</p>
      <div class="actions">
        <label class="sub">En düşük önem</label>
        <select id="incSev" style="max-width:140px">
          <option value="high" selected>yüksek</option>
          <option value="medium">orta</option>
          <option value="low">düşük</option>
        </select>
        <button class="primary" id="incDraft">Taslak kayıt oluştur</button>
      </div>
      <div id="incResult"></div>
      <div id="incHist" style="margin-top:12px"></div>
    </div>

    <div class="card">
      <h2>Raporlama süreleri</h2>
      <p class="sub">DORA: ilk bildirim 4 saat, ara rapor 72 saat, nihai rapor 1 ay (tespit anından itibaren).
        Geçen süreler kırmızı, son %25 turuncu gösterilir.</p>
      <div class="actions"><button class="ghost-btn" id="dlRefresh">Yenile</button></div>
      <div id="dlList" class="sub" style="margin-top:12px">yükleniyor…</div>
    </div>

    <div class="card">
      <h2>Olay kuralları</h2>
      <p class="sub">Hangi olayların kayıt açacağını belirleyen anahtar kelimeler. Virgülle birden fazla yazılabilir.</p>
      <div id="rulesList" class="sub">yükleniyor…</div>
      <div class="actions">
        <button class="ghost-btn" id="ruleAdd">+ kural ekle</button>
        <button class="primary" id="ruleSave">Kuralları kaydet</button>
      </div>
    </div>

    <div class="card">
      <h2>Zamanlanmış çekme</h2>
      <p class="sub">Açıkken sunucu belirli aralıkla SIEM'i çeker ve taslak kayıt üretir.</p>
      <div class="grid k3">
        <div><label class="sub"><input type="checkbox" id="schedOn" style="width:auto"> Etkin</label></div>
        <div><label class="sub">Aralık (dakika)</label><input id="schedMin" type="number" min="1" max="1440" value="60"></div>
        <div><label class="sub">En düşük önem</label>
          <select id="schedSev"><option value="high">yüksek</option><option value="medium">orta</option><option value="low">düşük</option></select>
        </div>
      </div>
      <div class="actions">
        <button class="primary" id="schedSave">Kaydet</button>
        <button class="ghost-btn" id="schedRun">Şimdi çalıştır</button>
        <span class="sub" id="schedLast"></span>
      </div>
    </div>`;
}

function bindSiem() {
  const sid = state.activeSession?.session_id;
  $('#siemFetch')?.addEventListener('click', async () => {
    const btn = $('#siemFetch');
    btn.disabled = true;
    btn.textContent = 'çekiliyor…';
    try {
      const r = await api(`/api/sessions/${sid}/siem/fetch`, {
        method: 'POST',
        body: JSON.stringify({
          query: $('#siemQuery').value.trim() || undefined,
          since_minutes: Number($('#siemSince').value) || 1440,
          limit: Number($('#siemLimit').value) || 100,
        }),
      });
      toast(`${r.count} olay çekildi (${r.vendor})`, 'ok');
      renderSiemTable(r);
    } catch (e) {
      toast('Çekilemedi: ' + e.message, 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Olayları çek';
    }
  });
  loadSiem();
  loadIncidents();
  loadDeadlines();
  $('#dlRefresh')?.addEventListener('click', loadDeadlines);
  loadRules();
  loadSchedule();

  $('#ruleAdd')?.addEventListener('click', () => addRuleRow({ keys: [], reason: '', dataLoss: false, unauthorized: false }));

  $('#ruleSave')?.addEventListener('click', async () => {
    const rules = [...document.querySelectorAll('.rule-row')]
      .map((row) => ({
        keys: row.querySelector('.rule-keys').value.split(',').map((x) => x.trim()).filter(Boolean),
        reason: row.querySelector('.rule-reason').value.trim(),
        dataLoss: row.querySelector('.rule-dl').checked,
        unauthorized: row.querySelector('.rule-un').checked,
      }))
      .filter((r) => r.keys.length);
    try {
      const r = await api('/api/settings/siem-rules', { method: 'PUT', body: JSON.stringify({ rules }) });
      toast(`${r.rules.length} kural kaydedildi`, 'ok');
      renderRules(r.rules);
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#schedSave')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/settings/schedule', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: $('#schedOn').checked,
          interval_minutes: Number($('#schedMin').value),
          min_severity: $('#schedSev').value,
        }),
      });
      toast(r.enabled ? `Zamanlanmış çekme açık (${r.interval_minutes} dk)` : 'Zamanlanmış çekme kapalı', 'ok');
      renderSchedLast(r.last_run);
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#schedRun')?.addEventListener('click', async () => {
    const btn = $('#schedRun');
    btn.disabled = true;
    try {
      const r = await api('/api/settings/schedule/run', { method: 'POST', body: '{}' });
      toast(`Çalıştı: ${r.fetched} olay, ${r.created} kayıt`, 'ok');
      renderSchedLast(r);
      loadIncidents();
      loadSiem();
    } catch (e) {
      toast('Çalıştırılamadı: ' + e.message, 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  $('#incDraft')?.addEventListener('click', async () => {
    try {
      const r = await api(`/api/sessions/${sid}/incidents`, {
        method: 'POST',
        body: JSON.stringify({ min_severity: $('#incSev').value }),
      });
      toast(`${r.added} taslak kayıt (${r.total} toplam)`, 'ok');
      renderIncidents(r.incidents.length ? r.incidents : await fetchIncidents());
    } catch (e) {
      toast('Oluşturulamadı: ' + e.message, 'bad');
    }
  });
}

const DL_STEPS = [
  ['initial', 'İlk (4s)'],
  ['intermediate', 'Ara (72s)'],
  ['final', 'Nihai (1 ay)'],
];

function dlChip(state, label, remaining) {
  const cls = state === 'done' ? 'ok' : state === 'overdue' ? 'bad' : state === 'due_soon' ? 'warn' : '';
  const text = state === 'done' ? 'gönderildi' : state === 'overdue' ? 'GECİKTİ ' + remaining : remaining;
  return `<span class="pill ${cls}" title="${esc(label)}">${esc(label)}: ${esc(text)}</span>`;
}

async function loadDeadlines() {
  const box = $('#dlList');
  const sid = state.activeSession?.session_id;
  if (!box || !sid) return;
  try {
    const r = await api(`/api/sessions/${sid}/incidents`);
    const list = (r.incidents ?? []).filter((i) => i.reporting_status);
    if (!list.length) {
      box.innerHTML = '<span class="sub">Raporlama takibi olan olay yok (önce taslak kayıt oluşturun).</span>';
      return;
    }
    const human = (ms) => {
      if (ms === null || ms === undefined) return '—';
      const abs = Math.abs(ms);
      const h = Math.floor(abs / 3600000);
      const d = Math.floor(h / 24);
      return (ms < 0 ? '-' : '') + (d > 0 ? `${d}g ${h % 24}s` : `${h}s`);
    };
    box.innerHTML = `<table><thead><tr><th>Kayıt</th><th>Durum</th><th>Süreler</th><th></th></tr></thead><tbody>
      ${list
        .map((i) => {
          const st = i.reporting_status;
          const chips = DL_STEPS.map(([k, label]) => dlChip(st[k]?.state, label, human(st[k]?.remaining_ms))).join(' ');
          const open = DL_STEPS.filter(([k]) => st[k]?.state !== 'done');
          return `<tr data-id="${esc(i.incident_id)}">
            <td class="mono">${esc(i.incident_id)}<br><span class="sub">${esc((i.title ?? '').slice(0, 36))}</span></td>
            <td><span class="pill ${i.status === 'open' ? 'ok' : ''}">${esc(i.status ?? 'draft')}</span></td>
            <td>${chips}</td>
            <td>${open
              .map(([k, label]) => `<button class="ghost-btn dl-mark" data-step="${k}">${esc(label)} gönderildi</button>`)
              .join(' ')}</td>
          </tr>`;
        })
        .join('')}
    </tbody></table>`;

    box.querySelectorAll('tr[data-id]').forEach((tr) => {
      tr.querySelectorAll('.dl-mark').forEach((btn) =>
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/sessions/${sid}/reporting/${btn.dataset.step}`, {
              method: 'POST',
              body: JSON.stringify({ incident_id: tr.dataset.id }),
            });
            toast('Rapor gönderildi olarak işaretlendi', 'ok');
            loadDeadlines();
            loadIncidents();
          } catch (e) {
            toast('İşaretlenemedi: ' + e.message, 'bad');
          }
        }),
      );
    });
  } catch (e) {
    box.textContent = 'Süreler yüklenemedi: ' + e.message;
  }
}

async function loadRules() {
  try {
    const r = await api('/api/settings/siem-rules');
    renderRules(r.rules);
  } catch (e) {
    const box = $('#rulesList');
    if (box) box.textContent = 'Kurallar yüklenemedi: ' + e.message;
  }
}

function renderRules(rules) {
  const box = $('#rulesList');
  if (!box) return;
  box.innerHTML = (rules ?? []).map((r) => ruleRowHtml(r)).join('');
  box.querySelectorAll('.rule-del').forEach((b) => (b.onclick = () => b.closest('.rule-row').remove()));
}

function ruleRowHtml(r) {
  return `<div class="rule-row" style="display:grid;grid-template-columns:2fr 2fr auto auto auto;gap:8px;margin:8px 0;align-items:center">
    <input class="rule-keys" value="${esc((r.keys ?? []).join(', '))}" placeholder="ransomware, fidye">
    <input class="rule-reason" value="${esc(r.reason ?? '')}" placeholder="açıklama">
    <label class="sub"><input type="checkbox" class="rule-dl" style="width:auto" ${r.dataLoss ? 'checked' : ''}> veri</label>
    <label class="sub"><input type="checkbox" class="rule-un" style="width:auto" ${r.unauthorized ? 'checked' : ''}> yetki</label>
    <button class="ghost-btn rule-del">sil</button>
  </div>`;
}

function addRuleRow(r) {
  const box = $('#rulesList');
  if (!box) return;
  box.insertAdjacentHTML('beforeend', ruleRowHtml(r));
  const last = box.lastElementChild;
  last.querySelector('.rule-del').onclick = () => last.remove();
}

async function loadSchedule() {
  try {
    const s = await api('/api/settings/schedule');
    if ($('#schedOn')) $('#schedOn').checked = Boolean(s.enabled);
    if ($('#schedMin')) $('#schedMin').value = s.interval_minutes ?? 60;
    if ($('#schedSev')) $('#schedSev').value = s.min_severity ?? 'high';
    renderSchedLast(s.last_run);
  } catch {
    /* yönetici değilse */
  }
}

function renderSchedLast(lr) {
  const box = $('#schedLast');
  if (!box) return;
  box.textContent = lr
    ? `son çalışma: ${new Date(lr.at).toLocaleString('tr-TR')} · ${lr.fetched ?? 0} olay · ${lr.created ?? 0} kayıt${lr.error ? ' · hata: ' + lr.error : ''}`
    : 'henüz çalışmadı';
}

async function fetchIncidents() {
  try {
    const r = await api(`/api/sessions/${state.activeSession.session_id}/incidents`);
    return r.incidents ?? [];
  } catch {
    return [];
  }
}

async function loadIncidents() {
  renderIncidents(await fetchIncidents());
}

function renderIncidents(list) {
  const box = $('#incResult');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = '<p class="sub" style="margin-top:12px">Henüz olay kaydı yok.</p>';
    return;
  }
  box.innerHTML = `<table style="margin-top:14px"><thead><tr>
      <th>Kayıt</th><th>Önem</th><th>Müşteri</th><th>Kesinti (dk)</th><th>Etki (EUR)</th>
      <th>Veri</th><th>Yetkisiz</th><th>Sınıf</th><th></th></tr></thead><tbody>
      ${list
        .map(
          (i) => `<tr data-id="${esc(i.incident_id)}">
            <td class="mono">${esc(i.incident_id)}<br><span class="sub">${esc((i.title ?? '').slice(0, 40))}</span></td>
            <td><span class="pill ${i.severity === 'high' ? 'bad' : i.severity === 'medium' ? 'warn' : ''}">${esc(i.severity)}</span></td>
            <td><input class="inc-num" data-f="affected_customers" type="number" value="${i.affected_customers ?? ''}" style="width:110px"></td>
            <td><input class="inc-num" data-f="outage_minutes" type="number" value="${i.outage_minutes ?? ''}" style="width:90px"></td>
            <td><input class="inc-num" data-f="economic_impact_eur" type="number" value="${i.economic_impact_eur ?? ''}" style="width:120px"></td>
            <td><input type="checkbox" class="inc-chk" data-f="data_loss" ${i.data_loss ? 'checked' : ''}></td>
            <td><input type="checkbox" class="inc-chk" data-f="unauthorized_access" ${i.unauthorized_access ? 'checked' : ''}></td>
            <td><select class="inc-cls" style="width:110px">
              ${['unclassified', 'major', 'not_major']
                .map((c) => `<option value="${c}" ${i.classification === c ? 'selected' : ''}>${c}</option>`)
                .join('')}
            </select></td>
            <td><button class="ghost-btn inc-save">kaydet</button>
                <button class="ghost-btn inc-promote">aktif yap</button>
                <button class="ghost-btn inc-hist">geçmiş</button></td>
          </tr>`,
        )
        .join('')}
    </tbody></table>`;

  box.querySelectorAll('tr[data-id]').forEach((tr) => {
    const id = tr.dataset.id;
    const collect = () => {
      const body = { classification: tr.querySelector('.inc-cls').value };
      tr.querySelectorAll('.inc-num').forEach((i) => (body[i.dataset.f] = i.value === '' ? null : Number(i.value)));
      tr.querySelectorAll('.inc-chk').forEach((c) => (body[c.dataset.f] = c.checked));
      return body;
    };
    tr.querySelector('.inc-save')?.addEventListener('click', async () => {
      try {
        await api(`/api/sessions/${state.activeSession.session_id}/incidents/${id}`, { method: 'PATCH', body: JSON.stringify(collect()) });
        toast('Kayıt güncellendi', 'ok');
      } catch (e) {
        toast('Kaydedilemedi: ' + e.message, 'bad');
      }
    });
    tr.querySelector('.inc-hist')?.addEventListener('click', async () => {
      const box = $('#incHist');
      if (!box) return;
      try {
        const r = await api(`/api/sessions/${state.activeSession.session_id}/incidents`);
        const inc = (r.incidents ?? []).find((x) => x.incident_id === id);
        const tl = inc?.timeline ?? [];
        box.innerHTML = `<div class="card" style="background:#0f1626">
          <h2>${esc(id)} · geçmiş</h2>
          ${tl.length
            ? `<table><thead><tr><th>Zaman</th><th>Kim</th><th>İşlem</th><th>Detay</th></tr></thead><tbody>
                ${tl
                  .slice()
                  .reverse()
                  .map((e) => `<tr><td>${new Date(e.at).toLocaleString('tr-TR')}</td><td>${esc(e.by)}</td>
                    <td class="mono">${esc(e.action)}</td><td>${esc(e.detail ?? '')}</td></tr>`)
                  .join('')}
              </tbody></table>`
            : '<span class="sub">Kayıt yok.</span>'}
        </div>`;
      } catch (e) {
        toast('Geçmiş alınamadı: ' + e.message, 'bad');
      }
    });

    tr.querySelector('.inc-promote')?.addEventListener('click', async () => {
      try {
        const r = await api(`/api/sessions/${state.activeSession.session_id}/incidents/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...collect(), promote: true }),
        });
        if (r.pending) {
          toast('Dört göz onayı için gönderildi (Yönetim → Onay akışı)', 'ok');
        } else {
          toast('Aktif olay kaydı oluşturuldu', 'ok');
        }
        loadIncidents();
      } catch (e) {
        toast('Yükseltilemedi: ' + e.message, 'bad');
      }
    });
  });
}

async function loadSiem() {
  try {
    const r = await api(`/api/sessions/${state.activeSession.session_id}/siem/events`);
    renderSiemTable(r);
  } catch {
    /* henüz yok */
  }
}

function renderSiemTable(payload) {
  const box = $('#siemResult');
  if (!box) return;
  const events = payload.events ?? [];
  box.innerHTML = events.length
    ? `<table style="margin-top:14px"><thead><tr><th>Zaman</th><th>Önem</th><th>Kaynak</th><th>Başlık</th></tr></thead><tbody>
        ${events
          .map(
            (e) => `<tr><td>${new Date(e.ts).toLocaleString('tr-TR')}</td>
            <td><span class="pill ${e.severity === 'high' ? 'bad' : e.severity === 'medium' ? 'warn' : ''}">${esc(e.severity)}</span></td>
            <td>${esc(e.source)}</td><td>${esc(e.title)}</td></tr>`,
          )
          .join('')}
      </tbody></table>
      <p class="sub" style="margin-top:10px">${payload.count} olay · ${new Date(payload.fetched_at ?? Date.now()).toLocaleString('tr-TR')}${payload.truncated ? ' · sınır nedeniyle kesildi' : ''}</p>`
    : '<p class="sub" style="margin-top:12px">Henüz olay çekilmedi.</p>';
}

function bindKurulumSteps(sid) {
  $('#mapBuild')?.addEventListener('click', async () => {
    try {
      const r = await api(`/api/sessions/${sid}/mapping`, { method: 'POST', body: '{}' });
      toast(`Eşleme oluşturuldu: ${r.owned_codes.length}/${r.all_codes.length} kod`, 'ok');
      const missing = r.unowned_codes ?? [];
      $('#mapResult').innerHTML = `<div class="sub" style="margin-top:10px">Sahipli <b>${r.owned_codes.length}</b> / <b>${r.all_codes.length}</b> kod` +
        (missing.length
          ? `<br>Sahipsiz ${missing.length} kod: <span class="mono">${missing.slice(0, 8).join(', ')}</span>${missing.length > 8 ? '…' : ''}` +
            `<br><a href="#ajanlar" style="color:var(--accent)">Sorumlular sayfasından eksik ajanları aktive edin</a>`
          : ' · tüm kodlar sahipli') + `</div>`;
    } catch (e) {
      toast('Oluşturulamadı: ' + e.message, 'bad');
    }
  });

  $('#scnSave')?.addEventListener('click', async () => {
    const rows = [...document.querySelectorAll('#scnTable tbody tr')];
    const runs = rows.map((tr, i) => ({
      scenario: SCENARIO_NAMES[i],
      accuracy: Number(tr.querySelector('.scn-acc').value),
      sla_violations: Number(tr.querySelector('.scn-sla').value),
      audit_chain: tr.querySelector('.scn-chain').checked,
    }));
    try {
      const r = await api(`/api/sessions/${sid}/scenarios`, { method: 'POST', body: JSON.stringify({ runs }) });
      toast(`Kaydedildi: doğruluk %${r.classification_accuracy}`, 'ok');
      $('#scnResult').innerHTML = `<div class="sub" style="margin-top:10px">Doğruluk %${r.classification_accuracy} · SLA ihlali ${r.sla_violations} · hash zinciri ${r.audit_chain_verified ? 'doğrulandı' : 'DOĞRULANMADI'}</div>`;
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#asmSave')?.addEventListener('click', async () => {
    const articles = [...document.querySelectorAll('.art-status')].map((s) => ({ id: s.dataset.id, status: s.value }));
    const payload = {
      articles,
      reviewer: $('#revName')?.value.trim() ?? '',
      risk_acceptance: ($('#riskAcc')?.value ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    };
    try {
      const r = await api(`/api/sessions/${sid}/assessment`, { method: 'POST', body: JSON.stringify(payload) });
      toast(`Değerlendirme kaydedildi: ${r.high_severity} boşluk`, 'ok');
      $('#asmResult').innerHTML = `<div class="sub" style="margin-top:10px">Boşluk: ${r.high_severity} · kısmi: ${r.partial} · kabul edilen risk: ${r.accepted}</div>`;
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  const repLink = $('#repPdf');
  if (repLink) repLink.href = `/api/sessions/${sid}/report.pdf?lang=${encodeURIComponent(state.lang)}`;

  $('#expBuild')?.addEventListener('click', async () => {
    try {
      const r = await api(`/api/sessions/${sid}/export`, { method: 'POST', body: '{}' });
      const dl = $('#expDownload');
      dl.href = r.download;
      dl.style.display = 'inline-block';
      $('#expResult').innerHTML = `<div class="sub" style="margin-top:10px">
        ${r.files} dosya · ${(r.size / 1024).toFixed(1)} KB ·
        zincir başı <span class="mono">${esc(String(r.chain_head).slice(0, 16))}…</span> ·
        imza ${r.signed ? '<span class="ok">Ed25519</span>' : '<span class="bad">yok</span>'}</div>`;
      toast('Kanıt paketi oluşturuldu', 'ok');
    } catch (e) {
      toast('Oluşturulamadı: ' + e.message, 'bad');
    }
  });

  $('#liveSave')?.addEventListener('click', async () => {
    const grants = [...document.querySelectorAll('.auto-level')].map((s) => ({
      role: s.dataset.id,
      level: s.value,
      approved_by: state.user?.name ?? '',
    }));
    try {
      await api(`/api/sessions/${sid}/autonomy`, { method: 'POST', body: JSON.stringify({ grants }) });
      const r = await api(`/api/sessions/${sid}/golive`, {
        method: 'POST',
        body: JSON.stringify({
          shadow_days: Number($('#shadowDays').value),
          semi_auto_days: Number($('#semiDays').value),
          mos_dashboard: $('#mosChk').checked,
          regwatch_agent: $('#regChk').checked,
          annual_review_date: $('#reviewDate').value,
        }),
      });
      toast('Geçiş kaydı kaydedildi', 'ok');
      if (r.pending) {
        toast('Geçiş kaydı dört göz onayına gönderildi', 'ok');
        $('#liveResult').innerHTML = `<div class="sub" style="margin-top:10px">Onay bekleniyor (Yönetim → Onay akışı)</div>`;
      } else {
        $('#liveResult').innerHTML = `<div class="sub" style="margin-top:10px">Gölge ${esc(r.shadow_days)}g · yarı-otomatik ${esc(r.semi_auto_days)}g · inceleme ${esc(r.annual_review_date || '—')}</div>`;
      }
    } catch (e) {
      toast('Kaydedilemedi: ' + e.message, 'bad');
    }
  });

  $('#licSave')?.addEventListener('click', async () => {
    const token = $('#licToken').value.trim();
    if (!token) return toast('Lisans anahtarı boş', 'bad');
    try {
      const r = await api(`/api/sessions/${sid}/license`, { method: 'POST', body: JSON.stringify({ token }) });
      toast('Lisans etkinleştirildi', 'ok');
      $('#licResult').innerHTML = `<div class="sub" style="margin-top:10px">Müşteri: ${esc(r.claims.customer ?? '—')} · geçerlilik: ${esc(r.claims.expires_at ?? '—')}</div>`;
    } catch (e) {
      toast('Etkinleştirilemedi: ' + e.message, 'bad');
    }
  });
}

async function loadTolerances() {
  const box = $('#tolRows');
  if (!box) return;
  try {
    const sid = state.activeSession.session_id;
    const [cat, tol, risk] = await Promise.all([
      api(`/api/sessions/${sid}/artifacts/business-service-catalogue.json`),
      api(`/api/sessions/${sid}/artifacts/impact-tolerances.json`).catch(() => null),
      api(`/api/sessions/${sid}/artifacts/risk-appetite.json`).catch(() => null),
    ]);
    const services = cat.value.services || [];
    // Kaydedilmiş toleransları hizmet id'sine göre geri doldur (arayüz her açılışta
    // varsayılana dönmesin — aksi hâlde kullanıcı değerlerini "kaybolmuş" sanar).
    const saved = new Map((tol?.value?.tolerances ?? []).map((t) => [t.service, t]));
    // Yıllık kesinti sınırı da kaydedilen eşikten gelsin (sessizce 240'a dönmesin).
    const annual = (risk?.value?.thresholds ?? []).find((t) => t.metric === 'yillik_kesinti_dk');
    if ($('#tolRisk') && annual) $('#tolRisk').value = Number(annual.max) || 240;
    box.innerHTML = services.length
      ? `<table><thead><tr><th>Hizmet</th><th>MTD (saat)</th><th>RTO (saat)</th><th>RPO (saat)</th></tr></thead><tbody>
        ${services
          .map((s) => {
            const v = saved.get(s.id) ?? {};
            const mtd = Number(v.mtd_hours) || 24;
            const rto = Number(v.rto_hours) || 4;
            const rpo = Number(v.rpo_hours) || 0;
            return `<tr class="tol-row" data-service="${esc(s.id)}">
          <td>${esc(s.name)}</td>
          <td><input class="tol-mtd" type="number" value="${mtd}" min="1"></td>
          <td><input class="tol-rto" type="number" value="${rto}" min="1"></td>
          <td><input class="tol-rpo" type="number" value="${rpo}" min="0"></td>
        </tr>`;
          })
          .join('')}</tbody></table>`
      : '<div class="sub">Önce 1. adımda hizmetleri kaydedin.</div>';
  } catch {
    box.innerHTML = '<div class="sub">Önce 1. adımda hizmetleri kaydedin.</div>';
  }
}

// Adım 1: kaydedilmiş hizmetleri tabloya geri doldur.
async function loadServices() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  try {
    const c = await api(`/api/sessions/${sid}/artifacts/business-service-catalogue.json`);
    const services = c.value.services ?? [];
    const tbody = $('#svcTable tbody');
    if (!services.length || !tbody) return;
    tbody.innerHTML = services
      .map(
        (s) => `<tr><td><input class="svc-name" value="${esc(s.name)}" placeholder="Hizmet adı"></td>
        <td><input class="svc-owner" value="${esc(s.owner ?? '')}" placeholder="Sahibi"></td>
        <td><input type="checkbox" class="svc-crit" ${s.critical ? 'checked' : ''}></td>
        <td><button class="ghost-btn svc-del">sil</button></td></tr>`,
      )
      .join('');
    document.querySelectorAll('.svc-del').forEach((b) => (b.onclick = () => b.closest('tr').remove()));
  } catch { /* yok */ }
}

// Adım 4: kaydedilmiş senaryo sonuçlarını geri doldur.
async function loadScenarios() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  try {
    const r = await api(`/api/sessions/${sid}/artifacts/scenario-results.json`);
    const runs = r.value.runs ?? [];
    if (!runs.length) return;
    const byName = new Map(runs.map((x) => [x.scenario, x]));
    document.querySelectorAll('#scnTable tbody tr').forEach((tr, i) => {
      const v = byName.get(SCENARIO_NAMES[i]);
      if (!v) return;
      tr.querySelector('.scn-acc').value = v.accuracy ?? 100;
      tr.querySelector('.scn-sla').value = v.sla_violations ?? 0;
      tr.querySelector('.scn-chain').checked = Boolean(v.audit_chain);
    });
  } catch { /* yok */ }
}

// Adım 5: bağımsız doğrulayan ve kabul edilen riskleri geri doldur.
async function loadAssessment() {
  const sid = state.activeSession?.session_id;
  if (!sid) return;
  try {
    const g = await api(`/api/sessions/${sid}/artifacts/gap-analysis.json`);
    if ($('#revName') && g.value.independent_review_signed_by) {
      $('#revName').value = g.value.independent_review_signed_by;
    }
    if ($('#riskAcc') && Array.isArray(g.value.risk_acceptance)) {
      $('#riskAcc').value = g.value.risk_acceptance.join(', ');
    }
  } catch { /* yok */ }
}

function viewGuvenlik() {
  const enabled = Boolean(state.user?.totp_enabled);
  return `
    <div class="card">
      <h2>İki adımlı doğrulama</h2>
      <p class="sub">Durum: ${enabled ? '<span class="pill ok">açık</span>' : '<span class="pill">kapalı</span>'}</p>
      ${
        enabled
          ? `<p class="sub">Doğrulama uygulamanızla giriş yapıyorsunuz. Kapatmak için parolanızı girin.</p>
             <div class="row"><label>Parola</label><input id="tfaPass" type="password"></div>
             <div class="actions"><button class="danger" id="tfaOff">Kapat</button></div>`
          : `<p class="sub">Kurulumu başlatmak için parolanızı girin.${state.user?.sso_linked ? ' Kurumsal hesapla (SSO) son 10 dakika içinde giriş yaptıysanız boş bırakabilirsiniz.' : ''}</p>
             <div class="row"><label>Parola</label><input id="tfaSetupPass" type="password" autocomplete="current-password"></div>
             <div class="actions"><button class="primary" id="tfaStart">Kurulumu başlat</button></div>
             <div id="tfaBox"></div>`
      }
    </div>`;
}

function bindGuvenlik() {
  $('#tfaStart')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/auth/2fa/setup', { method: 'POST', body: JSON.stringify({ password: $('#tfaSetupPass').value }) });
      $('#tfaSetupPass').value = '';
      $('#tfaBox').innerHTML = `
        <div class="card" style="background:#0f1626;margin-top:14px">
          <h2>1) Uygulamaya ekleyin</h2>
          <p class="sub">Telefonunuzda Google Authenticator, Microsoft Authenticator veya 1Password ile aşağıdaki <b>QR kodu okutun</b> (veya manuel anahtarı girin):</p>
          <div style="margin:12px 0;display:flex;gap:16px;align-items:center;flex-wrap:wrap">
            <div style="padding:6px;background:#fff;border-radius:12px;display:inline-block">${qrSvg(r.otpauth, { px: 196 })}</div>
            <div style="flex:1;min-width:200px">
              <p class="sub" style="margin-top:0">Manuel anahtar (Zamana dayalı / TOTP):</p>
              <p class="mono" style="font-size:15px;letter-spacing:1px;word-break:break-all;background:#0c1322;
                 border:1px solid var(--line);border-radius:10px;padding:12px">${esc((r.secret.match(/.{1,4}/g) ?? [r.secret]).join(' '))}</p>
            </div>
          </div>
          <p class="sub">Bazı uygulamalar bağlantıyı doğrudan kabul eder:
            <span class="mono" style="word-break:break-all;font-size:11px">${esc(r.otpauth)}</span></p>
          <h2>2) Kodu doğrulayın</h2>
          <div class="row"><label>6 haneli kod</label><input id="tfaCode" placeholder="123456"></div>
          <div class="actions"><button class="primary" id="tfaConfirm">Etkinleştir</button></div>
          <div id="tfaCodes"></div>
        </div>`;
      $('#tfaConfirm').addEventListener('click', async () => {
        try {
          const e = await api('/api/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code: $('#tfaCode').value }) });
          $('#tfaCodes').innerHTML = `<h2>3) Kurtarma kodları</h2>
            <p class="sub">Bu kodları güvenli bir yerde saklayın; her biri bir kez kullanılabilir.</p>
            <pre class="mono" id="recCodes" style="background:#0c1322;border:1px solid var(--line);border-radius:10px;padding:12px">${e.recovery_codes.join('\n')}</pre>
            <div class="actions"><button class="ghost-btn" id="recCopy">Kodları kopyala</button>
            <span class="sub">Yazdırın veya parola yöneticinize kaydedin — bir daha gösterilmez.</span></div>`;
          document.getElementById('recCopy')?.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(e.recovery_codes.join('\n'));
              toast('Kurtarma kodları kopyalandı', 'ok');
            } catch {
              toast('Kopyalanamadı — elle seçip kopyalayın', 'bad');
            }
          });
          toast('İki adımlı doğrulama açıldı', 'ok');
          await loadState();
        } catch (err) {
          toast('Etkinleştirilemedi: ' + err.message, 'bad');
        }
      });
    } catch (e) {
      toast('Kurulum başlatılamadı: ' + e.message, 'bad');
    }
  });

  $('#tfaOff')?.addEventListener('click', async () => {
    try {
      await api('/api/auth/2fa/disable', { method: 'POST', body: JSON.stringify({ password: $('#tfaPass').value }) });
      toast('İki adımlı doğrulama kapatıldı', 'ok');
      await loadState();
      render();
    } catch (e) {
      toast('Kapatılamadı: ' + e.message, 'bad');
    }
  });
}

function viewParola() {
  return `
    <div class="card" style="max-width:460px">
      <h2>Parolamı değiştir</h2>
      <p class="sub">En az 8 karakter kullanın.</p>
      <div class="row"><label>Mevcut parola</label><input id="pCur" type="password" autocomplete="current-password"></div>
      <div class="row"><label>Yeni parola</label><input id="pNew" type="password" autocomplete="new-password"></div>
      <div class="row"><label>Yeni parola (tekrar)</label><input id="pNew2" type="password" autocomplete="new-password"></div>
      <div class="actions"><button class="primary" id="pSave">Değiştir</button><span class="sub" id="pErr"></span></div>
    </div>`;
}

function bindParola() {
  $('#pSave')?.addEventListener('click', async () => {
    const cur = $('#pCur').value;
    const nw = $('#pNew').value;
    if (nw !== $('#pNew2').value) return toast('Yeni parolalar aynı değil', 'bad');
    try {
      await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: cur, password: nw }) });
      toast('Parola değiştirildi', 'ok');
      $('#pCur').value = $('#pNew').value = $('#pNew2').value = '';
    } catch (e) {
      toast('Değiştirilemedi: ' + e.message, 'bad');
    }
  });
}


function viewAra() {
  return `
    <div class="card">
      <h2>Ara</h2>
      <p class="sub">Süreç, kontrol, ajan, terim ve DORA maddeleri içinde metin arama. Türkçe karakterler duyarsızdır.</p>
      <div class="actions">
        <input id="q" placeholder="ör. sınıflandırma, segmentasyon, 72 saat" style="max-width:420px">
        <button class="primary" id="qGo">Ara</button>
        <span class="sub" id="qInfo"></span>
      </div>
      <div id="qResult" style="margin-top:14px"></div>
    </div>`;
}

const TYPE_LABEL_TR = { process: 'Süreç', control: 'Kontrol', role: 'Ajan', term: 'Terim', article: 'DORA' };

function bindAra() {
  const go = async () => {
    const q = $('#q').value.trim();
    if (!q) return;
    try {
      const r = await api('/api/search?q=' + encodeURIComponent(q));
      $('#qInfo').textContent = `${r.count} sonuç`;
      const box = $('#qResult');
      if (!r.count) {
        box.innerHTML = '<span class="sub">Sonuç yok.</span>';
        return;
      }
      box.innerHTML = `<table><thead><tr><th>Tür</th><th>Kimlik</th><th>Başlık</th><th>Bağlam</th></tr></thead><tbody>
        ${r.results
          .map(
            (x) => `<tr><td><span class="pill">${esc(TYPE_LABEL_TR[x.type] ?? x.type)}</span></td>
            <td class="mono">${esc(x.id)}</td><td>${esc(x.title)}</td>
            <td class="sub">${esc(x.snippet ?? '')}</td></tr>`,
          )
          .join('')}
      </tbody></table>`;
    } catch (e) {
      toast('Arama başarısız: ' + e.message, 'bad');
    }
  };
  $('#qGo')?.addEventListener('click', go);
  $('#q')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
  });
}

function viewPano() {
  return `
    <div class="card">
      <h2>Canlı pano</h2>
      <p class="sub">Veriler API'den anlık gelir; statik dashboard üretimi gerekmez.</p>
      <div class="actions"><button class="ghost-btn" id="panoRefresh">Yenile</button>
        <span class="sub" id="panoAt"></span></div>
      <div id="panoBody" style="margin-top:14px">yükleniyor…</div>
    </div>`;
}

async function loadPano() {
  try {
    const d = await api('/api/dashboard');
    const box = $('#panoBody');
    const at = $('#panoAt');
    if (at) at.textContent = 'güncellendi: ' + new Date().toLocaleTimeString('tr-TR');
    const phaseCells = (d.phases ?? [])
      .map((p) => {
        const cls = p.status === 'completed' ? 'ok' : p.status === 'blocked' ? 'bad' : '';
        return `<div class="phase"><div class="id">${esc(p.id)}</div><div class="st"><span class="pill ${cls}">${esc(p.status)}</span></div></div>`;
      })
      .join('');
    const overdue = (d.incidents?.items ?? [])
      .map((o) => `<tr><td class="mono">${esc(o.incident_id)}</td><td>${esc(o.step)}</td><td>${new Date(o.due_at).toLocaleString('tr-TR')}</td></tr>`)
      .join('');
    const audit = (d.audit ?? [])
      .map((a) => `<tr><td>${new Date(a.at).toLocaleString('tr-TR')}</td><td>${esc(a.user)}</td><td>${esc(a.action)}</td></tr>`)
      .join('');
    box.innerHTML = `
      <div class="grid k4">
        ${stat(d.counts?.processes, 'Süreç', 'katalog')}
        ${stat(d.counts?.controls, 'Kontrol', 'katalog')}
        ${stat(d.counts?.roles, 'Ajan', 'katalog')}
        ${stat((d.coverage?.percent ?? 0) + '%', 'DORA kapsama', `${d.coverage?.covered ?? 0}/${d.coverage?.total ?? 0} madde`)}
      </div>
      <h2 style="margin-top:18px">Fazlar</h2>
      <div class="phases">${phaseCells}</div>
      <div class="grid k3" style="margin-top:18px">
        ${stat(d.incidents?.total ?? 0, 'Olay kaydı', `yüksek: ${d.incidents?.by_severity?.high ?? 0}`)}
        ${stat(d.incidents?.overdue ?? 0, 'Gecikmiş adım', 'raporlama')}
        ${stat(d.approvals?.pending ?? 0, 'Bekleyen onay', 'dört göz')}
      </div>
      ${overdue ? `<h2 style="margin-top:18px">Gecikmiş raporlama</h2><table><thead><tr><th>Olay</th><th>Adım</th><th>Son tarih</th></tr></thead><tbody>${overdue}</tbody></table>` : ''}
      <h2 style="margin-top:18px">Son işlemler</h2>
      <table><thead><tr><th>Zaman</th><th>Kullanıcı</th><th>İşlem</th></tr></thead><tbody>${audit}</tbody></table>`;
  } catch (e) {
    const box = $('#panoBody');
    if (box) box.textContent = 'Pano yüklenemedi: ' + e.message;
  }
}

function bindPano() {
  $('#panoRefresh')?.addEventListener('click', loadPano);
  loadPano();
}


function helpDone() {
  try {
    return new Set(JSON.parse(localStorage.getItem('dora_help_done') ?? '[]'));
  } catch {
    return new Set();
  }
}

function saveHelpDone(set) {
  try {
    localStorage.setItem('dora_help_done', JSON.stringify([...set]));
  } catch {
    /* gizli mod */
  }
}

function viewYardim() {
  const steps = helpSteps(state.lang);
  const done = helpDone();
  const pct = Math.round((steps.filter((s) => done.has(s.id)).length / steps.length) * 100);
  return `
    <div class="card">
      <h2>${t(state.lang, 'title.yardim')}</h2>
      <p class="sub">${t(state.lang, 'help.intro')}</p>
      <div class="actions">
        <span class="pill ${pct === 100 ? 'ok' : ''}">${t(state.lang, 'help.progress')}: ${pct}%</span>
        <button class="ghost-btn" id="helpReset">${t(state.lang, 'help.reset')}</button>
        <span class="sub">${t(state.lang, 'help.lang_note')}</span>
      </div>
      <div style="height:6px;background:#0c1322;border-radius:4px;margin-top:12px;overflow:hidden">
        <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,#5b9cff,#3ddc97)"></div>
      </div>
    </div>
    ${steps
      .map(
        (s, i) => `
      <div class="card" style="display:grid;grid-template-columns:26px 1fr auto;gap:14px;align-items:start">
        <input type="checkbox" class="help-chk" data-id="${esc(s.id)}" ${done.has(s.id) ? 'checked' : ''}
               style="width:auto;margin-top:3px">
        <div>
          <h2 style="margin:0 0 4px">${esc(s.title)}</h2>
          <p class="sub" style="margin:0 0 6px">${esc(s.body)}</p>
          <p class="sub" style="margin:0;color:#7f92b5">💡 ${esc(s.tip)}</p>
        </div>
        <a class="ghost" href="#${esc(s.route)}" style="padding:8px 14px;white-space:nowrap">${t(state.lang, 'help.go')} →</a>
      </div>`,
      )
      .join('')}`;
}

function bindYardim() {
  const done = helpDone();
  document.querySelectorAll('.help-chk').forEach((c) =>
    c.addEventListener('change', () => {
      if (c.checked) done.add(c.dataset.id);
      else done.delete(c.dataset.id);
      saveHelpDone(done);
      render();
    }),
  );
  $('#helpReset')?.addEventListener('click', () => {
    saveHelpDone(new Set());
    render();
  });
}


// ── DOM çevirisi ──────────────────────────────────────────
// Arayüz metinleri Türkçe yazılır; İngilizce seçildiğinde çalışma anında çevrilir.
// Özgün metinler WeakMap'te saklanır, dil değişince geri döner.

const TR_TEXT = new WeakMap();
const TR_ATTR = new WeakMap();
let applying = false;

function translateTextNode(node) {
  const src = TR_TEXT.has(node) ? TR_TEXT.get(node) : node.nodeValue;
  if (!TR_TEXT.has(node)) TR_TEXT.set(node, src);
  const out = state.lang === 'en' ? translateUi(src, 'en') : src;
  if (node.nodeValue !== out) node.nodeValue = out;
}

function translateAttrs(el) {
  for (const attr of ['placeholder', 'title', 'aria-label']) {
    if (!el.hasAttribute || !el.hasAttribute(attr)) continue;
    let map = TR_ATTR.get(el);
    if (!map) {
      map = new Map();
      TR_ATTR.set(el, map);
    }
    const src = map.has(attr) ? map.get(attr) : el.getAttribute(attr);
    if (!map.has(attr)) map.set(attr, src);
    const out = state.lang === 'en' ? translateUi(src, 'en') : src;
    if (el.getAttribute(attr) !== out) el.setAttribute(attr, out);
  }
}

function translateDom(root = document.body) {
  if (!root) return;
  applying = true;
  try {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;
    while ((node = walker.nextNode())) {
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = node.parentElement;
        if (parent && /^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/.test(parent.tagName)) continue;
        translateTextNode(node);
      } else {
        translateAttrs(node);
      }
    }
  } finally {
    applying = false;
  }
}

let translateQueued = false;
const domObserver = new MutationObserver(() => {
  if (applying || translateQueued) return;
  translateQueued = true;
  queueMicrotask(() => {
    translateQueued = false;
    if (!applying) translateDom(document.body);
  });
});

function startTranslator() {
  domObserver.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['placeholder', 'title', 'aria-label'],
  });
}

/* ── Faz 2: DORA RoI, BDDK/KVKK Matrisi ve Madde 30 Sözleşme Analizi ── */

function viewRoi() {
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <h2>ICT Üçüncü Taraf Kayıt Defteri (DORA RoI)</h2>
          <p class="sub">DORA Madde 28–29 kapsamında kritik iş fonksiyonlarını destekleyen tüm BT tedarikçileri ve alt yüklenicileri.</p>
        </div>
        <a class="ghost" href="/api/roi.csv" style="padding:8px 14px">EBA / DORA RoI CSV İndir ↓</a>
      </div>
      <div style="overflow-x:auto;margin-top:12px">
        <table>
          <thead><tr><th>ID</th><th>Tedarikçi</th><th>LEI / VKN</th><th>Ülke</th><th>Hizmet</th><th>Kritik Fonksiyon</th><th>Alt Yüklenici</th><th>Çıkış Planı</th><th>m.30</th><th></th></tr></thead>
          <tbody id="roiBody"><tr><td colspan="10" class="sub">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <h2>Yeni ICT Tedarikçisi Ekle</h2>
      <div class="grid k3">
        <div><label class="sub">Tedarikçi adı *</label><input id="roiName" placeholder="Örn. Bulut Ödeme A.Ş."></div>
        <div><label class="sub">LEI / VKN</label><input id="roiLei" placeholder="20 hane LEI veya VKN"></div>
        <div><label class="sub">Ülke (ISO)</label><input id="roiCountry" value="TR" maxlength="4"></div>
      </div>
      <div class="grid k3" style="margin-top:10px">
        <div><label class="sub">ICT hizmet türü</label><input id="roiSvc" placeholder="Ödeme Ağ Geçidi / Bulut / WAF"></div>
        <div><label class="sub">Kritik iş fonksiyonu</label><input id="roiFn" placeholder="SVC-001 FAST & EFT"></div>
        <div><label class="sub">Alt yükleniciler</label><input id="roiSub" placeholder="Veri merkezi / bulut bölgesi"></div>
      </div>
      <div class="grid k3" style="margin-top:10px">
        <div><label class="sub">Sözleşme bitiş</label><input id="roiEnd" type="date"></div>
        <div><label class="sub">Çıkış planı</label><input id="roiExit" placeholder="Var (90 gün geçiş)"></div>
        <div><label class="sub">DORA m.30 durumu</label><input id="roiArt30" placeholder="Uyumlu / İncelemede / Eksik"></div>
      </div>
      <div class="actions"><button class="primary" id="roiAdd">Kayıt defterine ekle</button></div>
    </div>`;
}

async function bindRoi() {
  async function load() {
    try {
      const r = await api('/api/roi');
      const list = r.vendors || [];
      $('#roiBody').innerHTML = list.length
        ? list.map((v) => `<tr>
            <td class="mono">${esc(v.id)}</td>
            <td><b>${esc(v.provider_name)}</b></td>
            <td class="mono">${esc(v.lei_or_tax_id || '—')}</td>
            <td>${esc(v.country || 'TR')}</td>
            <td>${esc(v.service_type || '—')}</td>
            <td>${esc(v.critical_function || '—')}</td>
            <td>${esc(v.subcontractors || '—')}</td>
            <td>${esc(v.exit_plan || '—')}</td>
            <td><span class="pill ${String(v.art30_status).includes('Uyumlu') ? 'ok' : String(v.art30_status).includes('Eksik') ? 'bad' : 'warn'}">${esc(v.art30_status || '—')}</span></td>
            <td>${isAdmin() ? `<button class="danger roi-del" data-id="${esc(v.id)}" style="padding:4px 8px;font-size:11.5px">Sil</button>` : ''}</td>
          </tr>`).join('')
        : '<tr><td colspan="10" class="sub">Henüz tedarikçi kaydı yok. Aşağıdan ekleyebilir veya Genel Bakış ekranından 10 sn demo verisi yükleyebilirsiniz.</td></tr>';
      document.querySelectorAll('.roi-del').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await api('/api/roi/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
            toast('Tedarikçi silindi', 'ok');
            load();
          } catch (e) { toast(e.message, 'bad'); }
        }),
      );
    } catch (e) {
      $('#roiBody').innerHTML = `<tr><td colspan="10" class="sub">${esc(e.message)}</td></tr>`;
    }
  }
  await load();
  $('#roiAdd')?.addEventListener('click', async () => {
    try {
      await api('/api/roi', {
        method: 'POST',
        body: JSON.stringify({
          provider_name: $('#roiName').value,
          lei_or_tax_id: $('#roiLei').value,
          country: $('#roiCountry').value,
          service_type: $('#roiSvc').value,
          critical_function: $('#roiFn').value,
          subcontractors: $('#roiSub').value,
          contract_end: $('#roiEnd').value,
          exit_plan: $('#roiExit').value,
          art30_status: $('#roiArt30').value,
        }),
      });
      toast('RoI kaydı eklendi', 'ok');
      $('#roiName').value = '';
      load();
    } catch (e) { toast(e.message, 'bad'); }
  });
}

function viewUyum() {
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <h2>DORA ↔ BDDK BSEBY ↔ KVKK ↔ TCMB Eşleştirme Matrisi</h2>
          <p class="sub">Tek uyum çalışmasıyla hangi yerel regülasyon maddelerinin aynı anda kapatıldığını görün.</p>
        </div>
        <a class="ghost" href="/api/crosswalk.csv" style="padding:8px 14px">Eşleştirme CSV İndir ↓</a>
      </div>
      <div style="margin:12px 0"><input id="cwFilter" placeholder="Madde veya başlık ara (ör. 4 saat, dış hizmet, KVKK, BSEBY)…"></div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>DORA</th><th>Uyum Alanı</th><th>BDDK BSEBY</th><th>KVKK (6698)</th><th>TCMB / TÖDEB</th><th>Durum</th></tr></thead>
          <tbody id="cwBody"><tr><td colspan="6" class="sub">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </div>`;
}

async function bindUyum() {
  let rows = [];
  function draw(q = '') {
    const k = q.trim().toLowerCase();
    const list = k ? rows.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(k))) : rows;
    $('#cwBody').innerHTML = list.map((r) => `<tr>
      <td class="mono">${esc(r.dora)}</td>
      <td><b>${esc(r.pillar)}</b></td>
      <td>${esc(r.bddk)}</td>
      <td>${esc(r.kvkk)}</td>
      <td>${esc(r.todeb)}</td>
      <td><span class="pill ok">${esc(r.status)}</span></td>
    </tr>`).join('') || '<tr><td colspan="6" class="sub">Eşleşen kayıt yok.</td></tr>';
  }
  try {
    const r = await api('/api/crosswalk');
    rows = r.rows || [];
    draw();
  } catch (e) {
    $('#cwBody').innerHTML = `<tr><td colspan="6" class="sub">${esc(e.message)}</td></tr>`;
  }
  $('#cwFilter')?.addEventListener('input', (e) => draw(e.target.value));
}

function viewSozlesme() {
  return `
    <div class="card">
      <h2>DORA Madde 30 ICT Sözleşme Boşluk Analizi</h2>
      <p class="sub">Tedarikçi ICT sözleşme metnini yapıştırın; sistem DORA Madde 30(2) ve 30(3) kapsamındaki 10 zorunlu hükmü tarar, eksikleri ve önerilen hukuki metinleri çıkarır.</p>
      <div class="row"><label>Sözleşme / Tedarikçi adı</label><input id="cntTitle" placeholder="Örn. FinPay Bulut Hizmet Sözleşmesi 2026"></div>
      <textarea id="cntText" style="min-height:170px" placeholder="Sözleşme metnini buraya yapıştırın (TR veya EN)…"></textarea>
      <div class="actions">
        <button class="primary" id="cntRun">DORA Madde 30 Analiz Et</button>
        <button class="ghost-btn" id="cntSample">Örnek sözleşme metni yükle</button>
      </div>
      <div id="cntOut" style="margin-top:16px"></div>
    </div>
    <div class="card">
      <h2>Son Sözleşme Analizleri</h2>
      <table>
        <thead><tr><th>ID</th><th>Sözleşme</th><th>Skor</th><th>Kapsanan</th><th>Analiz Eden</th><th>Tarih</th></tr></thead>
        <tbody id="cntHist"><tr><td colspan="6" class="sub">Yükleniyor…</td></tr></tbody>
      </table>
    </div>`;
}

async function bindSozlesme() {
  async function loadHist() {
    try {
      const r = await api('/api/contracts/history');
      const h = r.history || [];
      $('#cntHist').innerHTML = h.length
        ? h.map((x) => `<tr><td class="mono">${esc(x.id)}</td><td><b>${esc(x.title)}</b></td>
            <td><span class="pill ${x.score >= 80 ? 'ok' : x.score >= 50 ? 'warn' : 'bad'}">${x.score}%</span></td>
            <td>${x.found} / ${x.total}</td><td>${esc(x.by)}</td><td>${new Date(x.analyzed_at).toLocaleString('tr-TR')}</td></tr>`).join('')
        : '<tr><td colspan="6" class="sub">Henüz analiz yapılmadı.</td></tr>';
    } catch { /* yoksay */ }
  }
  await loadHist();

  $('#cntSample')?.addEventListener('click', () => {
    $('#cntTitle').value = 'Örnek Ödeme Ağ Geçidi ICT Hizmet Sözleşmesi';
    $('#cntText').value =
      'Madde 1 - Hizmet Kapsamı: Tedarikçi, Kurum için FAST ve kartlı ödeme ağ geçidi altyapısını %99.95 SLA hedefiyle sunacaktır. RTO 1 saat, RPO 0 olarak belirlenmiştir.\n' +
      'Madde 4 - Veri Merkezi ve Güvenlik: Tüm veriler Türkiye sınırları içindeki ISO 27001 sertifikalı veri merkezlerinde şifreleme ile saklanır ve KVKK hükümlerine uyulur.\n' +
      'Madde 7 - Siber Olay Bildirimi: Tedarikçi, büyük bir siber olay tespitinde en geç 4 saat içinde Kuruma yazılı bildirim yapar ve kök neden analizinde destek sağlar.\n' +
      'Madde 11 - Fesih: Tekrarlanan SLA ihlallerinde Kurum 30 gün bildirim süresiyle haklı nedenle fesih hakkına sahiptir.';
    toast('Örnek sözleşme metni dolduruldu — şimdi Analiz Et düğmesine basın', 'ok');
  });

  $('#cntRun')?.addEventListener('click', async () => {
    const out = $('#cntOut');
    out.innerHTML = '<p class="sub">Analiz ediliyor…</p>';
    try {
      const r = await api('/api/contracts/analyze', {
        method: 'POST',
        body: JSON.stringify({ title: $('#cntTitle').value, text: $('#cntText').value }),
      });
      const cls = r.score >= 80 ? 'ok' : r.score >= 50 ? 'warn' : 'bad';
      out.innerHTML = `
        <div class="grid k3" style="margin-bottom:14px">
          ${stat(r.score + '%', 'DORA m.30 Uyum Skoru', r.score >= 80 ? 'güçlü uyum' : r.score >= 50 ? 'eksik maddeler var' : 'yüksek sözleşme riski')}
          ${stat(r.found + ' / ' + r.total, 'Kapsanan Zorunlu Hüküm', 'Madde 30(2) ve 30(3)')}
          ${stat(r.total - r.found, 'Eksik Hüküm', 'ek protokol önerisi aşağıda')}
        </div>
        <table>
          <thead><tr><th>Referans</th><th>Zorunlu Hüküm</th><th>Durum</th><th>Bulgu / Önerilen Ek Protokol</th></tr></thead>
          <tbody>${(r.clauses || []).map((c) => `<tr>
            <td class="mono">${esc(c.ref)}</td>
            <td><b>${esc(c.title)}</b></td>
            <td><span class="pill ${c.found ? 'ok' : 'bad'}">${c.found ? 'Mevcut' : 'Eksik'}</span></td>
            <td>${c.found ? `<span class="sub">Eşleşme: "${esc(c.match)}"</span>` : `<span>${esc(c.recommendation)}</span>`}</td>
          </tr>`).join('')}</tbody>
        </table>`;
      toast(`Analiz tamamlandı: %${r.score} (${r.found}/${r.total})`, cls === 'ok' ? 'ok' : 'warn');
      loadHist();
    } catch (e) {
      out.innerHTML = '';
      toast(e.message, 'bad');
    }
  });
}

/* ── Faz 3: Dış Denetçi Odası & Sektör Bazlı TLPT Senaryo Kütüphanesi ── */

function viewDenetim() {
  return `
    ${isAdmin() ? `
    <div class="card">
      <h2>Zaman Sınırlı Dış Denetçi Odası (3. Savunma Hattı)</h2>
      <p class="sub">Dış denetçiye şifre vermeden 7 günlük salt-okunur kanıt odası ve PDF rapor paylaşım bağlantısı oluşturun. İstediğiniz an tek tıkla iptal edebilirsiniz.</p>
      <div class="grid k3">
        <div><label class="sub">Denetim etiketi</label><input id="audLabel" placeholder="Örn. 2026 Q4 BDDK Bağımsız Denetim"></div>
        <div><label class="sub">Geçerlilik süresi (gün)</label><input id="audDays" type="number" min="1" max="30" value="7"></div>
        <div style="display:flex;align-items:flex-end"><button class="primary" id="audCreate" style="width:100%">Denetçi Bağlantısı Oluştur</button></div>
      </div>
      <div id="audCreated" style="margin-top:12px"></div>
      <div style="overflow-x:auto;margin-top:14px">
        <table>
          <thead><tr><th>ID</th><th>Etiket</th><th>Oturum</th><th>Geçerlilik</th><th>Durum</th><th></th></tr></thead>
          <tbody id="audList"><tr><td colspan="6" class="sub">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </div>` : ''}
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <h2>Sektör Bazlı TLPT &amp; Dayanıklılık Senaryo Kütüphanesi</h2>
          <p class="sub">DORA Madde 25–27 uyumlu hazır tatbikat senaryolarını tek tıkla aktif oturumunuza aktarın.</p>
        </div>
        <select id="tlptSector" style="width:auto;min-width:190px">
          <option value="">Tüm sektörler</option>
          <option value="Bankacılık">Bankacılık</option>
          <option value="Ödeme & E-Para">Ödeme &amp; E-Para</option>
          <option value="Sigorta & Emeklilik">Sigorta &amp; Emeklilik</option>
          <option value="Bulut & Üçüncü Taraf">Bulut &amp; Üçüncü Taraf</option>
        </select>
      </div>
      <div style="overflow-x:auto;margin-top:12px">
        <table>
          <thead><tr><th>Kod</th><th>Sektör</th><th>Senaryo</th><th>Saldırı / Kesinti Vektörü</th><th>Hedef RTO</th><th></th></tr></thead>
          <tbody id="tlptBody"><tr><td colspan="6" class="sub">Yükleniyor…</td></tr></tbody>
        </table>
      </div>
    </div>`;
}

async function bindDenetim() {
  async function loadLinks() {
    if (!isAdmin() || !$('#audList')) return;
    try {
      const r = await api('/api/auditor-links');
      const list = r.links || [];
      $('#audList').innerHTML = list.length
        ? list.map((x) => {
            const expired = Date.parse(x.expires_at) < Date.now();
            const st = x.revoked ? '<span class="pill bad">iptal</span>' : expired ? '<span class="pill warn">süresi doldu</span>' : '<span class="pill ok">aktif</span>';
            return `<tr><td class="mono">${esc(x.id)}</td><td><b>${esc(x.label)}</b></td><td class="mono">${esc(x.session_id)}</td>
              <td>${new Date(x.expires_at).toLocaleString('tr-TR')}</td><td>${st}</td>
              <td>${!x.revoked ? `<button class="danger aud-rev" data-id="${esc(x.id)}" style="padding:4px 8px;font-size:11.5px">İptal et</button>` : ''}</td></tr>`;
          }).join('')
        : '<tr><td colspan="6" class="sub">Henüz paylaşım bağlantısı oluşturulmadı.</td></tr>';
      document.querySelectorAll('.aud-rev').forEach((b) =>
        b.addEventListener('click', async () => {
          try {
            await api('/api/auditor-links/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
            toast('Bağlantı iptal edildi', 'ok');
            loadLinks();
          } catch (e) { toast(e.message, 'bad'); }
        }),
      );
    } catch (e) { $('#audList').innerHTML = `<tr><td colspan="6" class="sub">${esc(e.message)}</td></tr>`; }
  }
  await loadLinks();

  $('#audCreate')?.addEventListener('click', async () => {
    try {
      const r = await api('/api/auditor-links', {
        method: 'POST',
        body: JSON.stringify({ label: $('#audLabel').value || 'Dış Denetçi Erişimi', days: Number($('#audDays').value) || 7 }),
      });
      $('#audCreated').innerHTML = `<div class="int" style="margin:0">
        <b>Paylaşım Bağlantısı Hazır (yalnızca bir kez gösterilir):</b>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
          <input id="audUrlOut" readonly value="${esc(r.url)}" style="flex:1;min-width:220px">
          <a class="ghost" href="${esc(r.url)}" target="_blank" rel="noopener" style="padding:8px 12px">Önizle ↗</a>
        </div>
      </div>`;
      toast('Denetçi odası bağlantısı oluşturuldu', 'ok');
      loadLinks();
    } catch (e) { toast(e.message, 'bad'); }
  });

  let tlpt = [];
  function drawTlpt(sec = '') {
    const list = sec ? tlpt.filter((x) => x.sector === sec) : tlpt;
    $('#tlptBody').innerHTML = list.map((x) => `<tr>
      <td class="mono">${esc(x.id)}</td>
      <td><span class="pill">${esc(x.sector)}</span></td>
      <td><b>${esc(x.title)}</b><div class="sub">${esc(x.ref)} · ${esc(x.criteria)}</div></td>
      <td>${esc(x.vector)}</td>
      <td class="mono">${esc(x.target_rto)}</td>
      <td><button class="ghost-btn tlpt-imp" data-id="${esc(x.id)}" style="padding:5px 10px;font-size:12px">Oturuma Ekle</button></td>
    </tr>`).join('') || '<tr><td colspan="6" class="sub">Kayıt yok.</td></tr>';
    document.querySelectorAll('.tlpt-imp').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const r = await api('/api/tlpt-library/import', { method: 'POST', body: JSON.stringify({ template_id: b.dataset.id }) });
          toast(`Senaryo oturuma eklendi (toplam ${r.count})`, 'ok');
        } catch (e) { toast(e.message, 'bad'); }
      }),
    );
  }
  try {
    const r = await api('/api/tlpt-library');
    tlpt = r.scenarios || [];
    drawTlpt();
  } catch (e) { $('#tlptBody').innerHTML = `<tr><td colspan="6" class="sub">${esc(e.message)}</td></tr>`; }
  $('#tlptSector')?.addEventListener('change', (e) => drawTlpt(e.target.value));
}

/* ── router ───────────────────────────────────────────── */

const ROUTES = {
  durum: { title: 'Durum', sub: 'Kurulumunuzun durumu', render: viewDurum, bind: bindCommon, roles: ['user', 'admin'] },
  genel: { title: 'Genel bakış', sub: 'Teknik özet', render: viewGenel, bind: bindCommon, roles: ['admin'] },
  kurulum: { title: 'Kurulum', sub: 'Hizmetler, toleranslar ve adım denetimi', render: viewKurulum, bind: bindKurulum, roles: ['user', 'admin'] },
  roi: { title: 'Üçüncü Taraf (RoI)', sub: 'DORA ICT tedarikçi kayıt defteri ve CSV dışa aktarımı', render: viewRoi, bind: bindRoi, roles: ['user', 'admin', 'auditor'] },
  sozlesme: { title: 'Sözleşme Analizi', sub: 'DORA Madde 30 zorunlu hüküm ve boşluk tarayıcısı', render: viewSozlesme, bind: bindSozlesme, roles: ['user', 'admin', 'auditor'] },
  uyum: { title: 'BDDK & KVKK Matrisi', sub: 'DORA ↔ BDDK BSEBY ↔ KVKK ↔ TCMB eşleştirmesi', render: viewUyum, bind: bindUyum, roles: ['user', 'admin', 'auditor'] },
  denetim: { title: 'Denetim & TLPT', sub: 'Dış denetçi odası ve sektör bazlı TLPT senaryo kütüphanesi', render: viewDenetim, bind: bindDenetim, roles: ['user', 'admin', 'auditor'] },
  kurum: { title: 'Kurum bilgileri', sub: 'Temel bilgiler', render: viewKurum, bind: bindKurum, roles: ['user', 'admin'] },
  parola: { title: 'Parolamı değiştir', sub: 'Hesap güvenliği', render: viewParola, bind: bindParola, roles: ['user', 'admin'] },
  guvenlik: { title: 'Güvenlik', sub: 'İki adımlı doğrulama', render: viewGuvenlik, bind: bindGuvenlik, roles: ['user', 'admin'] },
  ara: { title: 'Ara', sub: 'Kataloglarda metin arama', render: viewAra, bind: bindAra, roles: ['user', 'admin'] },
  yardim: { title: 'Yardım', sub: 'Adım adım kullanım rehberi', render: viewYardim, bind: bindYardim, roles: ['user', 'admin'] },
  pano: { title: 'Canlı pano', sub: 'Anlık durum', render: viewPano, bind: bindPano, roles: ['admin'] },
  baglantilar: { title: 'Sistem bağlantıları', sub: 'Olay, destek, uyum ve envanter sistemleri', render: viewBaglantilar, bind: bindBaglantilar, roles: ['user', 'admin'] },
  entegrasyonlar: { title: 'Entegrasyonlar', sub: 'Teknik bağlantı ayarları', render: viewBaglantilar, bind: bindBaglantilar, roles: ['admin'] },
  envanter: { title: 'Varlıklarım', sub: 'Sunucu ve sistem listesi', render: viewVarliklar, bind: bindVarliklar, roles: ['user', 'admin'] },
  ajanlar: { title: 'Sorumlular', sub: 'Görev atamaları', render: viewSorumlular, bind: bindSorumlular, roles: ['user', 'admin'] },
  belgeler: { title: 'Belgeler', sub: 'Kurulum kayıtları', render: viewBelgeler, bind: () => { loadArtifacts(); bindBelgeExport(); }, roles: ['user', 'admin'] },
  kanitlar: { title: 'Kanıtlar', sub: 'Oturum artefaktları', render: viewBelgeler, bind: () => { loadArtifacts(); bindBelgeExport(); }, roles: ['admin'] },
  siem: { title: 'SIEM olayları', sub: 'Gerçek olay çekme', render: viewSiem, bind: bindSiem, roles: ['admin'] },
  yonetim: { title: 'Yönetim', sub: 'Kullanıcılar ve işlem kaydı', render: viewYonetim, bind: bindYonetim, roles: ['admin'] },
};

function navItems() {
  const admin = isAdmin();
  return admin
    ? [
        ['pano', 'Canlı pano'],
        ['genel', 'Genel bakış'],
        ['kurum', 'Kurum profili'],
        ['kurulum', 'Kurulum'],
        ['roi', 'Üçüncü Taraf (RoI)'],
        ['sozlesme', 'Sözleşme Analizi'],
        ['uyum', 'BDDK & KVKK'],
        ['denetim', 'Denetim & TLPT'],
        ['entegrasyonlar', 'Entegrasyonlar'],
        ['envanter', 'Envanter'],
        ['ajanlar', 'Ajanlar'],
        ['kanitlar', 'Kanıtlar'],
        ['siem', 'SIEM olayları'],
        ['ara', 'Ara'],
        ['guvenlik', 'Güvenlik'],
        ['yonetim', 'Yönetim'],
      ]
    : [
        ['durum', 'Durum'],
        ['roi', 'Üçüncü Taraf (RoI)'],
        ['sozlesme', 'Sözleşme Analizi'],
        ['uyum', 'BDDK & KVKK'],
        ['denetim', 'Denetim & TLPT'],
        ['ara', 'Ara'],
        ['kurulum', 'Kurulum'],
        ['kurum', 'Kurum bilgileri'],
        ['baglantilar', 'Sistem bağlantıları'],
        ['envanter', 'Varlıklarım'],
        ['ajanlar', 'Sorumlular'],
        ['belgeler', 'Belgeler'],
        ['guvenlik', 'Güvenlik'],
        ['yardim', 'Yardım'],
      ].concat([['__kitap', 'El kitabı']]);
}

function currentTab() {
  const hash = location.hash.replace('#', '');
  if (hash === 'giris') return null;
  const tab = hash || (isAdmin() ? 'genel' : 'durum');
  const route = ROUTES[tab];
  if (!route || !route.roles.includes(state.role)) return isAdmin() ? 'genel' : 'durum';
  return tab;
}

let navKey = null;

function sessionLabel() {
  if (!state.exp) return '';
  const left = Math.max(0, Math.round((state.exp - Date.now()) / 60000));
  return left > 0 ? `${left} dk` : 'doldu';
}

function renderShell() {
  const key = `${state.user?.id ?? '-'}:${state.role ?? '-'}`;
  const items = navItems();

  if (key !== navKey) {
    navKey = key;
    $('#nav').innerHTML =
      items
        .map(([id, label]) =>
          id === '__kitap'
            ? `<a href="/app/el-kitabi.html" data-tab="kitap">${t(state.lang, 'nav.kitap', label)}</a>`
            : `<a href="#${id}" data-tab="${id}">${t(state.lang, 'nav.' + id, label)}</a>`,
        )
        .join('') +
      (isAdmin() ? `<a href="/dashboard/" data-tab="panel">Teknik panel</a>` : '') +
      `<a href="#" id="logout" data-tab="cikis">Çıkış</a>`;
    $('#logout').addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Dora-CSRF': '1' } });
      } catch {
        /* çıkışta ağ hatası önemsiz */
      }
      state.user = null;
      state.role = null;
      state.exp = null;
      navKey = null;
      location.hash = '';
      renderLogin('login');
    });
  }

  const langBox = $('#langBox');
  if (langBox) {
    langBox.innerHTML = `<select id="lang" style="width:auto;padding:5px 8px;font-size:12.5px">
      ${LANGS.map((l) => `<option value="${l.code}" ${state.lang === l.code ? 'selected' : ''}>${l.label}</option>`).join('')}
    </select>`;
    langBox.querySelector('#lang').addEventListener('change', (e) => {
      state.lang = normalizeLang(e.target.value);
      document.documentElement.lang = state.lang;
      try {
        localStorage.setItem('dora_lang', state.lang);
      } catch {
        /* gizli mod */
      }
      navKey = null;
      render();
      translateDom(document.body);
    });
  }

  const trialTag = state.tenant?.plan === 'trial' && Number.isFinite(state.tenant?.days_left)
    ? ` · Deneme: ${state.tenant.days_left} gün`
    : '';
  $('#sessionPill').textContent = state.user
    ? `${state.user.name || state.user.username} · ${isAdmin() ? 'yönetici' : 'kullanıcı'}${trialTag} · ${sessionLabel()}`
    : 'giriş yok';
  $('#sessionPill').className = 'pill ' + (isAdmin() ? 'warn' : 'ok');
  $('#saveState').innerHTML = state.user
    ? `<a href="#parola" style="color:inherit;text-decoration:none">parola</a> · <a href="#" id="extend" style="color:inherit;text-decoration:none">oturumu uzat</a>`
    : 'kaydedildi';
  $('#saveState').className = 'pill muted';
  const ext = $('#extend');
  if (ext) {
    ext.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/auth/refresh', { method: 'POST', body: '{}' });
        state.exp = r.exp;
        renderShell();
        toast('Oturum ' + r.session_hours + ' saat uzatıldı', 'ok');
      } catch (err) {
        toast('Uzatılamadı: ' + err.message, 'bad');
      }
    });
  }
}

function render() {
  const otp = location.hash.match(/^#otp=([A-Za-z0-9_.%-]+)$/);
  if (otp && !state.user) {
    // meydan okuma adres çubuğunda/geçmişte kalmasın
    history.replaceState(null, '', location.pathname + location.search);
    renderShell();
    renderOtp(decodeURIComponent(otp[1]));
    return;
  }
  const rt = resetToken();
  if (rt && !state.user) {
    // sıfırlama anahtarı adres çubuğunda/geçmişte kalmasın
    history.replaceState(null, '', location.pathname + location.search);
    renderReset(rt);
    return;
  }
  if (!state.user) {
    renderShell();
    const m = state.needsBootstrap ? 'bootstrap' : (location.hash === '#kayit' && state.selfSignup ? 'register' : 'login');
    renderLogin(m);
    return;
  }
  const tab = currentTab();
  if (!tab) {
    location.hash = isAdmin() ? '#genel' : '#durum';
    return;
  }
  const route = ROUTES[tab];
  renderShell();
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  document.documentElement.lang = state.lang;
  $('#title').textContent = t(state.lang, 'title.' + tab, route.title);
  $('#subtitle').textContent = t(state.lang, 'sub.' + tab, route.sub);
  view.innerHTML = route.render();
  route.bind();
  translateDom(view);
  translateDom($('#nav'));
}

window.addEventListener('hashchange', render);
startTranslator();

(async () => {
  try {
    await loadState();
  } catch (e) {
    view.innerHTML = `<div class="card"><h2>Sunucuya ulaşılamadı</h2><p class="sub">${esc(e.message)}</p></div>`;
    return;
  }
  render();
})();
