(() => {
  const box = document.getElementById('audBox');
  if (!box) return;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const tok = new URLSearchParams(location.search).get('token') || '';

  if (!tok) {
    box.innerHTML = `
      <h1>Zaman Sınırlı Dış Denetçi Odası</h1>
      <p>Bu ekran, kurum yöneticisinin <strong>/app/#denetim</strong> üzerinden oluşturduğu 7 günlük salt-okunur denetim paylaşım bağlantısı ile açılır.</p>
      <p>Elinizde bir erişim belirteci (token) varsa aşağıya yapıştırıp doğrulayabilirsiniz:</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <input id="tokIn" type="text" placeholder="Denetçi erişim belirteci…" style="flex:1;min-width:220px;padding:10px 12px;border-radius:10px;border:1px solid var(--border-strong);background:var(--card-2);color:var(--ink);font:inherit">
        <button id="tokGo" type="button" class="btn primary">Odayı Aç</button>
      </div>`;
    const go = () => {
      const v = document.getElementById('tokIn')?.value.trim();
      if (v) location.href = '/denetci?token=' + encodeURIComponent(v);
    };
    document.getElementById('tokGo')?.addEventListener('click', go);
    return;
  }

  fetch('/api/public/auditor-room?token=' + encodeURIComponent(tok))
    .then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }))
    .then(({ ok, data }) => {
      if (!ok || !data.ok) {
        box.innerHTML = `<h1>Erişim Doğrulanamadı</h1><p>${esc(data.error || 'Bağlantı geçersiz veya süresi dolmuş.')}</p><p><a href="/">← Ana sayfaya dön</a></p>`;
        return;
      }
      const inst = data.institution || {};
      const sess = data.session || {};
      const phases = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
      const done = phases.filter((p) => sess.phases?.[p]?.status === 'completed').length;
      const arts = data.artifacts || [];
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div>
            <div class="eyebrow">Salt-Okunur Dış Denetim Odası · ${esc(data.label)}</div>
            <h1 style="margin:6px 0">${esc(inst.name || 'Kurum')}</h1>
            <p style="margin:0">Oturum: <code>${esc(sess.session_id)}</code> · Otorite: <strong>${esc(inst.regulator || sess.regulator || 'BDDK')}</strong> · Geçerlilik: ${new Date(data.expires_at).toLocaleString('tr-TR')}</p>
          </div>
          <a class="btn primary" href="/api/public/auditor-room/report.pdf?token=${encodeURIComponent(tok)}" target="_blank" rel="noopener">Yönetim Raporu (PDF) ↓</a>
        </div>

        <div class="stats num" style="margin:20px 0">
          <div class="stat"><div class="n">${done}/6</div><div class="l">ORL Fazı</div></div>
          <div class="stat"><div class="n">${data.coverage?.ratio ? Math.round(data.coverage.ratio * 100) + '%' : '—'}</div><div class="l">DORA Kapsam</div></div>
          <div class="stat"><div class="n">${data.roi_count ?? 0}</div><div class="l">RoI Tedarikçi</div></div>
          <div class="stat"><div class="n">${data.incidents_count ?? 0}</div><div class="l">Olay Kaydı</div></div>
          <div class="stat"><div class="n">${data.approvals_count ?? 0}</div><div class="l">Onay Kaydı</div></div>
          <div class="stat"><div class="n">${arts.length}</div><div class="l">Kanıt Dosyası</div></div>
        </div>

        <h2>Ed25519 İmza Anahtarı Parmak İzi</h2>
        <p><code>${esc(data.evidence_key_fingerprint)}</code> — Bu kuruma ait tüm ZIP kanıt paketleri bu Ed25519 genel anahtarıyla doğrulanır.</p>

        <h2>Kanıt Artefakt Listesi (${arts.length} dosya)</h2>
        <div style="overflow-x:auto">
          <table style="width:100%;border-collapse:collapse">
            <thead><tr><th style="text-align:left;padding:8px;border-bottom:1px solid var(--border)">Dosya</th><th style="text-align:right;padding:8px;border-bottom:1px solid var(--border)">Boyut</th><th style="text-align:left;padding:8px;border-bottom:1px solid var(--border)">Son Güncelleme</th></tr></thead>
            <tbody>${arts.map((a) => `<tr><td style="padding:8px;border-bottom:1px solid var(--border)"><code>${esc(a.name)}</code></td><td style="padding:8px;border-bottom:1px solid var(--border);text-align:right">${esc(a.size)} B</td><td style="padding:8px;border-bottom:1px solid var(--border)">${a.modified ? new Date(a.modified).toLocaleString('tr-TR') : '—'}</td></tr>`).join('') || '<tr><td colspan="3" style="padding:8px">Henüz artefakt yok.</td></tr>'}</tbody>
          </table>
        </div>`;
    })
    .catch((e) => {
      box.innerHTML = `<h1>Bağlantı Hatası</h1><p>${esc(e.message)}</p>`;
    });
})();
