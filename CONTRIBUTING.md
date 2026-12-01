# Geliştirme Rehberi

Proje dili **Türkçe**: arayüz metinleri, belgeler, commit mesajları ve yorumlar.
Kod içi tanımlayıcılar (fonksiyon/değişken adları) İngilizce kalabilir.

## Ortam

| Araç | Sürüm |
|---|---|
| Node.js | 24 LTS (en az 20) |
| ffmpeg / ffprobe | 6.x+ (PATH'te) |
| shellcheck | bash betiklerini denetlemek için |

```bash
git clone https://github.com/fbakkal/Aviteng-MAM.git
cd Aviteng-MAM
npm ci                     # geliştirme araçları: ESLint, TypeScript (tip denetimi)
npm ci --prefix server
npm ci --prefix web
```

Çalıştırma:
```bash
npm start --prefix server     # http://localhost:4100  (ilk açılışta ./config.json oluşturur)
npm run dev --prefix web      # http://localhost:5173, /api ve /ws 4100'e yönlenir
```
Kendi ana deponuzu göstermek için `config.ornek.json`'ı `config.json` olarak kopyalayıp
`storage.mainPath` değerini değiştirin. **`config.json` asla commit edilmez** (parola
özetleri ve API anahtarları içerir; `.gitignore`'da).

## Her değişiklikten önce

```bash
npm run check                    # ESLint + tip denetimi + birim testleri (~5 sn)
node tests/e2e.js                # uçtan uca, gerçek ffmpeg klipleriyle (~30 sn)
npm run build --prefix web       # arayüz derlenebiliyor mu
shellcheck linux/*.sh scripts/*.sh
```
Aynı adımlar GitHub Actions'ta her push ve pull request'te otomatik çalışır (`.github/workflows/ci.yml`).
Arayüz değiştiyse tarayıcıda giriş → Medya → detay → Ayarlar → Loglar akışını elle de deneyin.

## Kod yazarken

- **Tipler JSDoc ile yazılır** (`/** @param {string} relPath */`); `npm run typecheck` denetler.
  Paylaşılan tipler: `state.js` (Asset, MamConfig), worker mesajları `mamWorker.js` (WorkerRequest).
- **Yeni davranışa birim testi** (`tests/unit/*.test.js`, `node:test`); uçtan uca akışı
  etkiliyorsa `tests/e2e.js`'e kontrol.
- **Loglama:** `const log = logger.child('modul')` → `log.warn('ne oldu', { assetId, file, err })`.
  Mesaj Türkçe ve kendi başına anlaşılır olsun; bağlamı (dosya, klip, süre) alanlara koyun.
  İşlem kimliği ve kullanıcı kendiliğinden eklenir. Boş `catch` yazmayın.
- **Hata kullanıcıya dönüyorsa** kodu da dönsün: REST'te `serverError(res, err, 'ne başarısız')`,
  WebSocket'te komut işleyicisi hatayı yakalar ve kodu bildirir.

## Tasarım kuralları (bozmayın)

Ayrıntı ve gerekçeler `docs/MIMARI.md`'de.

- **Ana depoya asla yazılmaz.** Erişilemezse boş katalog + uyarı, çökme yok.
- **Ana süreç ffmpeg/ffprobe çalıştırmaz.** Ağır iş `mamWorker.js`'de; ana süreç IPC ile ister.
- **Kimlikler dosya yolundan türetilir** (`main-`/`local-` + md5) ve `relPath` her platformda `/` ile tutulur.
- **Veri dosyaları atomik yazılır** (`safeJson.writeJsonAtomic`), bozuk dosya sessizce boş sayılmaz.
- **Arayüze tam katalog yalnızca değişince** gider; diğer güncellemeler küçük `STATUS` mesajı.
- Dışarıdan gelen her veri (REST ve WebSocket) aynı doğrulamadan geçer (ör. `mam.cleanMetaPatch`).

## Windows dosyaları

- `.bat`: yalnız ASCII (Türkçe karakter yok — cmd.exe kod sayfası), CRLF.
- `.ps1`: UTF-8 BOM, CRLF.
- `.gitattributes` satır sonlarını, `scripts/paketle.sh` BOM'u ve ASCII denetimini halleder; CI da denetler.

## Dal ve commit

- `main` her zaman çalışır durumda; iş `ozellik/<kisa-ad>` veya `duzeltme/<kisa-ad>` dalında yapılır, pull request ile birleşir.
- Commit mesajı: kısa Türkçe özet, gerekirse boş satırdan sonra neden. Örnek:
  `Önizleme: sonek Range isteği düzeltildi`

## Sürüm çıkarma

1. `server/package.json` ve `web/package.json` sürümünü yükseltin (anlamsal sürümleme).
2. `CHANGELOG.md`'ye `## <sürüm> — <tarih>` başlığıyla notları yazın.
3. `main`'e birleştirip etiketleyin:
   ```bash
   git tag v1.1.0 && git push origin v1.1.0
   ```
4. **Release** iş akışı testleri çalıştırır, `scripts/paketle.sh` ile zip'i üretir ve
   GitHub Releases'e CHANGELOG notlarıyla ekler. Kullanıcılar oradan indirir.

Yerelde paket üretmek için: `bash scripts/paketle.sh` → `dist/playout-mam-<sürüm>.zip`.
