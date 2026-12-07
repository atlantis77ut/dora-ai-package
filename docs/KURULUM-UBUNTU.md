# Ubuntu Kurulumu ve Genel Test

Bu belge, paketi bir Ubuntu sunucusuna kurup tarayıcıdan görmek ve tüm doğrulamaları
çalıştırmak için gereken adımları verir.

Son güncelleme: 2026-11-18 · Sürüm 1.32.0

---

## 1. Ne gerekiyor

| Gereksinim | Neden | Not |
|---|---|---|
| **Node.js 18+** | CLI ve statik sunucu | 20 veya 22 LTS önerilir. `npm install` **gerekmez** |
| **git** | Klonlamak için | Offline kurulumda gerekmez (`--offline`) |
| **~50 MB disk** | Depo + üretilen çıktılar | Artefaktlar küçük; log yok |
| **1 çekirdek / 256 MB RAM** | Statik dosya sunumu | Ölçülen: boşta ~40 MB |
| ~~GPU~~ | **Gerekmez** | Paket hesap yapmıyor, dosya sunuyor |
| 8080/tcp (veya seçtiğiniz port) | Dashboard erişimi | Yalnız iç ağda açmanız yeterli |

**Ağ:** kurulum sonrası dış bağlantı gerekmez. Dashboard harici CDN/font kullanmaz; kapalı
ağda da açılır.

---

## 2. Hangi sunucu

İki makine de bu iş için **fazlasıyla yeterli**; iş yükü tek çekirdeği bile doldurmaz.
Seçim, kaynak değil **operasyonel** gerekçeyle yapılmalı:

| | Sunucu A (5700X3D / 3060 Ti 8 GB / 16 GB / 128 GB NVMe) | Sunucu B (Ryzen 7900 / 3060 Ti 8 GB / 16 GB / 1 TB NVMe + 4 TB SSD) |
|---|---|---|
| CPU | Fazla | Fazla |
| RAM | Fazla | Fazla |
| Disk | **128 GB — dar** | **1 TB + 4 TB — rahat** |
| Öneri | — | **Bunu kullanın** |

**Neden B:** paket bugün 50 MB ama pilotlarda kanıt paketleri, PDF'ler ve oturum artefaktları
birikir; 128 GB'lık diskte bunları tutmak gereksiz sıkışıklık yaratır. Ayrıca 7900 daha yeni
çekirdek mimarisi — fark bu iş yükünde ölçülmez ama yedek/arşiv işleri için baş payı kalır.

**GPU'lar kullanılmıyor.** İki makinede de 3060 Ti boşta durur; bu paket için bir anlamı yok.
İleride "ajan çalıştırıcısı" (yerel LLM) eklenirse o zaman VRAM konuşulur — o katman bu paketin
kapsamında değil.

---

## 3. Kurulum (3 komut)

```bash
# 1) dosyaları getir
git clone https://github.com/atlantis77ut/dora-ai-package.git /opt/dora-ai-package

# 2) genel testi çalıştır (kurulum öncesi doğrulama)
bash /opt/dora-ai-package/scripts/smoke-test.sh

# 3) servisi kur ve başlat
sudo bash /opt/dora-ai-package/scripts/install-ubuntu.sh --service --port 8080
```

Tek adımda kurulum + test + servis:

```bash
sudo bash scripts/install-ubuntu.sh --service --port 8080
```

Seçenekler:

| Seçenek | Anlamı |
|---|---|
| `--dir /srv/dora` | Kurulum dizini (varsayılan `/opt/dora-ai-package`) |
| `--port 8081` | Dinlenecek port (varsayılan 8080) |
| `--service` | systemd servisi kur, `dora` kullanıcısı oluştur, başlat |
| `--offline` | Klonlama yok; mevcut dizini hedefe kopyalar |
| `--no-tests` | Test adımını atla |

