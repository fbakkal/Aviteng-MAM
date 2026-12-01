# Playout MAM — Mimari

Sürüm 1.0.1 itibarıyla sistemin nasıl çalıştığı, neden böyle tasarlandığı ve bilinen
sınırları. Kodda büyük bir değişiklik yapıldığında bu belge de güncellenir.

---

## 1. Süreçler

```
                 tarayıcılar (operatörler)              entegrasyonlar (playout, betikler)
                        │  HTTP + WebSocket (/ws)                │  REST /api/v1  (X-API-Key)
                        ▼                                        ▼
 ┌──────────────────────────────────────────────────────────────────────────────┐
 │ ANA SÜREÇ  server/src/server.js  (Node.js, tek iş parçacığı, port 4100)        │
 │  • kimlik/yetki (auth.js)     • WebSocket merkezi (wsHub.js)                   │
 │  • REST API, medya akışı      • katalog bellekte (state.js)                    │
 │  • local'e aktarım kuyruğu (mediaTransfer.js, en fazla 2 kopya)                │
 │  • sağlık kontrolleri (ffmpeg, depo erişimi) • periyodik tarama               │
 └───────────────▲───────────────────────────────────────────┬──────────────────┘
                 │ IPC (child_process.fork)                  │ okuma
 ┌───────────────┴───────────────────────────┐               ▼
 │ WORKER  server/src/mamWorker.js            │     ANA DEPO (NAS/SAN, salt-okunur)
 │  • ffprobe ile süre   • ffmpeg thumbnail   │     LOCAL DEPO (hızlı disk, yazılır)
 │  • talep üzerine thumbnail / ffprobe       │     CACHE (metadata, indeks, thumbnail)
 │  • watch folder (fs.watch)                 │
 │  • iş başına en fazla 2 eşzamanlı ffmpeg   │
 └────────────────────────────────────────────┘
```

**Neden iki süreç?** Node tek iş parçacıklıdır. Binlerce dosya için ffprobe/ffmpeg
çalıştırmak ana süreçte yapılırsa arayüz ve API donar. Ağır işler worker'dadır — arayüzün
tek tek istediği thumbnail (`/api/thumb`) ve teknik analiz (`/api/probe`) dahil; ana süreç
yalnızca açılışta `ffmpeg -version` ile araç kontrolü yapar. Worker
çökerse ana süreç onu 5 kez/dakika sınırıyla yeniden başlatır, ana süreç ölürse worker
IPC kopunca kendini kapatır (Windows alt süreçleri otomatik öldürmez).

## 2. Modüller (server/src)

| Dosya | Görev |
|---|---|
| `server.js` | HTTP sunucusu, giriş/çıkış, REST API v1, medya akışı (Range), sağlık kontrolleri, açılış/kapanış |
| `wsHub.js` | WebSocket: bağlantıda oturum doğrulama, komut başına yetki, yayın (STATE/STATUS/NOTICE) |
| `auth.js` | kullanıcılar, scrypt parola özeti, oturumlar (bellekte), kaba kuvvet kilidi |
| `config.js` | config.json yükleme (varsayılanlarla birleştirme), atomik + 0600 kayıt |
| `state.js` | bellekteki katalog ve yardımcılar (`pushLog`, `id`) |
| `mediaScanner.js` | ana depo taraması (yalnız listeleme), kalıcı kimlik, süre önbelleği |
| `persistence.js` | local depo diskten geri yükleme, local indeks, kalıcı kimlik |
| `assetResolver.js` | ana → local aktarımı başlatma (çift kopya önleme) |
| `mediaTransfer.js` | `.part` ile güvenli kopya, 2'li kuyruk |
| `mam.js` | metadata şeması, subclip, thumbnail yolu/önbelleği, ffprobe, local silme |
| `mamService.js` | worker yönetimi, katalog yükleme, zenginleştirme (süre/thumbnail), yeniden başlatma |
| `mamWorker.js` | ayrı süreç: ffprobe, thumbnail (kısa klip yedekli kare), watch folder |
| `safeJson.js` | kritik dosyalar için atomik yazma + bozulmada .bak'tan kurtarma |
| `logger.js` | günlük log dosyası + bellek halkası, kullanıcı (actor) alanı |

Arayüz (web/src): `App.jsx` (kabuk, uyarılar, bildirimler), `MamPanel.jsx` (katalog,
detay, metadata, subclip), `SettingsPanel.jsx`, `LogPanel.jsx`, `HelpPanel.jsx`,
`useAuth.js`, `useSocket.js`. React + Vite; derlenmiş hali `web/dist`.

## 3. Veri

Veritabanı yoktur; kalıcı veri `storage.cachePath` altında JSON dosyalarındadır.

| Dosya | İçerik | Anahtar | Kaybı |
|---|---|---|---|
| `config.json` (ayrı yol) | ayarlar, kullanıcılar, API anahtarları | — | kritik |
| `mam-metadata.json` | tüm metadata ve haklar | `relPath` | **kritik** |
| `subclips.json` | subclip tanımları | id, `parentRelPath` | kritik |
| `local-index.json` | local asset süre/kaynak bilgisi | `relPath` | yeniden üretilebilir |
| `duration-cache.json` | süre önbelleği | `relPath|boyut|mtime` | yeniden üretilebilir |
| `thumbs/*.jpg` | thumbnail | yol+mtime özeti | yeniden üretilebilir |

Kritik dosyalar `safeJson.js` ile yazılır: geçici dosya → fsync → önceki sürüm `.bak`
→ yerine koy. Okumada bozukluk varsa bozuk dosya `.bozuk-<zaman>` olarak saklanır ve
`.bak`'tan kurtarılır.

