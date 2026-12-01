# Playout MAM — REST API (v1)

Başka sistemlerin (playout sunucusu, otomasyon, betikler) MAM'ı ağdan sorgulaması için.

## Kimlik doğrulama

**API anahtarı** (makineden makineye, önerilen): Arayüzde **Ayarlar > API Anahtarları**
bölümünden üretin. Her istekte başlık olarak gönderin:

```
X-API-Key: <anahtar>
```

API anahtarı şunları **yapabilir:** listeleme, arama, ayrıntı, thumbnail, önizleme,
local'e aktarım, metadata güncelleme.
**Yapamaz:** dosya silme, ayar/kullanıcı/anahtar yönetimi (bunlar yalnızca arayüzden,
yetkili kullanıcıyla yapılır).

Alternatif: kullanıcı oturumu (`POST /api/login` → dönen `token`'ı
`Authorization: Bearer <token>` olarak gönderin). Oturumlar süre sonunda ve sunucu
yeniden başladığında düşer; entegrasyonlar için API anahtarı kullanın.

Yanıtlar JSON'dur. Hata: `{ "ok": false, "message": "..." }` · 401 = kimlik yok/geçersiz ·
403 = yetki yok · 404 = bulunamadı.

---

## Uçlar

### `GET /api/health` — durum (kimlik gerekmez)
İzleme sistemleri (Zabbix, PRTG, Nagios) için. Hassas bilgi içermez.
```json
{ "ok": true, "name": "MAM-1", "version": "1.0.0", "uptimeSec": 3600, "worker": true,
  "mainReachable": true, "localWritable": true, "ffmpeg": true, "ffprobe": true }
```

### `GET /api/v1/health` — ayrıntılı durum
Klip sayıları, worker ve aktarım kuyruğu, depo yolları ve araç sürümleri.

### `GET /api/v1/assets` — liste ve arama
| Parametre | Açıklama |
|---|---|
| `source` | `main` · `local` · `all` (varsayılan) |
| `q` | isim, kategori, başlık, etiket, açıklama, tür, dizi içinde arar |
| `genre` | türe göre süz (ör. `haber`) |
| `category` | klasör/kategori adı (tam eşleşme) |
| `limit` | en fazla 1000 (varsayılan 200) |
| `offset` | sayfalama |

```bash
curl -H "X-API-Key: $KEY" "http://mam:4100/api/v1/assets?source=local&q=bülten&limit=50"
```
```json
{ "ok": true, "total": 2, "offset": 0, "limit": 50,
  "items": [ {
    "id": "local-3f2a...", "source": "local", "name": "Haber Bulteni 1.mp4",
    "category": "HABER", "relPath": "HABER/Haber Bulteni 1.mp4", "duration": 1800,
    "isSubclip": false, "sourceId": "...", "transferStatus": "done", "hasThumb": true,
    "meta": { "title": "", "genre": "haber", "tags": ["2026"], "series": "Ana Haber",
              "rights": { "owner": "Kanal A", "validFrom": "", "validUntil": "2027-01-01",
                          "maxPlays": 10, "playCount": 0 } }
  } ] }
```
`transferStatus`: `copying` (aktarılıyor) · `done` (hazır) · `error`.
Subclip'lerde ayrıca `parentId`, `inSec`, `outSec` gelir.

### `GET /api/v1/assets/{id}` — tek asset + metadata

### `GET /api/v1/assets/{id}/thumb` — thumbnail (JPEG)

### `GET /api/v1/assets/{id}/probe` — teknik bilgi (ffprobe: codec, çözünürlük, fps, ses)

### `GET /api/v1/assets/{id}/media` — dosya akışı (HTTP Range destekli önizleme)

### `POST /api/v1/assets/{id}/transfer` — ana depodan local depoya aktar
`id` bir **ana depo** asset kimliği olmalıdır. Zaten local'de varsa mevcut kayıt döner
(çift kopya oluşmaz). Kopyalama arka planda yapılır; `transferStatus` `done` olana kadar
`GET /api/v1/assets/{local id}` ile izleyin.
```bash
curl -X POST -H "X-API-Key: $KEY" "http://mam:4100/api/v1/assets/<ana-id>/transfer"
```
```json
{ "ok": true, "local": { "id": "local-3f2a...", "transferStatus": "copying", ... } }
```

### `PUT /api/v1/assets/{id}/meta` — metadata güncelle (kısmi)
Yalnızca gönderilen alanlar değişir. İzinli alanlar: `title`, `description`, `genre`,
`editorialFormat`, `atmosphere`, `tempo`, `tags` (dizi), `rating`, `series`, `episode`,
`rights` (kısmi nesne: `owner`, `validFrom`, `validUntil`, `maxPlays`, `playCount`).
Diğer anahtarlar yok sayılır. `tags` dizi, `rights` nesne değilse `400` döner; `rating`
0–5 tamsayıya, `maxPlays`/`playCount` negatif olmayan tamsayıya çevrilir, metin alanları metne.
```bash
curl -X PUT -H "X-API-Key: $KEY" -H "Content-Type: application/json" \
  -d '{"genre":"haber","tags":["2026","seçim"],"rights":{"maxPlays":5}}' \
  "http://mam:4100/api/v1/assets/<id>/meta"
```
Metadata dosya yoluna (`relPath`) bağlıdır: ana depodaki klip ile local kopyası aynı
metadata'yı paylaşır.

---

## Notlar
- Tüm API işlemleri loglanır; kullanıcı sütununda `api:<anahtar adı>` görünür.
- Kimlikler (`id`) kalıcıdır: aynı dosya yeniden başlatmalarda aynı kimliği alır.
- Örnek akış (playout entegrasyonu): klip adıyla ara (`q`) → ana depodaysa `transfer` →
  `transferStatus=done` olunca local dosyayı kullan.
