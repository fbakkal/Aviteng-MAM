#!/usr/bin/env bash
# ==============================================================
#  PLAYOUT MAM - VERİTABANI VM KURULUMU (PostgreSQL 18)
#
#  Ayrı veritabanı VM'inde çalıştırılır (Ubuntu Server 26.04 / 24.04, Debian 12/13):
#
#     sudo MAM_IP=10.0.0.10 bash linux/db-kur.sh
#
#  Yaptıkları:
#   - PostgreSQL 18'i resmî PostgreSQL apt deposundan kurar (güvenlik sürümleri
#     dağıtımı beklemeden gelir); depoya ulaşılamazsa dağıtımın paketini dener
#   - 'mam' veritabanı ve 'mam' kullanıcısını oluşturur (rastgele güçlü parola)
#   - Yalnızca MAM VM'inin adresinden, yalnızca SSL ile, yalnızca bu veritabanına
#     bağlantı kabul eder (pg_hba: hostssl + scram-sha-256)
#   - Belleğe göre temel ayarları yapar (shared_buffers, effective_cache_size ...)
#   - ufw açıksa 5432'yi yalnızca MAM VM'ine açar
#   - Her gece 02:30'da yedek alır (pg_dump, 14 gün saklanır)
#   - Bağlantı bilgisini /root/mam-db-baglanti.txt (0600) dosyasına yazar
#
#  Tekrar çalıştırılabilir: mevcut veritabanı ve parola korunur, ayarlar yenilenir.
#
#  Ayarlanabilir (ortam değişkeni):
#   MAM_IP      MAM VM'inin IP adresi (zorunlu)   ör. 10.0.0.10  ya da  10.0.0.0/24
#   PG_VERSION  18
#   DB_NAME     mam            DB_USER  mam
#   BACKUP_DIR  /var/backups/playout-mam-db      BACKUP_KEEP_DAYS  14
# ==============================================================
set -euo pipefail

PG_VERSION="${PG_VERSION:-18}"
DB_NAME="${DB_NAME:-mam}"
DB_USER="${DB_USER:-mam}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/playout-mam-db}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
MAM_IP="${MAM_IP:-}"
INFO_FILE=/root/mam-db-baglanti.txt

ok()   { echo -e "\e[32m[OK]\e[0m $*"; }
warn() { echo -e "\e[33m[UYARI]\e[0m $*"; }
err()  { echo -e "\e[31m[HATA]\e[0m $*" >&2; }

if [[ $EUID -ne 0 ]]; then err "root olarak çalıştırın: sudo MAM_IP=<mam-vm-ip> bash linux/db-kur.sh"; exit 1; fi
if [[ -z "$MAM_IP" ]]; then
  err "MAM_IP verilmedi. Örnek: sudo MAM_IP=10.0.0.10 bash linux/db-kur.sh"
  exit 1
fi
if ! command -v apt-get >/dev/null 2>&1; then
  err "Bu betik apt tabanlı sistemler içindir (Ubuntu / Debian)."
  exit 1