Node.js yoksa betik **kurulum yapmaz**, komutu gösterir:

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
```

---

## 4. Erişim

Servis varsayılan olarak **yalnız `127.0.0.1`** üzerinde dinler; dışarıya §5'teki nginx + TLS
ile açılır. Sunucunun kendisinde:

```
http://127.0.0.1:8080/            → /app/ yönlendirmesi
http://127.0.0.1:8080/app/        → uygulama (giriş)
http://127.0.0.1:8080/dashboard/  → KPI, fazlar, süreçler, kontroller (yönetici oturumu)
http://127.0.0.1:8080/healthz     → {"ok":true,"version":"…"}
```

TLS'siz doğrudan erişim gerekiyorsa (lab, önerilmez) `/etc/dora/dora.env` içine
`HOST=0.0.0.0` yazıp servisi yeniden başlatın ve portu yalnız iç ağa açın:

```bash
sudo install -d -m 750 /etc/dora
echo 'HOST=0.0.0.0' | sudo tee -a /etc/dora/dora.env
sudo chmod 600 /etc/dora/dora.env && sudo systemctl restart dora-ai-package
sudo ufw allow from 10.0.0.0/8 to any port 8080 proto tcp
```

Kurulum betiği uygulama kodunu `root:root` (servis için salt okunur), `web-data/` ve
`.dora-onboarding/` dizinlerini `dora:dora` (700) yapar.

Servisi yönetmek:

```bash
sudo systemctl status dora-ai-package
sudo journalctl -u dora-ai-package -f
sudo systemctl restart dora-ai-package
```

---

## 4b. İlk açılış ve kullanıcılar

`/app/` ilk açıldığında **yönetici hesabı** oluşturmanızı ister: kurulum anahtarı, kullanıcı
adı ve en az 8 karakterli parola. Kurulum anahtarı servis ilk açıldığında üretilir, günlüğe
yazılmaz ve tek kullanımlıktır (hesap oluşunca silinir); sunucuyu ağda ilk bulan kişinin
yönetici olmasını önler:

```bash
sudo cat /opt/dora-ai-package/web-data/bootstrap-token
```

Bu hesap:

- teknik paneli (`/dashboard/`) ve kanıt JSON'larını görür,
- **Yönetim** sekmesinden kullanıcı ekler (rol: yönetici / kullanıcı),
- işlem kaydını (giriş, kayıt, kullanıcı değişikliği) görür.

Kullanıcı rolü yalnız iş arayüzünü görür: Durum, Kurum bilgileri, Sistem bağlantıları,
Varlıklarım, Sorumlular, Belgeler — süreç kodu, JSON veya teknik sayaç yok.

`web-data/users.json`, `web-data/secret.key`, `web-data/audit.log` 0600 izniyle yazılır;
`web-data/` dizinini yedeklerken bu dosyaları da koruyun.

Güvenlik varsayılanları: giriş denemeleri IP + kullanıcı başına sınırlıdır (artan kilit süresi),
çıkış oturumu sunucuda iptal eder, oturum en çok 7 gün sürer (yenileme uzatmaz), iki adımlı
doğrulamayı açmak parolayı yeniden ister ve aynı TOTP kodu iki kez kabul edilmez. Bu sürüme
yükseltmede herkes bir kez yeniden giriş yapar.

## 4c. SSO (kurumsal giriş)

Entra ID veya Keycloak bağlamak için: [`SSO-KURULUM.md`](SSO-KURULUM.md).
TLS olmadan SSO çalışmaz; önce §5'teki HTTPS kurulumunu tamamlayın.

## 4d. Yedekleme

```bash
sudo node /opt/dora-ai-package/scripts/install-backup-timer.mjs
# her gün 02:30 · /var/backups/dora · son 8 yedek · kurulumda bir kez doğrulama
```

Yedek `web-data/` + `.dora-onboarding/` dizinlerini tek zip'te toplar; her çalıştırmada
manifest + sha256 doğrulanır, doğrulama geçmezse budama yapılmaz. Ayrıntı, geri yükleme ve
tatbikat: [`YEDEKLEME.md`](YEDEKLEME.md).

## 5. HTTPS (üretim için gerekli)

Paket TLS'i kendisi sonlandırmaz; nginx sonlandırır, uygulama `127.0.0.1` üzerinde dinler.

```bash
sudo node /opt/dora-ai-package/scripts/install-tls.mjs --domain dora.ornek.local --email admin@ornek.local
```

Betik nginx + certbot kurar, Let's Encrypt sertifikası alır, 80 → 301 yönlendirmesini yazar,
giriş uçlarına hız sınırı koyar ve uygulamayı yerel arayüze çeker.

- Ayrıntı, doğrulama komutları, yenileme ve geri alma: [`URETIM-TLS.md`](URETIM-TLS.md)
- Kendinden imzalı sertifikayla lab denemesi: `--self-signed`
- Hiçbir şey yazmadan plan görmek: `--dry-run`

Düz HTTP ile devam ederseniz §4'teki `HOST=0.0.0.0` + ufw adımlarıyla yalnız iç ağa açın.
SMTP için de TLS gerekir (ayrıntı: [`EPOSTA.md`](EPOSTA.md)).

Giriş deneme sınırları istemci IP'sine göre çalışır. Aynı makinedeki nginx'in `X-Real-IP`
başlığı kullanılır; vekil başka bir makinedeyse uygulama `--trust-proxy` ile başlatılmalıdır,
aksi hâlde tüm istekler vekilin adresinden gelmiş sayılır. Her iki durumda vekil başlığı
`$remote_addr` ile ezmelidir (`deploy/nginx/dora-proxy.conf` ezer).

---

## 6. Offline kurulum (ağ erişimi olmayan sunucu)

```bash
# geliştirme makinesinde — yalnız depoda izlenen dosyalar (web-data/, özel anahtarlar ve
# yerel oturumlar pakete girmez)
git -C dora-ai-package archive --format=tar.gz -o dora.tar.gz HEAD

