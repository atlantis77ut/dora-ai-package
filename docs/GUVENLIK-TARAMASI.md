# Güvenlik Taraması

Tarih: 9 Kasım 2026 · Sürüm 1.15.0 · Kapsam: paket deposu + çalışan uygulama sunucusu

Yöntem: `node onboarding/cli/tools/security-scan.mjs` (statik desenler + canlı HTTP kontrolleri)
ve elle kod incelemesi. Tarama **bağımlılık kullanmaz** (paket sıfır bağımlılıklıdır).

```bash
cd onboarding/cli && node tools/security-scan.mjs
```

---

## 1. Özet

| Önem | İlk tarama | Düzeltme sonrası |
|---|---|---|
| Yüksek | 2 | **0** |
| Orta | 6 | **0** |
| Düşük | 2 | 1 (elle inceleme notu) |

İlk turda çıkan 2 "yüksek" bulgu **yanlış pozitifti** (test dosyalarındaki sabit parolalar).
Tarayıcı test/demo dosyalarını hariç tutacak şekilde düzeltildi. Orta bulguların tamamı gerçekti
ve giderildi.

---

## 2. Giderilen bulgular

| # | Bulgu | Önem | Durum |
|---|---|---|---|
| 1 | Güvenlik başlıkları yok (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, CSP) | Orta | **Giderildi** — tüm yanıtlara eklendi |
| 2 | `/api/health` kimlik doğrulaması istiyordu (izleme kırılıyordu) | Düşük | **Giderildi** — herkese açık |
| 3 | Denetim kaydı `audit.log` varsayılan izinlerle yazılıyordu | Orta | **Giderildi** — `0600` |
| 4 | `unzipStore` açılmış boyut/girdi sınırı yoktu (zip bomb) | Orta | **Giderildi** — 100 MB / 5000 girdi |
| 5 | Entegrasyon testi bulut meta veri adresine istek atabiliyordu (SSRF) | Orta | **Giderildi** — `169.254.169.254`, `metadata.google.internal` reddedilir |
| 6 | OIDC `issuer` aynı şekilde serbestti | Orta | **Giderildi** — aynı engel `discover()` içinde |
| 7 | CSRF taraması yanlış ucu deniyordu (login muaf) | — | Tarayıcı düzeltildi: `PUT /api/institution` → 403 |

### 2026-12 kapsamlı inceleme sonrası

| Alan | Değişiklik |
|---|---|
| Statik dosyalar | Yalnız izinli alanlar (`app`, `dashboard`, `site`, `docs`) ve uzantılar sunulur; `web-data/`, `.git/`, özel anahtarlar 404 |
| İlk kurulum | Tek kullanımlık kurulum anahtarı (`web-data/bootstrap-token`) zorunlu |
| Oturum | `sid` + ilk giriş anı; çıkış sunucuda iptal eder; 7 gün mutlak sınır; eski biçim reddedilir |
| Giriş | IP + kullanıcı ve kullanıcı başına deneme sınırı (artan kilit); bilinmeyen kullanıcıda da scrypt maliyeti |
| 2FA | Aynı TOTP adımı ikinci kez kabul edilmez; meydan okuma tek kullanımlık; kurulum parola ister; kurtarma kodları 80 bit |
| SSO | `iss`+`sub` bağı; e-postayla bağlama yalnız doğrulanmış e-postada veya "IdP e-postasına güven" açıkken; nonce zorunlu, `kid` eşleşmesi, ES256 P1363, keşif `issuer` eşitliği, `https` zorunlu; TOTP SSO'da da istenir |
| SSRF | `netguard.safeFetch`: DNS çözümü denetlenir (IPv4-eşlemeli, NAT64, bağlantı-yerel, meta veri), yönlendirme izlenmez, boyut/süre sınırı — SIEM, OIDC, bağlantı testi |
| CSRF | `X-Dora-CSRF` giriş, ilk kurulum, sıfırlama ve 2FA dahil tüm yazma isteklerinde |
| Artefaktlar | Ad kuralı (küçük harf karşılaştırma); yapısal dosyalar okunmaz; kapı denetimlerinin okuduğu dosyalar API'den yazılamaz; yazma yalnız yönetici |
| Kanıt paketi | Lisans anahtarı pakete girmez; sembolik bağlantı izlenmez |
| Dış veri alımı | `session.json`, `ingest-log.json` vb. ayrılmış adlar ve sembolik bağlantılar reddedilir |
| SMTP | TLS zorunlu (varsayılan; `localhost` ve açık izin hariç); STARTTLS sonrası yetenekler yeniden okunur; şifresiz bağlantıda kimlik bilgisi gönderilmez; adres doğrulama; meta veri adresi yasak |
| Sırlar | SIEM/entegrasyon ucu, OIDC issuer ya da SMTP sunucusu değişince saklı token/secret/parola yeniden girilmeden kullanılmaz |
| Vekil | `X-Real-IP` yalnız geçerli bir IP ise ve aynı makinedeki vekilden (loopback) ya da `--trust-proxy` ile gelirse kullanılır; vekil başlığı `$remote_addr` ile ezer |
| Denetim CSV | `= + - @` ile başlayan hücreler formül olarak çalışmaz |
| Hata iletileri | Dosya sistemi/program hataları istemciye ayrıntı vermez (500 `sunucu hatası`) |
| Dağıtım | Servis varsayılanı `HOST=127.0.0.1`; kod `root`, veri `dora`; yedek zip `0600`; Actions SHA'ya sabit; compose `ajv-cli@5.0.0`, root değil |

