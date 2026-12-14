(() => {
  const box = document.getElementById('audBox');
  if (!box) return;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const tok = new URLSearchParams(location.search).get('token') || '';
  let loadedData = null;
  let loadErr = null;

  function isEn() { return document.documentElement.lang === 'en'; }

  function render() {
    const en = isEn();
    if (!tok) {
      box.innerHTML = en
        ? `<h1>Time-Boxed External Auditor Room</h1>
           <p>This read-only room opens with a temporary share link created by an institution administrator under <strong>/app/#denetim</strong>.</p>
           <p>If you have an access token, paste it below to verify:</p>
           <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
             <input id="tokIn" type="text" placeholder="Auditor access token…" style="flex:1;min-width:220px;padding:10px 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--card-2);color:var(--ink);font:inherit">
             <button id="tokGo" type="button" class="btn primary">Open Room</button>
           </div>`
        : `<h1>Zaman Sınırlı Dış Denetçi Odası</h1>
           <p>Bu ekran, kurum yöneticisinin <strong>/app/#denetim</strong> üzerinden oluşturduğu 7 günlük salt-okunur denetim paylaşım bağlantısı ile açılır.</p>
           <p>Elinizde bir erişim belirteci (token) varsa aşağıya yapıştırıp doğrulayabilirsiniz:</p>
           <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
             <input id="tokIn" type="text" placeholder="Denetçi erişim belirteci…" style="flex:1;min-width:220px;padding:10px 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--card-2);color:var(--ink);font:inherit">
             <button id="tokGo" type="button" class="btn primary">Odayı Aç</button>
           </div>`;
      document.getElementById('tokGo')?.addEventListener('click', () => {
        const v = document.getElementById('tokIn')?.value.trim();
        if (v) location.href = '/denetci?token=' + encodeURIComponent(v);
      });
      return;
    }
    if (loadErr) {
      box.innerHTML = en
        ? `<h1>Access Verification Failed</h1><p>${esc(loadErr)}</p><p><a href="/">← Back to home</a></p>`
        : `<h1>Erişim Doğrulanamadı</h1><p>${esc(loadErr)}</p><p><a href="/">← Ana sayfaya dön</a></p>`;
      return;
    }
    if (!loadedData) return;

    const data = loadedData;
    const inst = data.institution || {};
    const sess = data.session || {};
    const phases = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
    const done = phases.filter((p) => sess.phases?.[p]?.status === 'completed').length;
    const arts = data.artifacts || [];
    const pdfHref = `/api/public/auditor-room/report.pdf?token=${encodeURIComponent(tok)}&lang=${en ? 'en' : 'tr'}`;

    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <div class="eyebrow">${en ? 'Read-Only External Audit Room' : 'Salt-Okunur Dış Denetim Odası'} · ${esc(data.label)}</div>
          <h1 style="margin:6px 0">${esc(inst.name || (en ? 'Institution' : 'Kurum'))}</h1>
          <p style="margin:0">${en ? 'Session' : 'Oturum'}: <code>${esc(sess.session_id)}</code> · ${en ? 'Regulator' : 'Otorite'}: <strong>${esc(inst.regulator || sess.regulator || 'BDDK')}</strong> · ${en ? 'Valid until' : 'Geçerlilik'}: ${new Date(data.expires_at).toLocaleString(en ? 'en-US' : 'tr-TR')}</p>
        </div>
        <a class="btn primary" href="${pdfHref}" target="_blank" rel="noopener">${en ? 'Board Audit Report (PDF) ↓' : 'Yönetim Raporu (PDF) ↓'}</a>
      </div>

      <div class="stats num" style="margin:20px 0">
        <div class="stat"><div class="n">${done}/6</div><div class="l">${en ? 'ORL Phases' : 'ORL Fazı'}</div></div>
        <div class="stat"><div class="n">${data.coverage?.ratio ? Math.round(data.coverage.ratio * 100) + '%' : '—'}</div><div class="l">${en ? 'DORA Coverage' : 'DORA Kapsam'}</div></div>
        <div class="stat"><div class="n">${data.roi_count ?? 0}</div><div class="l">${en ? 'RoI Vendors' : 'RoI Tedarikçi'}</div></div>
        <div class="stat"><div class="n">${data.incidents_count ?? 0}</div><div class="l">${en ? 'Incidents' : 'Olay Kaydı'}</div></div>
        <div class="stat"><div class="n">${data.approvals_count ?? 0}</div><div class="l">${en ? 'Approvals' : 'Onay Kaydı'}</div></div>
        <div class="stat"><div class="n">${arts.length}</div><div class="l">${en ? 'Artifacts' : 'Kanıt Dosyası'}</div></div>
      </div>

      <h2>${en ? 'Ed25519 Signing Key Fingerprint' : 'Ed25519 İmza Anahtarı Parmak İzi'}</h2>
      <p><code>${esc(data.evidence_key_fingerprint)}</code> — ${en ? 'All ZIP evidence bundles for this institution are verified with this Ed25519 public key.' : 'Bu kuruma ait tüm ZIP kanıt paketleri bu Ed25519 genel anahtarıyla doğrulanır.'}</p>

      <h2>${en ? `Evidence Artifacts (${arts.length} files)` : `Kanıt Artefakt Listesi (${arts.length} dosya)`}</h2>
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse">
          <thead><tr><th style="text-align:left;padding:8px;border-bottom:1px solid var(--border)">${en ? 'File' : 'Dosya'}</th><th style="text-align:right;padding:8px;border-bottom:1px solid var(--border)">${en ? 'Size' : 'Boyut'}</th><th style="text-align:left;padding:8px;border-bottom:1px solid var(--border)">${en ? 'Last Modified' : 'Son Güncelleme'}</th></tr></thead>
          <tbody>${arts.map((a) => `<tr><td style="padding:8px;border-bottom:1px solid var(--border)"><code>${esc(a.name)}</code></td><td style="padding:8px;border-bottom:1px solid var(--border);text-align:right">${esc(a.size)} B</td><td style="padding:8px;border-bottom:1px solid var(--border)">${a.modified ? new Date(a.modified).toLocaleString(en ? 'en-US' : 'tr-TR') : '—'}</td></tr>`).join('') || `<tr><td colspan="3" style="padding:8px">${en ? 'No artifacts yet.' : 'Henüz artefakt yok.'}</td></tr>`}</tbody>
        </table>
      </div>`;
  }

  window.addEventListener('kb-lang-change', render);

  if (!tok) {
    render();
    return;
  }

  fetch('/api/public/auditor-room?token=' + encodeURIComponent(tok))
    .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
    .then(({ ok, data }) => {
      if (!ok || !data.ok) {
        loadErr = data.error || 'Link is invalid or expired.';
      } else {
        loadedData = data;
      }
      render();
    })
    .catch((e) => {
      loadErr = e.message;
      render();
    });
})();
