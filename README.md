# Aviteng MAM — Playout MAM

[![CI](https://github.com/fbakkal/Aviteng-MAM/actions/workflows/ci.yml/badge.svg)](https://github.com/fbakkal/Aviteng-MAM/actions/workflows/ci.yml)
[![Lisans: MIT](https://img.shields.io/badge/lisans-MIT-blue.svg)](LICENSE)

Yayın kuruluşları için medya arşivini kataloglayan ve yayına hazırlayan, **tek başına
çalışan** medya varlık yönetimi (MAM) servisi. Bir VM'ye kurulur, ağdaki herkes
tarayıcıdan kullanır; playout ve diğer sistemler REST API ile bağlanır.
## Neler yapar
- **Ana depo kataloğu** — arşivi tarar; alt klasörler kategori olur. Ana depoya hiç yazmaz.
- **Local depoya güvenli aktarım** — `.part` ile kopyalar, bitince adlandırır; yarım kopya
  asla "hazır" görünmez. Aynı anda en fazla 2 kopya.
- **Thumbnail ve süre** — ayrı bir arka plan sürecinde (worker) üretilir; arayüz donmaz.
  Kısa kliplerde otomatik olarak daha erken kare seçilir. Worker çökerse kendini yeniden başlatır.
- **Watch folder** + isteğe bağlı periyodik tarama (ağ paylaşımları için).
- **Zengin metadata** (EBU Core esinli): başlık, tür, editöryel format, atmosfer, tempo,
  dizi/bölüm, etiket, puan, yayın hakları (sahip, tarih, oynatma limiti).
- **Subclip** — fiziksel kopya olmadan giriş/çıkış noktalı sanal klipler.
- **Kullanıcılar ve yetkiler** — MAM / Silme / Ayarlar; her işlem kullanıcı adıyla loglanır.
- **REST API** — playout ve diğer sistemler için (API anahtarıyla). Bkz. `API.md`.
- **Sağlık kontrolü** — ffmpeg yok, ana depo erişilemiyor, local'e yazılamıyor gibi
  durumlar arayüzde uyarı olarak görünür; `/api/health` izleme sistemlerine açıktır.

## Kurulum (VM)

Önce **[SISTEM-GEREKSINIMLERI-VM.md](SISTEM-GEREKSINIMLERI-VM.md)**: önerilen işletim
sistemi (Ubuntu Server 26.04 LTS), test ve üretim VM boyutları, veritabanı yerleşimi.

1. [Releases](https://github.com/fbakkal/Aviteng-MAM/releases) sayfasından son
   `playout-mam-<sürüm>.zip` paketini indirin. Paket bağımlılıklar ve derlenmiş arayüz
   dahil gelir; **VM'de internet ve derleme gerekmez.**
2. VM'ye kopyalayıp açın ve kurun:

   **Linux (önerilen):**
   ```bash
   unzip playout-mam-*.zip && cd playout-mam
   sudo MAIN_PATH=/mnt/arsiv bash linux/kur.sh
   ```
   **Windows Server:**
   ```
   windows\runtime-indir.bat     (Node.js + ffmpeg; internetsizse başka PC'de çalıştırıp 'runtime'ı kopyalayın)
   windows\kur.bat
   windows\servis-kur.bat        (sağ tık > Yönetici olarak çalıştır)
   ```
3. Tarayıcıda `http://<VM-IP>:4100` → `admin` / `admin` → parolayı hemen değiştirin.

Ağ paylaşımı bağlama, güncelleme, yedekleme ve sorun giderme: **[KURULUM.md](KURULUM.md)**.

## Belgeler

| Dosya | İçerik |
|---|---|
| [SISTEM-GEREKSINIMLERI-VM.md](SISTEM-GEREKSINIMLERI-VM.md) | İşletim sistemi, VM boyutları, veritabanı, ağ ve ölçülmüş performans |
| [KURULUM.md](KURULUM.md) | Windows ve Linux kurulumu, ağ paylaşımı, güncelleme, sorun giderme |
| [API.md](API.md) | REST API uçları ve örnekler |
| [docs/MIMARI.md](docs/MIMARI.md) | Sistemin nasıl çalıştığı, tasarım kararları, bilinen sınırlar |
| [docs/YOL-HARITASI.md](docs/YOL-HARITASI.md) | Planlanan sürümler (sıradaki: PostgreSQL) |
| [CHANGELOG.md](CHANGELOG.md) | Sürüm geçmişi |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Geliştirme ortamı, test, sürüm çıkarma |

## Depo yapısı

```
server/src/     sunucu (Node.js + Express + WebSocket); mamWorker.js ayrı süreçte ffmpeg işleri
web/src/        arayüz (React + Vite)
tests/          uçtan uca test (gerçek ffmpeg klipleriyle)
linux/          kur.sh, kaldir.sh (systemd)
windows/        kurulum ve servis betikleri
scripts/        paketle.sh — dağıtım zip'i
docs/           mimari ve yol haritası
.github/        CI (her push'ta test) ve Release (etiketle paket)
```

## Geliştirme (kısa)

```bash
npm ci --prefix server && npm ci --prefix web
npm start --prefix server            # http://localhost:4100
npm run dev --prefix web             # http://localhost:5173 (API'yi 4100'e yönlendirir)
node tests/e2e.js                    # uçtan uca test (ffmpeg gerekir)
```
Ayrıntı: [CONTRIBUTING.md](CONTRIBUTING.md).

## Lisans

[MIT](LICENSE) © 2026 Aviteng
