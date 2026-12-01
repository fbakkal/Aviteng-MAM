# Playout MAM — VM Sistem Gereksinimleri

Playout MAM video **oynatmaz**, SDI kartı veya GPU gerektirmez. Yükü üç iş oluşturur:
arşiv taraması, her dosya için bir kez yapılan süre ölçümü (ffprobe) ve thumbnail
üretimi (ffmpeg). Son ikisi ayrı bir arka plan sürecinde, aynı anda en fazla 2 dosya
işlenerek yürür; arayüz bu sırada donmaz.

Bu sayfadaki rakamlar tahmin değil, paket üzerinde yapılan ölçümlerdir (bkz. en alttaki
"Ölçümler" bölümü).

---

## Önerilen mimari

Hedef: profesyonel, veritabanlı ve büyüyebilen bir kurulum. **Önerilen: baştan iki VM**
(MAM + ayrı veritabanı); test ortamı üretimin birebir provası olur. Kaynak kısıtlıysa test
tek VM'de de yapılabilir. Uygulama veritabanı adresini ayardan
okuyacağı için testten üretime geçerken kod veya veri biçimi değişmez — yalnızca adres.

```
TEST (tek VM)                        ÜRETİM (iki VM)                      BÜYÜME (Faz 3)
┌─────────────────────────┐          ┌──────────────┐   ┌─────────────┐   + ayrı transcode/QC
│ Ubuntu Server 26.04 LTS │          │ MAM VM       │──▶│ DB VM       │     worker VM'leri
│  • Playout MAM (4100)   │          │ Playout MAM  │   │ PostgreSQL  │   + ikinci MAM VM
│  • PostgreSQL 18 (yerel)│          │ ffmpeg       │   │ 18 (5432)   │     (aktif/pasif)
│  • ffmpeg               │          └──────┬───────┘   └─────────────┘
└───────────┬─────────────┘                 │
            ▼                               ▼
     NAS/SAN ana depo (salt-okunur, SMB/NFS)
```

> **Durum:** v1.0.1 verileri hâlâ JSON dosyalarında tutar. PostgreSQL desteği yol
> haritasında öne alındı (bkz. `docs/YOL-HARITASI.md`, Faz 1). VM'leri şimdi bu belgeye göre
> kurarsanız veritabanı sürümü geldiğinde yalnızca ayar yaparsınız.

---

## İşletim sistemi

| | Sürüm | Not |
|---|---|---|
| **Önerilen** | **Ubuntu Server 26.04 LTS** (minimal kurulum, masaüstü yok) | Nisan 2026'da çıktı, Nisan 2031'e kadar güvenlik güncellemesi alır. MAM ve veritabanı VM'i için aynı sürüm. |
| Desteklenen | Ubuntu Server 24.04 LTS | Mevcut 24.04 sunucularınız varsa; 2029'a kadar destekli. |
| Desteklenen | Debian 12 / 13, Rocky / AlmaLinux 9 | `linux/kur.sh` apt ve dnf'yi tanır; RHEL ailesinde ffmpeg için RPM Fusion gerekir. |
| Yalnız MAM uygulaması | Windows Server 2022 / 2025 | Çalışır (`windows\kur.bat`), ama veritabanlı profesyonel kurulumda Linux önerilir: daha az bellek, ağ paylaşımı servis olarak daha kolay bağlanır, PostgreSQL ve yedekleme araçları Linux'ta birinci sınıftır. |

**Neden Ubuntu Server?** Kurulum betiği (`linux/kur.sh`) ve CI testleri Ubuntu üzerinde
çalışır; ffmpeg ve PostgreSQL resmî depolardan gelir; 5 yıllık LTS desteği yayın
tesislerinin yenileme döngüsüne uyar.

## Yazılım sürümleri

| Bileşen | Sürüm | Kaynak |
|---|---|---|
| Node.js | **24 LTS** (en az 20) | NodeSource deposu ya da `runtime/node` (internetsiz kurulum) |
| ffmpeg / ffprobe | 6.x veya üstü | `apt install ffmpeg` |
| PostgreSQL | **18** (güncel ana sürüm, 5 yıl destek) | PostgreSQL'in resmî apt deposu (apt.postgresql.org) — küçük güvenlik sürümleri dağıtımı beklemeden gelir |

