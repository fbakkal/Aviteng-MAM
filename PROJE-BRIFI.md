# Playout MAM — Proje Brifi

Bu belge yeni bir çalışma oturumunda bağlamı hızla aktarmak içindir. Ayrıntı için
`docs/MIMARI.md` ve `docs/YOL-HARITASI.md`.

**Depo:** https://github.com/fbakkal/Aviteng-MAM (MIT, herkese açık) — CI her push'ta test
eder; `vX.Y.Z` etiketi Release paketini üretir.

## Amaç

Yayın kuruluşları için bağımsız, VM'e kurulabilen, yayıncılık standartlarına uygun bir
Medya Varlık Yönetimi (MAM) sistemi. Başlangıçta bir playout otomasyonunun (CiB) parçasıydı;
1.0.0 ile ayrı ürün oldu. Playout ile ileride REST API üzerinden konuşacak.

## Bugünkü durum — v1.0.2

- Ana depo (NAS/SAN) salt-okunur taranır; local depoya güvenli aktarım (`.part`, 2'li kuyruk).
- ffprobe ile süre, ffmpeg ile thumbnail — ayrı worker sürecinde; watch folder.
- Metadata (başlık, tür, kategori, anahtar kelime, haklar), subclip.
- Kullanıcılar/yetkiler (`mam`, `mam_delete`, `settings`), scrypt, HttpOnly çerez, kaba kuvvet kilidi.
- REST API v1 + API anahtarları; `/api/health` izleme ucu.
- Arayüz: Medya, Loglar, Ayarlar, Kılavuz (Türkçe).
- Kurulum: Windows (taşınabilir Node+ffmpeg, zamanlanmış görev servisi) ve Linux (systemd).
- Veri: JSON dosyaları, atomik yazma + `.bak` kurtarma.
- Loglama (1.0.2): JSON satır log, işlem kimliği (reqId, AsyncLocalStorage, worker'a kadar),
  kullanıcıya "hata kodu", ffmpeg stderr, 30 gün saklama, Loglar ekranında gün/kimlik süzme,
  tanı paketi. Ayrıntı: `docs/MIMARI.md` §7.
- Kod güvenliği (1.0.2): ESLint, JSDoc + tsc (strictNullChecks), node:test birim testleri,
  hepsi CI'da. Kural: boş catch yok, yeni davranışa test.
- Doğrulanmış: 20.000 klipte liste 181 ms, ~154 MB bellek; Linux'ta temiz kurulum/güncelleme/kaldırma.
  1.0.1: 20.000 ana + 20.000 local klipte katalog açılışı 0,4 sn (1.0.0'da 60 sn+).
- Doğrulanmamış: Windows scriptleri gerçek Windows'ta çalıştırılmadı.

## Teknoloji

Node.js 24 LTS (en az 20), Express 4, ws; React 18 + Vite 5, lucide-react; ffmpeg/ffprobe.
Veritabanı henüz yok — **PostgreSQL 18, v1.1 hedefi** (yol haritasında öne alındı). Port 4100.

Hedef ortam: **Ubuntu Server 26.04 LTS**, baştan **iki VM** (karar: Aralık 2026): MAM VM +
ayrı DB VM. DB VM `linux/db-kur.sh` ile kurulur (PostgreSQL 18, `mam` db/kullanıcı,
yalnızca MAM IP'sinden hostssl + scram, gece pg_dump). Bağlantı: `/root/mam-db-baglanti.txt`.

## Klasörler

```
server/src/     sunucu (server.js, wsHub.js, auth.js, mam*.js, safeJson.js ...)
web/src/        arayüz (App.jsx, MamPanel.jsx, SettingsPanel.jsx ...)
windows/        Windows kurulum/servis scriptleri
linux/          kur.sh, kaldir.sh
docs/           MIMARI.md, YOL-HARITASI.md
scripts/        paketle.sh  (dist/playout-mam-<sürüm>.zip üretir)
tests/          e2e.js  (gerçek ffmpeg klipleriyle uçtan uca, 37 kontrol)
.github/        ci.yml, release.yml
KURULUM.md  SISTEM-GEREKSINIMLERI-VM.md  API.md  CHANGELOG.md  config.ornek.json
```

## Alınmış kararlar

- **Ana depoya asla yazılmaz.** Erişilemezse boş katalog + uyarı, çökme yok.
- **Kimlikler dosya yolundan türetilir** (`main-`/`local-` + md5) — kalıcı.
- **Ağır iş ayrı süreçte** (worker); ana süreç hiçbir zaman ffmpeg beklemez.
- **Arayüze tam katalog yalnızca değişince**; diğer güncellemeler küçük STATUS mesajı.
- **config.json gizlidir** (parola özetleri, API anahtarları): 0600, pakete/depoya girmez.
- API anahtarı yalnızca `mam` yetkisinde; silme/ayar yapamaz.
- PostgreSQL öne alındı (v1.1): iş kuyruğu, denetim izi, Material ID DB'de yaşayacak; önce
  JSON'la yazıp taşımak çift iş olurdu. Adres ayarlanabilir: aynı VM ya da ayrı DB VM'i.

## Çalışma kuralları

- Arayüz metinleri, belgeler ve yanıtlar **Türkçe**.
- Her değişiklikten sonra: `node --check` (sunucu), `vite build` (arayüz), ilgili uçtan uca
  test (gerçek ffmpeg klipleri), arayüz değiştiyse Playwright, bash scriptleri için shellcheck.
- Windows `.bat` dosyalarında Türkçe karakter yok (ASCII), CRLF; `.ps1` UTF-8 BOM — paketleme betiği halleder.
- Sürüm: `server/package.json` + `CHANGELOG.md`; paket `bash scripts/paketle.sh`.
- Git: GitHub `fbakkal/Aviteng-MAM`; `main` + özellik dalları; commit/push yalnızca istenince.
- Test: `npm run check` (lint + tip + birim) ve `node tests/e2e.js`; CI ikisini de çalıştırır.
- **Her değişiklikten sonra GitHub'a gönderilir** (kullanıcı isteği).

## Bilinen teknik borç

Önizleme ham dosyayı akıtır (MXF/ProRes oynamaz) · metadata dosya yoluna bağlı (subclip'in
metadata'sı ana klibinkiyle aynı) · JSON depolama (~50 bin klip sınırı) · oturumlar bellekte ·
TLS yok · denetim izi yok.

## Sıradaki adım

v1.1 PostgreSQL: şema + migration, veri erişim katmanı, JSON → DB geçiş aracı, oturumlar DB'de,
Ayarlar > Veritabanı ekranı (uzak DB'ye bağlantı; db-kur.sh'nin ürettiği bilgilerle).
Ardından v1.2 iş kuyruğu + proxy.
