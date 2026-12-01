# Playout MAM — Mimari

Sürüm 1.0.2 itibarıyla sistemin nasıl çalıştığı, neden böyle tasarlandığı ve bilinen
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
| `logger.js` | yapısal JSON log, işlem kimliği (AsyncLocalStorage), saklama süresi, gün okuma |
| `httpRange.js` | HTTP Range ayrıştırma (önizleme akışı) |
| `types.d.ts` | yalnızca tip denetimi için tanımlar (çalışma anında yüklenmez) |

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
`/api/probe/:id`, `/api/media/:id`, `/api/diagnostics` (tanı paketi, `settings` yetkisi). İzleme: `/api/health` (kimliksiz, hassas bilgi yok).
Entegrasyon: `/api/v1/...` — ayrıntı `API.md`.

## 7. Loglama ve hata ayıklama

**Biçim.** `logs/mam-YYYY-MM-DD.log`, her satır bir JSON nesnesi:
```json
{"time":"2026-12-01T13:42:26.676Z","level":"warn","source":"worker","message":"Thumbnail üretilemedi: /mnt/arsiv/PROGRAM/x.mp4",
 "actor":"ayse","reqId":"7f3a9c","file":"/mnt/arsiv/PROGRAM/x.mp4","ffmpeg":"moov atom not found ..."}
```
Sabit alanlar: `time`, `level` (debug/info/warn/error), `source` (mam, worker, http, ws,
auth, api, content, system), `message`, `actor` (kullanıcı ya da `api:<anahtar>`), `reqId`.
Ek alanlar olaya göre: `assetId`, `file`, `ffmpeg`/`ffprobe` (aracın hata çıktısı), `durMs`,
`cmd`, `status`, `err` ({message, code, stack}).

**İşlem kimliği (reqId).** Her HTTP isteği ve WebSocket komutu 6 haneli bir kimlik alır
(`logger.runWith`). Node'un `AsyncLocalStorage`'ı sayesinde o işin içinden — `await`'lerden
sonra da — yazılan her log bu kimliği ve kullanıcıyı kendiliğinden taşır. Worker'a giden
işler kimliği mesajla (`ctx`) götürür, worker logları aynı kimlikle döner. Açılış, watch
folder ve periyodik taramalar da kendi kimliğini alır.

Kullanıcıya dönen hatalarda kimlik görünür ("hata kodu: 7f3a9c"); REST yanıtında `errorId`
alanı ve her yanıtta `X-Request-Id` başlığı vardır. Bir hata bildirildiğinde:
Loglar ekranında koda tıklayın ya da sunucuda `grep 7f3a9c /var/log/playout-mam/mam-*.log`.

**Kurallar (kodda).**
- Boş `catch` yasak (ESLint `no-empty`): hata ya loglanır ya da neden yok sayıldığı yorumla yazılır.
- Harici araç (ffmpeg/ffprobe) başarısız olursa stderr'in son ~1,5 KB'ı loga eklenir.
- Toplu işlerde başarısız dosyalar özetlenir (ilk 20 örnek warn, tamamı debug).
- HTTP erişim logu debug seviyesindedir; 5xx yanıtlar error.
- Yeni log yazarken: `const log = logger.child('modul'); log.warn('mesaj', { assetId, err })`.

**Saklama.** `logging.keepDays` (varsayılan 30) günden eski dosyalar açılışta ve 6 saatte
bir silinir. Seviye ve saklama süresi Ayarlar > Genel'den yeniden başlatmadan değişir.

**Tanı paketi.** Ayarlar > Genel > "Tanı paketi indir" (`/api/diagnostics`): sürüm, işletim
sistemi, bellek, parolaları/anahtarları maskelenmiş ayarlar, çalışma durumu ve son 3 günün
logu tek gzip JSON dosyasında.

**Değişiklik geçmişi** (kim neyi değiştirdi) teknik logdan ayrıdır; v1.1'de veritabanında tutulacak.

## 8. Bilinen sınırlar ve teknik borç

| Konu | Etki | Plan |
|---|---|---|
| **Önizleme ham dosyayı akıtır** | MXF, ProRes, XDCAM tarayıcıda oynamaz; subclip işaretleme bu dosyalarda yapılamaz | Proxy üretimi (Yol haritası Faz 1) |
| Metadata `relPath`'e bağlı | arşivde yeniden adlandırma/taşıma metadata'yı koparır | Material ID + sağlama toplamı (Faz 1–2) |
| JSON depolama | her metadata kaydı tüm dosyayı yeniden yazar; ~50 bin klibin üstünde yavaşlar; eşzamanlı çok örnek desteklenmez | PostgreSQL (v1.1) |
| Oturumlar bellekte | yeniden başlatmada herkes çıkış yapar | PostgreSQL ile (v1.1) |
| HTTP (TLS yok) | iç ağ dışına açılmamalı | ters vekil (şimdi) / yerleşik HTTPS (Faz 3) |
| Değişiklik geçmişi yok | kim neyi değiştirdi yalnızca logda | denetim izi (Faz 2) |

## 9. Test yaklaşımı

Hepsi GitHub Actions'ta her push'ta çalışır (Node 22 ve 24):

| Katman | Komut | Ne yakalar |
|---|---|---|
| Kod denetimi | `npm run lint` (ESLint) | boş catch, kullanılmayan değişken, `==`, `var` ... |
| Tip denetimi | `npm run typecheck` | JSDoc tipleri `tsc --checkJs` ile; `strictNullChecks` açık. Kod düz JavaScript kalır, derleme adımı yok. |
| Birim testleri | `npm run test:unit` (`node:test`) | Range ayrıştırma, kimlik türetme, metadata doğrulama, yetki kuralları, atomik JSON, loglayıcı |
| Uçtan uca | `node tests/e2e.js` | gerçek ffmpeg klipleriyle sunucu: giriş, aktarım, thumbnail, subclip, metadata, yeniden başlatma, ana depoya yazılmadığı |
| Betikler | `shellcheck` | Linux kurulum betikleri |

Arayüz değişikliklerinde ayrıca tarayıcıda giriş → Medya → detay → Ayarlar → Loglar akışı denenir.
Ölçek: 20.000 dosyalık sentetik arşivle tarama süresi, bellek, mesaj boyutları.
