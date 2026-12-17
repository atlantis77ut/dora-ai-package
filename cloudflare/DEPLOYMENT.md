# KontratBank üretim yayını

Cloudflare Workers Builds, main dalını cloudflare/ dizininden yayımlar.
Worker adı `dora-ai-package`. Önizleme derlemeleri kapalıdır.

- Statik dosyaları hazırlamak için `npm run build:assets` çalışır.
- Üretim komutu `npm run deploy` varlıkları yeniden üretip Worker'ı yayımlar.
- Yayından sonra Cloudflare üzerindeki etkin sürümü ve kontratbank.com üzerindeki Türkçe ve İngilizce rehberleri kontrol edin.
