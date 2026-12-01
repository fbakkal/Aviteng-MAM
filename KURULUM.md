# Playout MAM — VM Kurulum Kılavuzu

Önce **SISTEM-GEREKSINIMLERI-VM.md** dosyasına göre VM'yi hazırlayın. Paket hazır derlenmiş
gelir: VM'de `npm install` veya derleme gerekmez, **internet gerekmez**.

İçindekiler: [Windows](#windows) · [Linux](#linux) · [Ağ paylaşımı](#ağ-paylaşımı-ana-depo) ·
[İlk giriş](#ilk-giriş) · [Yedekleme](#yedekleme) · [Güncelleme](#güncelleme) ·
[Güvenlik](#güvenlik) · [Sorun giderme](#sorun-giderme)

---

## Windows

### 1. Paketi kopyalayın
Zip'i VM'de bir klasöre açın, örn. `C:\playout-mam`. (Boşluksuz bir yol önerilir.)

### 2. Node.js ve ffmpeg
`windows\runtime-indir.bat` çalıştırın. Node.js 24 LTS ve ffmpeg'i paketin içindeki
`runtime` klasörüne **taşınabilir** olarak indirir; sisteme hiçbir şey kurmaz.

> **VM'de internet yoksa:** aynı paketi internetli bir bilgisayara açın,
> `runtime-indir.bat`'ı orada çalıştırın, oluşan `runtime` klasörünü VM'deki
> `C:\playout-mam\runtime` olarak kopyalayın.
>
> Node.js zaten kuruluysa ve ffmpeg PATH'teyse bu adımı atlayabilirsiniz.

### 3. Kurulum
`windows\kur.bat` çalıştırın. Node/ffmpeg'i bulur, `config.json`'u oluşturur ve klasörleri
hazırlar.

### 4. Depo yollarını ayarlayın
İki yol vardır; ikisi de aynı sonucu verir:

- **Arayüzden (önerilen):** `windows\baslat.bat` ile açın, `http://localhost:4100` →
  admin/admin ile girin → **Ayarlar > Depolar**. Her yolun altında "erişilebilir /
  yazılabilir" durumu canlı görünür.
- **Dosyadan:** `config.json`'u Not Defteri ile açın. JSON içinde ters bölüler ikilenir:
  ```json
  "mainPath": "\\\\nas\\arsiv",
  "localPath": "D:\\mam\\local",
  "cachePath": "D:\\mam\\cache"
  ```

### 5. Kalıcı servis
`windows\servis-kur.bat` dosyasına **sağ tık → Yönetici olarak çalıştır**.

- Windows açılışında otomatik başlar (oturum açmaya gerek yok), kapanırsa 5 sn içinde
  yeniden başlar. Windows'un zamanlanmış görevlere koyduğu 72 saatlik süre sınırı kaldırılır.
- Güvenlik Duvarı'nda TCP 4100 açılır.
- **Hesap sorusu:** ana depo yerel diskteyse boş bırakın (SYSTEM). Ana depo bir ağ
  paylaşımındaysa paylaşıma erişebilen bir hesap girin (örn. `DOMAIN\mamservis`).
  SYSTEM hesabı genelde ağ paylaşımlarını göremez.

| İşlem | Script |
|---|---|
| Durdur | `windows\durdur.bat` (yönetici) |
| Yeniden başlat | `windows\yeniden-baslat.bat` (yönetici) |
| Servisi kaldır | `windows\servis-kaldir.bat` (yönetici) — veriler silinmez |
| Elle çalıştır (deneme) | `windows\baslat.bat` |

Konsol çıktısı: `logs\servis-konsol.log` · İşlem logları: `logs\mam-YYYY-MM-DD.log`

---

## Linux

```bash
# Paketi VM'ye kopyalayıp açın
unzip playout-mam.zip && cd playout-mam

# Kurulum (ana depo yolunu baştan verebilirsiniz)
sudo MAIN_PATH=/mnt/arsiv bash linux/kur.sh
```

Script şunları yapar: Node.js 18+ ve ffmpeg'i kontrol eder (eksikse `apt`/`dnf` ile kurar),
`playoutmam` sistem kullanıcısını oluşturur, uygulamayı `/opt/playout-mam`'a, config ve
veriyi `/var/lib/playout-mam`'a yerleştirir, sertleştirilmiş bir systemd servisi kurar ve
güvenlik duvarında portu açar.

| | |
|---|---|
| Config | `/var/lib/playout-mam/config.json` |
| Local depo / cache | `/var/lib/playout-mam/local`, `/var/lib/playout-mam/cache` |
| Loglar | `/var/log/playout-mam/` ve `journalctl -u playout-mam` |
| Durum | `systemctl status playout-mam` |
| Yeniden başlat | `sudo systemctl restart playout-mam` |
| Kaldır (veri korunur) | `sudo bash linux/kaldir.sh` |
| Her şeyi sil | `sudo bash linux/kaldir.sh --hepsi` |

Ayarlanabilir değişkenler: `PORT`, `MAIN_PATH`, `PREFIX`, `DATA`, `LOGDIR`.

**İnternetsiz Linux VM:** `apt install` çalışmayacağı için Node.js ve ffmpeg'i önceden
koyun: nodejs.org'dan `node-v24.x-linux-x64.tar.xz` indirip paketin içinde `runtime/node/`
olarak açın; statik ffmpeg yapısını (`ffmpeg`, `ffprobe` dosyaları) `runtime/ffmpeg/`
içine koyun. `kur.sh` bunları otomatik kullanır.

---

## Veritabanı VM'i (PostgreSQL 18)

Üretim ve test için önerilen yapı iki VM'dir: **MAM VM** ve **veritabanı VM'i**. Boyutlar
için bkz. `SISTEM-GEREKSINIMLERI-VM.md`.

> v1.0.1 henüz veritabanını kullanmaz; MAM'ın PostgreSQL'e bağlanması v1.1 ile gelir.
> Veritabanı VM'ini şimdi kurmak, v1.1'de yalnızca bağlantı bilgisini girmeyi sağlar.

**1. VM:** Ubuntu Server 26.04 LTS (minimal, OpenSSH), sabit IP. İki disk: 40 GB sistem,
50 GB veritabanı (SSD, thick provisioned).

**2. Veritabanı diskini bağlayın — betikten ÖNCE.** PostgreSQL kurulunca veriyi
`/var/lib/postgresql` altına yazar; disk sonradan bağlanırsa veri sistem diskinde kalır.
```bash
lsblk                                   # veritabanı diski genelde sdb
sudo mkfs.ext4 -L pgdata /dev/sdb
sudo mkdir -p /var/lib/postgresql
echo 'LABEL=pgdata /var/lib/postgresql ext4 defaults,noatime 0 2' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount -a && df -h /var/lib/postgresql
```

**3. Güvenlik duvarı (önerilir):**
```bash
sudo ufw allow OpenSSH
sudo ufw enable
```

**4. Kurulum** — paketi kopyalayıp açın, MAM VM'inin IP adresini verin:
```bash
unzip playout-mam-*.zip && cd playout-mam
sudo MAM_IP=<MAM-VM-IP> bash linux/db-kur.sh
```
Betik PostgreSQL 18'i resmî PostgreSQL deposundan kurar (internet gerekir), `mam`
veritabanını ve kullanıcısını oluşturur, belleğe göre ayar yapar, 5432'yi **yalnızca MAM
VM'ine ve yalnızca SSL ile** açar, her gece 02:30'da yedek alır (14 gün saklar).
Tekrar çalıştırılabilir; mevcut veritabanı ve parola korunur.

**5. Bağlantı bilgisi** (gizlidir, yalnızca root okur):
```bash
sudo cat /root/mam-db-baglanti.txt
```

**6. MAM VM'inden bağlantıyı deneyin:**
```bash
sudo apt install -y postgresql-client
psql "postgresql://mam@<DB-VM-IP>:5432/mam?sslmode=require" -c 'select version()'
```
`PostgreSQL 18...` satırı görünüyorsa veritabanı hazırdır.

**Yedekler:** `/var/backups/playout-mam-db/` — bu klasörü NAS'a da kopyalayın (aynı VM'deki
yedek, VM kaybında işe yaramaz). Elle yedek: `sudo -u postgres playout-mam-db-yedek`.
Geri yükleme: `sudo -u postgres pg_restore --clean -d mam <dosya>.dump`.

## Ağ paylaşımı (ana depo)

MAM ana depoya yalnızca okuma yapar; paylaşım **salt-okunur** bağlanabilir.

### Linux — SMB (Windows paylaşımı / NAS)
```bash
sudo apt install cifs-utils
sudo mkdir -p /mnt/arsiv
sudo tee /root/.smb-arsiv >/dev/null <<'EOF'
username=mamservis
password=PAROLA
domain=DOMAIN
EOF
sudo chmod 600 /root/.smb-arsiv
id playoutmam     # uid ve gid değerlerini not edin
```
`/etc/fstab` satırı (uid/gid'yi yukarıdaki değerlerle değiştirin):
```
//nas/arsiv  /mnt/arsiv  cifs  credentials=/root/.smb-arsiv,ro,uid=998,gid=998,iocharset=utf8,_netdev,nofail  0  0
```
```bash
sudo mount -a && ls /mnt/arsiv
sudo systemctl restart playout-mam
```

### Linux — NFS
```
nas:/export/arsiv  /mnt/arsiv  nfs  ro,_netdev,nofail  0  0
```

### Windows
- Yol olarak UNC kullanın: `\\nas\arsiv`. Eşlenmiş sürücü harfi (Z:) servislerde görünmez.
- Servisi paylaşıma erişimi olan bir hesapla kurun (`servis-kur.bat` sorar).

> Ağ paylaşımları klasör değişikliği olayı göndermeyebilir. Yeni dosyalar kendiliğinden
> görünmüyorsa **Ayarlar > MAM > Periyodik tarama** = 15 dk yapın.

---

## İlk giriş

1. Tarayıcıda `http://<VM-IP>:4100` açın.
2. `admin` / `admin` ile girin. Varsayılan parola kullanıldığı sürece üstte uyarı görünür.
3. **Ayarlar > Kullanıcılar**'dan admin parolasını değiştirin ve operatörler için hesap açın.
4. **Ayarlar > Depolar**'da üç yolun da yeşil (erişilebilir/yazılabilir) olduğunu doğrulayın.
5. **Ayarlar > ffmpeg**'de iki aracın da çalıştığını doğrulayın.
6. Medya ekranında klipler görünür; süre ve thumbnail'ler arka planda dolar
   (üst çubukta ilerleme sayacı).

---

## Yedekleme

Yedeklenmesi gerekenler küçüktür; thumbnail'ler ve süreler yeniden üretilebilir.

| Dosya | İçerik | Önemi |
|---|---|---|
| `config.json` | ayarlar, kullanıcılar, API anahtarları | **kritik** |
| `cache/mam-metadata.json` | tüm metadata (genre, etiket, haklar...) | **kritik** |
| `cache/subclips.json` | subclip tanımları | **kritik** |
| `cache/local-index.json` | local depo indeksi | önemli |
| `cache/duration-cache.json` | süre önbelleği | yeniden üretilebilir |
| `cache/thumbs/` | thumbnail'ler | yeniden üretilebilir |

Local depo içerikleri ana depodan yeniden aktarılabilir; ayrıca yedeklemeniz gerekmez.

**Otomatik koruma:** her kayıtta önceki sürüm `<dosya>.bak` olarak tutulur. Elektrik kesintisi
vb. nedenle dosya bozulursa sunucu açılışta bozuk dosyayı `<dosya>.bozuk-<tarih>` adıyla saklar,
`.bak`'tan kurtarır ve Loglar ekranına uyarı yazar. Bu yerinde koruma düzenli yedeğin yerini
tutmaz — cache klasörünü başka bir diske/paylaşıma günlük kopyalayın. `.bozuk-*` dosyalarını
inceledikten sonra silebilirsiniz.

---

## Güncelleme

**Windows:** servisi durdurun (`durdur.bat`), yeni paketteki `server`, `web`, `windows`
klasörlerini eskilerinin üzerine kopyalayın. `config.json`, `runtime`, `storage`, `cache`
ve `logs`'a dokunmayın. Sonra `schtasks /Run /TN PlayoutMAM` veya `servis-kur.bat`.

**Linux:** yeni paketi açıp `sudo bash linux/kur.sh` tekrar çalıştırın. Uygulama yenilenir,
`/var/lib/playout-mam` (config, local depo, metadata) korunur.

---

## Güvenlik

- Admin parolasını ilk girişte değiştirin. Parolalar scrypt ile özetlenerek saklanır.
- Aynı adresten 5 hatalı girişte o adres 1 dakika kilitlenir.
- Tüm sayfalar, thumbnail'ler, önizlemeler ve canlı bağlantı oturum gerektirir.
  Yalnızca `/api/health` kimliksiz çalışır ve hassas bilgi içermez (izleme sistemleri için).
- Yetkiler: **MAM** (katalog/metadata/aktarım), **Silme** (local'den dosya silme),
  **Ayarlar** (ayarlar/kullanıcılar/API anahtarları). Admin hepsine sahiptir.
- API anahtarları yalnızca oluşturulduğunda bir kez gösterilir; API anahtarı silme ve
  ayar değiştirme yapamaz.
- Trafik varsayılan olarak HTTP'dir; MAM'ı yalnızca yayın/iç ağdan erişilebilir tutun.
  İnternete açmanız gerekirse önüne HTTPS sonlandıran bir ters vekil (IIS, nginx) koyun
  ve `config.json > server.host` değerini `127.0.0.1` yapın.

---

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| Üstte "Ana depoya erişilemiyor" | Paylaşım bağlı mı? Linux: `ls /mnt/arsiv` · Windows: servis hesabının paylaşıma erişimi var mı, UNC yol mu? |
| "ffmpeg çalıştırılamıyor" | Ayarlar > ffmpeg'de tam yolu verin. Windows: `runtime-indir.bat` · Linux: `apt install ffmpeg` |
| Thumbnail'ler gelmiyor | Üst çubukta "Worker aktif" mi? Medya > **Thumbnail Üret**. Hâlâ yoksa loglara bakın. |
| Yeni dosyalar görünmüyor | **Ana Depoyu Tara**. Ağ paylaşımıysa Ayarlar > MAM > Periyodik tarama açın. |
| Sayfa açılmıyor (başka PC'den) | Güvenlik duvarında 4100 açık mı? `config.json > server.host` = `0.0.0.0` mı? |
| "Port 4100 kullanımda" | Başka bir örnek çalışıyor olabilir (`durdur.bat`) ya da `config.json > server.port` değiştirin. |
| Kullanıcı "hata kodu: 7f3a9c" gibi bir mesaj aldı | Loglar ekranında kodu arayın ya da koda tıklayın: o işlemin tüm adımları görünür. Sunucuda: `grep 7f3a9c /var/log/playout-mam/mam-*.log` |
| Bir sorunun sebebi loglarda görünmüyor | Ayarlar > Genel > Log seviyesi: **debug**, sorunu tekrarlayın, Loglar ekranına bakın; sonra **info**'ya geri alın. |
| Destek isteyeceğim | Ayarlar > Genel > **Tanı paketi indir** dosyasını gönderin (parolalar ve anahtarlar gizlenmiştir). |
| Linux servis başlamıyor | `journalctl -u playout-mam -n 50` |
| Windows servis başlamıyor | `logs\servis-konsol.log` · Görev Zamanlayıcı > PlayoutMAM > Geçmiş |
| Çok fazla hatalı giriş | 1 dakika bekleyin. |
| Parolayı unuttum | Sunucuyu durdurun, `config.json` içinde ilgili kullanıcının `hash` değerini `""` yapın; açılışta parola kullanıcı adına sıfırlanır (admin → admin). Hemen değiştirin. |

### Log dosyalarını komut satırından okumak

Loglar satır başına bir JSON nesnesidir; `jq` ile süzülür (`sudo apt install jq`):
```bash
cd /var/log/playout-mam
jq -c 'select(.level=="error")' mam-2026-12-01.log            # günün hataları
jq -c 'select(.reqId=="7f3a9c")' mam-*.log                     # bir işlemin tüm adımları
jq -r 'select(.actor=="ayse") | "\(.time) \(.message)"' mam-*.log   # bir kullanıcının işlemleri
jq -r 'select(.ffmpeg) | "\(.file)\n  \(.ffmpeg)"' mam-*.log       # ffmpeg hataları
```