**Kimlikler kalıcıdır:** ana depo `main-<md5(relPath)>`, local `local-<md5(relPath)>`.
Aynı dosya her taramada ve yeniden başlatmada aynı kimliği alır.

**Metadata dosya yoluna bağlıdır.** Ana depodaki klip ile local kopyası aynı `relPath`'i
paylaştığı için aynı metadata'yı görür. Sonucu: arşivde bir dosya yeniden adlandırılır
veya taşınırsa metadata'sı ondan kopar (bkz. Teknik borç).

## 4. Kimlik ve yetki

- Giriş: `POST /api/login` → oturum token'ı + HttpOnly, SameSite=Lax çerez. Çerez sayesinde
  `<img>`/`<video>` ve WebSocket bağlantısı ek iş gerektirmeden yetkilendirilir.
- Oturumlar **bellektedir**: sunucu yeniden başlayınca herkes yeniden giriş yapar.
- Yetkiler: `mam`, `mam_delete`, `settings`. Admin rolü hepsine sahiptir.
- WebSocket: oturumsuz bağlantı yükseltme aşamasında 401 ile reddedilir; her komut
  `wsHub.REQUIRED` tablosundaki yetkiyle kontrol edilir. Ayar ve kullanıcı ayrıntıları
  yalnızca `settings` yetkisi olanlara yayınlanır; API anahtarları her zaman maskelidir.
- API anahtarı: yalnızca `mam` düzeyi (okuma, metadata, aktarım). Silme ve ayar yapamaz.
- Kaba kuvvet: adres başına 5 hatalı girişte 60 sn kilit.

## 5. Arayüz ile iletişim

WebSocket mesajları:

| Yön | Tür | İçerik |
|---|---|---|
| sunucu → | `STATE` | tam durum: katalog (mainAssets, localAssets, mamMeta) + durum |
| sunucu → | `STATUS` | yalnız durum: config, worker/aktarım ilerlemesi, sağlık (~2 KB) |
| sunucu → | `NOTICE` | işlem sonucu/hata bildirimi (o istemciye) |
| sunucu → | `API_KEY_CREATED` | yeni anahtar, yalnızca oluşturan istemciye bir kez |
| ← istemci | komutlar | `RESCAN_MAIN`, `RESCAN_LOCAL`, `RESTART_MAM`, `SEND_TO_LOCAL`, `MAM_GENERATE_THUMBS`, `MAM_SET_META`, `MAM_CREATE_SUBCLIP`, `MAM_DELETE_SUBCLIP`, `DELETE_LOCAL_ASSET`, `SAVE_SETTINGS`, `CREATE_USER`, `UPDATE_USER`, `DELETE_USER`, `CREATE_API_KEY`, `DELETE_API_KEY` |

Yayın en fazla 4 kez/sn (250 ms birleştirme). Katalog yalnızca değiştiğinde gönderilir;
her istemcinin aldığı katalog sürümü ayrı tutulur, geride kalan istemci tam katalogu alır.
Tamponu 8 MB'ı aşan (yavaş) istemciye o turda gönderim yapılmaz.

## 6. HTTP uçları

Arayüz: `/api/login`, `/api/logout`, `/api/me`, `/api/logs`, `/api/thumb/:id`,
`/api/probe/:id`, `/api/media/:id`. İzleme: `/api/health` (kimliksiz, hassas bilgi yok).
Entegrasyon: `/api/v1/...` — ayrıntı `API.md`.

## 7. Bilinen sınırlar ve teknik borç

| Konu | Etki | Plan |
|---|---|---|
| **Önizleme ham dosyayı akıtır** | MXF, ProRes, XDCAM tarayıcıda oynamaz; subclip işaretleme bu dosyalarda yapılamaz | Proxy üretimi (Yol haritası Faz 1) |
| Metadata `relPath`'e bağlı | arşivde yeniden adlandırma/taşıma metadata'yı koparır | Material ID + sağlama toplamı (Faz 1–2) |
| JSON depolama | her metadata kaydı tüm dosyayı yeniden yazar; ~50 bin klibin üstünde yavaşlar; eşzamanlı çok örnek desteklenmez | PostgreSQL (v1.1) |
| Oturumlar bellekte | yeniden başlatmada herkes çıkış yapar | PostgreSQL ile (v1.1) |
| HTTP (TLS yok) | iç ağ dışına açılmamalı | ters vekil (şimdi) / yerleşik HTTPS (Faz 3) |
| Değişiklik geçmişi yok | kim neyi değiştirdi yalnızca logda | denetim izi (Faz 2) |

## 8. Test yaklaşımı

Her değişiklikten sonra:
1. `node --check` ile tüm sunucu dosyaları; arayüz `vite build` (gerçek derleyici).
2. Gerçek ffmpeg ile üretilmiş test klipleriyle sunucuyu başlatıp uçtan uca senaryolar:
   giriş, yetki reddi, aktarım (`.part` kalmamalı), thumbnail, API anahtarı.
3. Ölçek: 20.000 dosyalık sentetik arşivle tarama süresi, bellek, mesaj boyutları.
4. Arayüz: Playwright ile gerçek tarayıcıda giriş → medya → ayarlar → loglar.
5. Linux kurulumu: zip'ten temiz kurulum → servis kullanıcısıyla çalıştırma →
   güncelleme (veri korunmalı) → kaldırma. Windows scriptleri: parantez dengesi denetimi;
   gerçek Windows'ta henüz çalıştırılmadı.