fi
# Tek adres verildiyse /32 ekle
[[ "$MAM_IP" == */* ]] || MAM_IP="$MAM_IP/32"
if ! [[ "$MAM_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]]; then
  err "MAM_IP geçersiz: $MAM_IP (IPv4 adres ya da ağ bekleniyor)"
  exit 1
fi
if [[ "$MAM_IP" == "0.0.0.0/0" ]]; then
  err "Veritabanını tüm ağa açmak güvenli değil; MAM VM'inin adresini verin."
  exit 1
fi
if ! [[ "$DB_NAME" =~ ^[a-z_][a-z0-9_]*$ && "$DB_USER" =~ ^[a-z_][a-z0-9_]*$ ]]; then
  err "DB_NAME / DB_USER yalnızca küçük harf, rakam ve _ içerebilir."
  exit 1
fi

echo
echo "==== PLAYOUT MAM - VERİTABANI KURULUMU ===="
echo "PostgreSQL : $PG_VERSION    Veritabanı: $DB_NAME    Kullanıcı: $DB_USER"
echo "İzinli MAM : $MAM_IP"
echo

# ------------------------------------------------------------ 0) veri diski
if mountpoint -q /var/lib/postgresql; then
  ok "Veri diski bağlı: /var/lib/postgresql ($(df -h --output=size /var/lib/postgresql | tail -1 | tr -d ' '))"
else
  warn "/var/lib/postgresql ayrı bir diske bağlı değil. Veritabanı sistem diskine yazılacak."
  warn "Önerilen: veri diskini önce bağlayın (KURULUM.md > Veritabanı VM'i), sonra bu betiği çalıştırın."
fi

# ------------------------------------------------------------ 1) PostgreSQL
export DEBIAN_FRONTEND=noninteractive
if [[ ! -x "/usr/lib/postgresql/$PG_VERSION/bin/postgres" ]]; then
  echo "PostgreSQL $PG_VERSION kuruluyor..."
  apt-get update -qq
  apt-get install -y -qq postgresql-common ca-certificates >/dev/null
  # Resmî depo (apt.postgresql.org). İnternet/depo yoksa dağıtımın paketine düşülür.
  if /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null 2>&1; then
    ok "PostgreSQL resmî apt deposu eklendi"
  else
    warn "Resmî depo eklenemedi; dağıtımın kendi PostgreSQL $PG_VERSION paketi denenecek."
  fi
  apt-get update -qq
  if ! apt-get install -y -qq "postgresql-$PG_VERSION" >/dev/null; then
    err "postgresql-$PG_VERSION kurulamadı. İnternet erişimini ya da PG_VERSION değerini kontrol edin."
    exit 1
  fi
fi
ok "PostgreSQL: $("/usr/lib/postgresql/$PG_VERSION/bin/postgres" --version)"

CONF_DIR="/etc/postgresql/$PG_VERSION/main"
[[ -d "$CONF_DIR" ]] || { err "Küme bulunamadı: $CONF_DIR (pg_lsclusters ile kontrol edin)"; exit 1; }
systemctl enable --now "postgresql@$PG_VERSION-main" >/dev/null 2>&1 || systemctl enable --now postgresql >/dev/null

psql_su() { runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }

# ------------------------------------------------------------ 2) ayarlar
# conf.d altındaki ayrı dosya: paket güncellemesinde postgresql.conf ile çakışmaz.
MEM_MB=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
SHARED=$(( MEM_MB / 4 ))          # RAM'in %25'i
CACHE=$(( MEM_MB * 3 / 4 ))       # RAM'in %75'i
MAINT=$(( MEM_MB / 16 )); (( MAINT > 1024 )) && MAINT=1024
mkdir -p "$CONF_DIR/conf.d"
cat > "$CONF_DIR/conf.d/playout-mam.conf" <<EOF
# Playout MAM - db-kur.sh tarafından üretildi ($(date -I)). Elle değişiklik için
# bu dosyayı düzenleyin; betik tekrar çalışırsa üzerine yazar.
listen_addresses = '*'
password_encryption = scram-sha-256
ssl = on
max_connections = 50

# Bellek (VM RAM: ${MEM_MB} MB)
shared_buffers = ${SHARED}MB
effective_cache_size = ${CACHE}MB
maintenance_work_mem = ${MAINT}MB
work_mem = 16MB

# SSD/NVMe disk varsayımı
random_page_cost = 1.1
effective_io_concurrency = 200

# Kayıt ve izleme
log_timezone = 'Europe/Istanbul'
timezone = 'Europe/Istanbul'
log_min_duration_statement = 1000
log_connections = on
log_disconnections = on
log_line_prefix = '%m [%p] %q%u@%d '
EOF
grep -q "^include_dir *= *'conf.d'" "$CONF_DIR/postgresql.conf" || echo "include_dir = 'conf.d'" >> "$CONF_DIR/postgresql.conf"
ok "Ayarlar: $CONF_DIR/conf.d/playout-mam.conf (shared_buffers ${SHARED}MB)"

# SSL sertifikası: Ubuntu/Debian varsayılan olarak 'snakeoil' sertifikasını kullanır.
if ! grep -q "^ssl_cert_file" "$CONF_DIR/postgresql.conf" && [[ ! -f /etc/ssl/certs/ssl-cert-snakeoil.pem ]]; then
  apt-get install -y -qq ssl-cert >/dev/null && make-ssl-cert generate-default-snakeoil --force-overwrite
fi

# ------------------------------------------------------------ 3) erişim (pg_hba)
HBA="$CONF_DIR/pg_hba.conf"
MARK_BEGIN="# >>> playout-mam"
MARK_END="# <<< playout-mam"
sed -i "/$MARK_BEGIN/,/$MARK_END/d" "$HBA"
cat >> "$HBA" <<EOF
$MARK_BEGIN
# Yalnızca MAM VM'i, yalnızca SSL, yalnızca $DB_NAME veritabanı.
hostssl  $DB_NAME  $DB_USER  $MAM_IP  scram-sha-256
$MARK_END
EOF
ok "Erişim: $MAM_IP -> $DB_NAME (hostssl, scram-sha-256)"

systemctl restart "postgresql@$PG_VERSION-main" 2>/dev/null || systemctl restart postgresql
sleep 2

# ------------------------------------------------------------ 4) kullanıcı + veritabanı
NEW_PASS=""
if [[ "$(psql_su -c "SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'")" != "1" ]]; then
  NEW_PASS="$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')"   # 48 hex karakter
  psql_su -c "CREATE ROLE $DB_USER LOGIN PASSWORD '$NEW_PASS'"
  ok "Kullanıcı oluşturuldu: $DB_USER"
else
  ok "Kullanıcı mevcut: $DB_USER (parola değiştirilmedi)"
fi
if [[ "$(psql_su -c "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'")" != "1" ]]; then
  psql_su -c "CREATE DATABASE $DB_NAME OWNER $DB_USER ENCODING 'UTF8' TEMPLATE template0"
  ok "Veritabanı oluşturuldu: $DB_NAME"
else
  ok "Veritabanı mevcut: $DB_NAME"
fi
# Varsayılan 'public' şemasında yalnızca sahibi nesne oluşturabilsin.
psql_su -d "$DB_NAME" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT ALL ON SCHEMA public TO $DB_USER;"

# ------------------------------------------------------------ 5) güvenlik duvarı
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow from "$MAM_IP" to any port 5432 proto tcp comment 'Playout MAM' >/dev/null
  ok "ufw: 5432/tcp yalnızca $MAM_IP için açıldı"
else
  warn "ufw etkin değil. Önerilen: sudo ufw allow OpenSSH && sudo ufw allow from $MAM_IP to any port 5432 proto tcp && sudo ufw enable"
fi

# ------------------------------------------------------------ 6) gece yedeği
mkdir -p "$BACKUP_DIR"
chown postgres:postgres "$BACKUP_DIR"
chmod 750 "$BACKUP_DIR"
cat > /usr/local/bin/playout-mam-db-yedek <<EOF
#!/usr/bin/env bash
# Playout MAM veritabanı yedeği (db-kur.sh üretti). Elle de çalıştırılabilir.
set -euo pipefail
umask 077
F="$BACKUP_DIR/${DB_NAME}-\$(date +%Y%m%d-%H%M%S).dump"
pg_dump -Fc -d "$DB_NAME" -f "\$F.part"
mv "\$F.part" "\$F"
find "$BACKUP_DIR" -name '${DB_NAME}-*.dump' -mtime +$BACKUP_KEEP_DAYS -delete
echo "Yedek: \$F (\$(du -h "\$F" | cut -f1))"
EOF
chmod 755 /usr/local/bin/playout-mam-db-yedek
cat > /etc/systemd/system/playout-mam-db-yedek.service <<EOF
[Unit]
Description=Playout MAM veritabanı yedeği
After=postgresql.service

[Service]
Type=oneshot
User=postgres
ExecStart=/usr/local/bin/playout-mam-db-yedek
EOF
cat > /etc/systemd/system/playout-mam-db-yedek.timer <<EOF
[Unit]
Description=Playout MAM veritabanı yedeği (her gece)

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now playout-mam-db-yedek.timer >/dev/null
ok "Gece yedeği: 02:30, $BACKUP_DIR, $BACKUP_KEEP_DAYS gün saklanır"
warn "Yedekler aynı VM'de duruyor. Bu klasörü NAS'a ya da başka bir diske de kopyalayın."

# ------------------------------------------------------------ 7) bağlantı bilgisi
DB_IP="$(hostname -I | awk '{print $1}')"
if [[ -n "$NEW_PASS" ]]; then
  umask 077
  cat > "$INFO_FILE" <<EOF
# Playout MAM veritabanı bağlantısı ($(date -I)). GİZLİDİR.
# MAM VM'inde Ayarlar > Veritabanı ekranına (v1.1) bu bilgiler girilir.
host     = $DB_IP
port     = 5432
database = $DB_NAME
user     = $DB_USER
password = $NEW_PASS
sslmode  = require
url      = postgresql://$DB_USER:$NEW_PASS@$DB_IP:5432/$DB_NAME?sslmode=require
EOF
  chmod 600 "$INFO_FILE"
  ok "Bağlantı bilgisi: $INFO_FILE (yalnızca root okuyabilir)"
fi

echo
echo "==== TAMAM ===="
echo "Veritabanı hazır: $DB_IP:5432 / $DB_NAME"
echo "Bağlantı bilgisi : sudo cat $INFO_FILE"
echo "MAM VM'inden test: psql \"postgresql://$DB_USER@$DB_IP:5432/$DB_NAME?sslmode=require\" -c 'select version()'"
echo "Elle yedek       : sudo -u postgres playout-mam-db-yedek"
echo
