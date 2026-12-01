# Sürüm Geçmişi

Sürümleme: [anlamsal sürümleme](https://semver.org/lang/tr/) — `ANA.ALT.YAMA`.

## Yayınlanmamış

### Eklenenler
- GitHub deposu: MIT lisansı, CI (her push'ta sözdizimi, derleme, shellcheck, Windows
  betik denetimi ve uçtan uca test; Node 22 ve 24), etiketle otomatik Release paketi.
- `tests/e2e.js`: test kliplerini ffmpeg ile kendisi üretir; `npm test --prefix server`.
- `CONTRIBUTING.md`, hata/özellik şablonları, `.gitattributes`, `.editorconfig`.
- `linux/db-kur.sh`: ayrı veritabanı VM'i kurulumu — PostgreSQL 18 (resmî apt deposu),
  `mam` veritabanı/kullanıcısı, yalnızca MAM VM'inden ve yalnızca SSL ile erişim
  (`hostssl` + scram-sha-256), belleğe göre ayar, ufw kuralı, gece yedeği (systemd timer,
  14 gün). Tekrar çalıştırılabilir.

### Değişenler
- `SISTEM-GEREKSINIMLERI-VM.md`: Ubuntu Server 26.04 LTS önerisi, test (tek VM) ve üretim
  (MAM VM + PostgreSQL 18 VM) boyutları, 5432 portu, sanallaştırma disk/denetleyici notları.
- Yol haritası: PostgreSQL Faz 3'ten Faz 1'in başına (v1.1) alındı.

## 1.0.1 — 2026-12-01

Teknik borç temizliği. Yeni özellik yok; veri biçimi geriye uyumlu.

### Düzeltilenler
- **Windows:** ana depo `relPath`'i `\`, local depo `/` ile tutuluyordu → aynı klibin
  metadata'sı ana ve local kopya arasında bölünüyor, yeniden başlatmada subclip'ler
  kayboluyordu. Artık her platformda `/`; eski metadata ve subclip kayıtları açılışta
  otomatik taşınır.
- Kısa kliplerde (thumbnail saniyesinden kısa, ör. 2 sn jenerik) arayüzün istediği
  thumbnail hiç üretilemiyordu (yedekli üretim yalnızca toplu işte vardı).
- `Range: bytes=-N` (son N bayt) isteğine dosyanın başı gönderiliyordu.
- Önizleme akışında okuma hatası (ör. ağ paylaşımı koptu) yakalanmıyordu.
- WebSocket'ten metadata kaydında alan beyaz listesi yoktu ve katalogda olmayan bir yola
  metadata açılabiliyordu. Doğrulama artık REST ile ortak (`mam.cleanMetaPatch`).
- Tek admin kullanıcının rolü operatöre düşürülebiliyordu (kimse ayarlara erişemez hale
  geliyordu). Kullanıcı güncellemede rol, yetki listesi, ad çakışması ve en az 6 karakter
  parola artık sunucuda da denetlenir.
- "MAM Yeniden Başlat" sırasında worker referansı kapanmakta olan sürece işaret ediyordu;
  yeni worker ayarlarını almadan iş alabiliyordu ve eski sürecin geç gelen `exit` olayı
  yeni worker'ın kaydını silebiliyordu. Artık işler worker'ın "hazır" sinyalini bekler
  (en çok 3 sn), yarıda kalan talep üzerine iş bir kez yeniden denenir.
- Aynı thumbnail'i iki iş aynı anda üretirse yarım JPEG sunulabiliyordu → geçici dosyaya
  yazılıp yeniden adlandırılır; eşzamanlı istekler tek işte birleştirilir.

### Değişenler
- Arayüzün istediği thumbnail (`/api/thumb`) ve teknik analiz (`/api/probe`) artık ana
  süreçte değil worker'da çalışır ("ana süreç ffmpeg beklemez" kararına uyum).
  Talep üzerine işler en fazla 2 eşzamanlı ffmpeg/ffprobe çalıştırır.
- Local depo yüklemesi doğrusal arama yerine eşleme tablosu kullanır: 20.000 local klipte
  açılış 1,7 sn → 0,17 sn; 20.000 ana + 20.000 eşleşmemiş local klipte 60 sn+ → 0,4 sn.
  (Aynı yükleme her watch folder değişikliğinde de çalışır.)
- Okunamayan local depo klasörü açılışı çökertmez, log'a yazılır.
- Görsel dosyalar süre çözümlemesine her taramada yeniden gönderilmez.
- Subclip detayında "Subclip" sekmesi açıklama gösterir (önceden oynatılamayan bir
  düzenleyici açılıyordu).
- Oynatılamayan önizleme mesajı güncellendi (eski "demo dosyaları" metni kaldırıldı);
  log ve yorumlardaki playout döneminden kalan "yayın etkilenmedi", "video server",
  "playlist", "SDI" ifadeleri temizlendi.

### Kaldırılanlar
- Ölü kod: `resolveByName`, `findMainAssetByName`, `generateAllThumbs`,
  `probeMissingLocalDurations`, ana süreç thumbnail kuyruğu ve `ensureThumb`, `mam.probe`,
  worker `scan` işi, `mamService.start`, `auth.can`, `auth.publicUsers`, `state.nowMs`,
  arayüzde kullanılmayan tarih yardımcıları ve ikon importu.
- Playout döneminden kalan ~370 CSS kuralı (playlist, DSK, DVE, şema, yayın akışı):
  derlenmiş CSS 49 KB → 20 KB. 20 ekranın görüntü karşılaştırmasında görsel fark yok.

## 1.0.0 — 2026-12-01

Playout otomasyonundan ayrılmış ilk bağımsız sürüm.

### Eklenenler
- Tek başına çalışan MAM sunucusu (port 4100) ve arayüzü: Medya, Loglar, Ayarlar, Kılavuz.
- Ağ güvenliği: tüm uçlar ve canlı bağlantı oturum ister; HttpOnly oturum çerezi.
- Yetkiler: `mam`, `mam_delete`, `settings`; admin hepsine sahip.
- Parolalar scrypt ile saklanır (eski sha256 kayıtları girişte yükseltilir); sabit-zamanlı karşılaştırma.
- Kaba kuvvet koruması: adres başına 5 hatalı girişte 1 dakika kilit.
- REST API v1 ve API anahtarları (yalnızca oluşturulurken bir kez gösterilir, yayında maskeli).
- Sağlık kontrolleri: ffmpeg/ffprobe, ana depo erişimi, local/cache yazma izni; arayüzde uyarı, `/api/health` izleme ucu.
- Periyodik ana depo taraması (olay göndermeyen ağ paylaşımları için).
- Ayarlar ekranı: depolar (canlı durum), MAM, ffmpeg, genel, kullanıcılar, API anahtarları.
- Log ekranı: seviye/kaynak/metin süzme, canlı yenileme, kullanıcı sütunu.
- VM kurulumu: Windows (taşınabilir runtime, zamanlanmış görev servisi, güvenlik duvarı) ve
  Linux (systemd, ayrı servis kullanıcısı, sertleştirme, ufw/firewalld).
- Belgeler: KURULUM, SISTEM-GEREKSINIMLERI-VM (ölçümlü), API.

### Değişenler (playout içindeki MAM'a göre)
- Local'e aktarım `.part` ile yapılır, bitince yeniden adlandırılır; aynı anda en fazla 2 kopya.
- "Thumbnail Üret" ana süreç yerine ayrı worker sürecinde çalışır.
- Arayüze katalog yalnızca değiştiğinde gönderilir, diğer güncellemeler küçük durum mesajıdır
  (20.000 klipte 12 sn'de 95 MB → 2,6 MB). İstemci başına katalog sürümü takip edilir.
- Medya ızgarası 300'erli parçalarla çizilir.
- `config.json` atomik ve 0600 izinle yazılır.
- Log dosyaları `mam-YYYY-MM-DD.log`.

### Düzeltilenler
- Ana depo kimlikleri her taramada rastgele üretiliyordu → dosya yolundan türetilen kalıcı kimlik.
- Ana depo yolu yoksa klasöre sahte demo dosyalar yazılıyordu / erişilemeyen UNC yolunda açılışta
  çöküyordu → ana depoya hiç yazılmaz, erişilemezse boş katalog + uyarı.
- Ana süreç zorla kapatılınca worker yetim kalıyordu (Windows) → IPC kopunca worker kendini kapatır.
- Metadata, subclip ve indeks dosyaları doğrudan üzerine yazılıyordu; yazım sırasında elektrik
  kesilirse dosya yarım kalıyor, açılışta sessizce boş kabul edilip ilk kayıtta tüm metadata
  siliniyordu → atomik yazma (fsync + yeniden adlandırma), her kayıtta `.bak` yedeği; bozuk dosya
  `.bozuk-<zaman>` olarak saklanır ve yedekten kurtarılır, olay loglanır.