PostgreSQL küçük sürümleri (18.x) yaklaşık üç ayda bir çıkar ve yalnızca hata/güvenlik
düzeltmesi içerir; `apt upgrade` ile, veri dökümü gerekmeden uygulanır.

---

## VM boyutları

### Test — iki VM (önerilen)

Üretim tablosundaki iki VM'in küçük hali: **MAM VM** 4 vCPU / 8 GB / 40 GB + local depo
diski (200 GB ile başlanabilir); **DB VM** 2 vCPU / 4–8 GB / 40 GB + 20–50 GB veritabanı
diski. Kurulum: `KURULUM.md > Veritabanı VM'i` (`linux/db-kur.sh`).

### Test — tek VM (alternatif: MAM + PostgreSQL aynı makinede)

| Kaynak | Değer |
|---|---|
| vCPU | 4 |
| RAM | 8 GB |
| Disk 1 — sistem | 40 GB (OS + uygulama + log) |
| Disk 2 — veritabanı | 20 GB SSD (`/var/lib/postgresql`) |
| Disk 3 — local depo + cache | test içeriği kadar; 200 GB ile başlamak yeterli |
| Ağ | 1 GbE, NAS'a erişim |

Veritabanını ayrı diske koymak, ileride DB VM'ine taşırken ve yedeklerken işi kolaylaştırır.

### Üretim — iki VM

| | MAM VM | Veritabanı VM |
|---|---|---|
| İşletim sistemi | Ubuntu Server 26.04 LTS | Ubuntu Server 26.04 LTS |
| vCPU | 4 (≤ 30.000 klip) · 6–8 (proxy üretimi açılınca) | 2 (≤ 50.000 klip) · 4 (büyük arşiv, çok kullanıcı) |
| RAM | 8 GB | 8 GB (PostgreSQL `shared_buffers` ≈ 2 GB) |
| Sistem diski | 40 GB | 40 GB |
| Veri diski | local depo + cache (içerik kadar, aşağıya bakın) | 50 GB SSD/NVMe, thick provisioned |
| Yedek | — | ayrı disk veya NAS hedefi: veritabanı boyutunun ≥ 3 katı |
| Ağ | 1 GbE (aktarım yoğunsa 10 GbE) | 1 GbE, yalnızca MAM VM'den 5432'ye erişim |

**Veritabanı boyutu tahmini:** klip başına metadata + indeksler yaklaşık 5–10 KB; 50.000
klip ≈ 0,5 GB. Değişiklik geçmişi (denetim izi) ve iş kuyruğu geçmişi zamanla büyür;
50 GB disk yıllarca yeter. Asıl yer tutan medya ve thumbnail'ler veritabanında **değil**,
diskte durur.

### Proxy üretimi geldiğinde (Faz 1, sonraki adım)

Proxy (640×360 H.264) üretimi CPU yoğundur; kaba tahmin (henüz ölçülmedi): 1 saatlik HD
içerik 4 vCPU'da 5–15 dakika, kaynak biçime göre. Arşivin ilk proxy taraması için MAM VM'e geçici olarak 8 vCPU vermek ya da
Faz 3'teki ayrı worker VM'ini beklemek gerekir. Proxy dosyaları kaynak boyutunun
yaklaşık %3–5'i kadar disk ister (1 saat ≈ 450 MB).

---

## Diskler

VM'ye en az iki sanal disk verin:

1. **Sistem diski** — işletim sistemi ve uygulama.
2. **Veri diski** — local depo + cache. Hızlı bir datastore'da (SSD/NVMe) ve mümkünse
   **thick provisioned** olsun. Local depo yayına hazırlanan kopyaları tutar.

Local depo boyutu yayına alınacak içerik kadardır. Kabaca:

| Format | 1 saat içerik |
|---|---|
| XDCAM HD 50 Mbit/s (MXF) | ~ 23 GB |
| H.264 1080i 15 Mbit/s | ~ 7 GB |
| ProRes 422 HQ 1080 | ~ 100 GB |

Thumbnail başına ~10–25 KB tutulur (320 px JPEG). 20.000 klip ≈ 200–500 MB.

## Ana depo (arşiv)

Ana depo genelde bir NAS/SAN paylaşımıdır. MAM ana depoya **yalnızca okuma** yapar;
dosya yazmaz veya silmez, bu yüzden salt-okunur erişim yeterlidir.