### Uygulanan başlıklar

```
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
Content-Security-Policy: default-src 'self'; img-src 'self' data:;
  style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self';
  frame-ancestors 'none'; base-uri 'none'; form-action 'self'
```

CSP `script-src 'self'` ile sıkı tutuldu; uygulamada satır içi betik yok (tek `<script src>`),
satır içi stil yalnızca yerleşim amaçlı olduğu için `style-src 'unsafe-inline'`.

---

## 3. Doğrulanan kontroller

| Kontrol | Sonuç |
|---|---|
| Oturumsuz `/api/state`, `/api/users`, `/api/audit`, `/api/sessions` | 401 |
| CSRF başlıksız yazma ve giriş | 403 |
| `/web-data/secret.key`, `/web-data/users.json`, `/.git/config`, `/onboarding/license/dev-private.pem`, `/.env` | 404 |
| `/dashboard/` oturumsuz | 302 → giriş |
| Yol dışına çıkma (`..%2f`) | reddedildi |
| Parola saklama | scrypt (N=16384), kullanıcı başına tuz |
| Oturum çerezi | `HttpOnly`, `SameSite=Lax`, HTTPS'te `Secure`, 8 saat (ayarlanabilir), 7 gün mutlak sınır, çıkışta sunucu tarafı iptal |
| Parola değişince eski oturum | 401 (token `pv` alanı) |
| Token karşılaştırmaları | `timingSafeEqual` |
| Lisans imzası | Ed25519, `crypto.verify` |
| Kanıt paketi | sha256 + hash zinciri + imza; kurcalama yakalanıyor |
| Bağımlılık | **yok** (npm paketi değil, sıfır bağımlılık) |
| İstek gövdesi sınırı | 5 MB |
| SIEM yanıt sınırı | 5 MB, 15 sn zaman aşımı, yönlendirme izlenmez |
| Denetim kaydı | `web-data/audit.log`, `0600` |
| Kullanıcı/anahtar dosyaları | `web-data/*.json|pem`, `0600` |

---

## 4. Kalan riskler (kabul edilmiş)

| # | Risk | Neden kabul edildi | Öneri |
|---|---|---|---|
| 1 | **TLS yok** | Uygulama ters vekil arkasında çalışacak şekilde tasarlandı | nginx/Caddy + sertifika; `Secure` çerez o zaman devreye girer |
| 2 | API anahtarları diskte düz metin (`secrets.json`, `0600`) | Bağımlılıksız kalmak için KMS/HSM entegrasyonu yok | Üretimde dosya sistemi şifreleme veya KMS |
| 3 | Deneme sayaçları bellekte; servis yeniden başlayınca sıfırlanır | Bağımlılıksız, tek süreç | Vekilde `limit_req` (install-tls.mjs kurar) |
| 4 | Kullanıcı başına kilit (20 hata → 5 dk, artan) | Dağıtık parola denemesine karşı gerekli; parolası daha önce doğru girilmiş tarayıcı (imzalı `dora_device` çerezi, 30 gün; parola değişince geçersiz) kilitten etkilenmez; deneme tablosu dolduğunda etkin kilitler en son atılır | İzleme: `login_failed` kayıtları |
| 5 | — | Giderildi: genel hata iletisi | — |
| 6 | SSRF koruması özel IP'lere (RFC1918, CGNAT, ULA) izin verir | Şirket içi SIEM/IdP özel IP'de çalışır; uçları yalnız yönetici tanımlar | Vekil katmanında çıkış filtresi |
| 7 | XSS taraması sezgisel (28 `innerHTML` satırı işaretlendi) | Tüm kullanıcı verisi `esc()` ile kaçırılıyor; işaretlenenler sayı/tarih/sınıf adı ifadeleri | Kod incelemesi yapıldı, gerçek bulgu yok |
| 8 | TOTP sırrı `users.json` içinde | KMS yok | Üretimde HSM/KMS |
| 9 | SSO testi yalnız yerel sahte sağlayıcıyla | Gerçek IdP erişimi yok | Entra/Keycloak ile doğrulama |

---

## 5. Elle inceleme notları

- **Şablon kaçışı**: `app.js` içinde kullanıcı kaynaklı metinler (kurum adı, kullanıcı adı,
  artefakt adı, SIEM olay başlığı/kaynağı, hata mesajı) `esc()` üzerinden geçiyor. `textContent`
  kullanılan yerlerde ek kaçış gerekmiyor.
- **Dosya yolları**: artefakt adları katı ad kuralıyla (`^[a-z0-9][a-z0-9_.-]*\.(json|ya?ml)$`,
  küçük harfe çevrilerek) sınırlandırılıyor; oturum kimliği nokta bölümü içeremez; statik
  sunucuda izinli alan listesi + `realpath` kontrolü var.
- **CSV**: 5 MB gövde sınırı, 2000 satır sınırı, alan uzunlukları kesiliyor.
- **ZIP**: paketleme `store` (sıkıştırma yok) — zip bomb riski düşük; yine de açma sınırları eklendi.
- **Olay normalizasyonu**: SIEM'den gelen alanlar kırpılıyor (başlık 300 karakter), ham veri
  saklanıyor ama arayüzde `esc()` ile gösteriliyor.

---

## 6. Tekrar çalıştırma

```bash
# sunucu ayaktayken
cd onboarding/cli && node tools/security-scan.mjs

# farklı hedef
node tools/security-scan.mjs --url http://127.0.0.1:8090
```

Çıkış kodu: yüksek bulgu varsa **1**, yoksa **0** — CI'ya eklenebilir.