# sunucuya taşı
scp dora.tar.gz kullanici@sunucu:/tmp/

# sunucuda
sudo mkdir -p /opt/dora-ai-package && sudo tar -xzf /tmp/dora.tar.gz -C /opt/dora-ai-package
sudo bash /opt/dora-ai-package/scripts/install-ubuntu.sh --offline --service
```

---

## 7. Genel test

`scripts/smoke-test.sh` sekiz adımı sırayla çalıştırır ve özet verir:

```
== 0) Ortam                node v20.x
== 1) Katalog şemaları     validate --strict
== 2) Kural motoru         49 kural söz dizimi
== 3) 6 fazlı demo         6/6 faz
== 4) Kabul senaryoları    27/27 assertion
== 5) Kanıt paketi         demo-export
== 6) Dış veri alımı       demo-ingest
== 7) DORA eşlemesi        %100 kapsama
== 8) Dashboard + site     üretim
ÖZET: 12 geçti · 0 başarısız
```

Bir adım başarısız olursa betik hangi adımda durduğunu ve son 15 satırı yazar; çıkış kodu 1'dir.

---

## 8. Sorun giderme

| Belirti | Olası neden | Çözüm |
|---|---|---|
| `node: command not found` | Node kurulu değil | §3'teki nodesource komutu |
| `Node.js 18+ gerekli` | Eski sürüm | `node -v` kontrol, yükselt |
| `EADDRINUSE` | Port dolu | `--port 8081` veya `ss -ltnp \| grep 8080` |
| Sayfa açılmıyor | ufw / güvenlik grubu | Portu iç ağa aç (§4) |
| `permission denied` (dosya) | `dora` kullanıcısı veri dizinine yazamıyor | `sudo chown -R dora:dora /opt/dora-ai-package/web-data /opt/dora-ai-package/.dora-onboarding` (kod `root` kalmalı) |
| İlk kurulumda "kurulum anahtarı hatalı" | Anahtar eksik/yanlış kopyalandı | `sudo cat …/web-data/bootstrap-token`; dosya yoksa servisi yeniden başlatın |
| Servis sürekli yeniden başlıyor | Yanlış node yolu | `which node` → unit içindeki `ExecStart` ile karşılaştır |
| Dashboard boş görünüyor | `dashboard/` üretilmemiş | `node docs/tools/build-dashboard.mjs` |

---

## 9. Bu makinede ne test edildi (dürüst not)

- `tools/serve.mjs`: yerel olarak çalıştırıldı — `/`, `/dashboard/`, PNG, `/healthz` 200 döndü;
  yol dışına çıkma denemesi engellendi.
- `scripts/install-ubuntu.sh` ve `scripts/smoke-test.sh`: **bu ortamda çalıştırılamadı**
  (Windows sandbox bash sürecini başlatmıyor). Satır sonları LF olarak doğrulandı ve komutlar
  tek tek elle denendi; ilk gerçek çalıştırma sunucuda olacak. Beklenmedik bir hata olursa
  çıktıyı gönderin, düzelteyim.