- **Linux:** paylaşımı `/etc/fstab` ile bağlayın (SMB: `cifs`, NFS: `nfs`). Ayrıntı: KURULUM.md.
- **Windows:** UNC yol kullanın (`\\nas\arsiv`). Servisler eşlenmiş sürücü harflerini
  (Z:) **göremez**. Servis, paylaşıma erişebilen bir hesapla çalışmalıdır
  (`servis-kur.bat` sorar).
- Bazı ağ paylaşımları klasör değişikliği olayı göndermez. O durumda Ayarlar > MAM >
  **Periyodik tarama** değerini 10–30 dakika yapın.

## Ağ ve portlar

| Yön | Port | Amaç |
|---|---|---|
| Gelen | **TCP 4100** | Arayüz, WebSocket ve REST API (config.json'dan değişir) |
| Giden | TCP 445 | SMB ana depo (Windows paylaşımı / NAS) |
| Giden | TCP/UDP 2049 | NFS ana depo |
| MAM → DB | **TCP 5432** | PostgreSQL — DB VM'de yalnızca MAM VM'in adresine açın |

Kurulum scriptleri Windows Güvenlik Duvarı'nda / ufw / firewalld'de 4100'ü açar.

Ana depodan local depoya aktarım hızı NAS ve ağ ile sınırlıdır. 1 GbE'de ~110 MB/s:
1 saatlik XDCAM HD (~23 GB) ≈ 3,5 dakika. Aynı anda en fazla 2 kopya yapılır.

## Sanallaştırma notları

- VMware ESXi 8, Hyper-V 2022/2025, Proxmox VE 8/9 ve KVM ile çalışır.
- Disk denetleyicisi: VMware'de **PVSCSI**, Proxmox/KVM'de **VirtIO SCSI**; ağ kartı VMXNET3 / VirtIO.
- Veritabanı diskinde yazma önbelleğini "writeback (unsafe)" yapmayın — elektrik kesintisinde
  veritabanı bozulabilir.
- Anlık görüntü (snapshot) yedek değildir; veritabanı için `pg_dump` / `pg_basebackup` ile
  ayrı yedek alın (KURULUM.md'ye eklenecek).
- Misafir araçlarını kurun (VMware Tools / Hyper-V Integration Services / qemu-guest-agent).
- Saat senkronizasyonu açık olsun (loglar ve hak tarihleri saate bağlıdır).
- GPU, ses kartı veya USB geçişi gerekmez.
- Bellek balonlama (ballooning) ve CPU aşırı tahsisi (overcommit) yoğun host'larda ilk
  taramayı yavaşlatır; büyük arşivde bu VM için rezervasyon önerilir.

---

## İlk tarama ne kadar sürer?

Dosya listesi anında çıkar (20.000 dosya ≈ 0,2 sn); klipler hemen görünür. Süre ve
thumbnail arka planda, **her dosya için yalnızca bir kez** üretilir ve önbelleğe yazılır.
Sonraki açılışlarda tekrar yapılmaz.

| Arşiv | Yerel / hızlı disk | Ağ paylaşımı, HD MXF/ProRes |
|---|---|---|
| 1.000 klip | ~ 1–2 dk | ~ 3–15 dk |
| 20.000 klip | ~ 25 dk | ~ 1–4 saat |

İlk taramayı mesai dışında başlatmak iyi bir alışkanlıktır; bu sırada sistem kullanılabilir.

---

## Ölçümler (bu paket üzerinde)

Ortam: 2 vCPU, 8 GB RAM, Linux, Node 22, ffmpeg 6.1.

| Ölçüm | Sonuç |
|---|---|
| 20.000 dosyalık arşivi listeleme | 181 ms |
| 20.000 klipte sunucu belleği (işleme sırasında) | ~ 154 MB |
| 20.000 klipte arayüzün ilk açılışı (girişten ilk kutucuğa) | 308 ms |
| ffprobe, dosya başına (640×360 H.264, yerel disk) | ~ 65 ms |
| Thumbnail, dosya başına (aynı dosya) | ~ 88 ms |
| İşleme sırasında arayüze giden veri, 12 sn | 2,6 MB (durum mesajı başına ~2 KB) |

Ağ paylaşımındaki HD/yüksek bitrate dosyalarda ffprobe ve thumbnail süreleri dosya başına
200–800 ms'ye çıkabilir; bu, ağ gecikmesine ve dosyanın başlığının nerede olduğuna bağlıdır.
