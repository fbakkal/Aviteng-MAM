#!/usr/bin/env bash
# ==============================================================
#  PLAYOUT MAM - LINUX KURULUM (Ubuntu 22.04/24.04, Debian 12, RHEL 9 ailesi)
#
#  sudo bash linux/kur.sh
#
#  Yaptıkları:
#   - Node.js (>=18) ve ffmpeg'i kontrol eder, eksikse paket yöneticisiyle kurar
#   - 'playoutmam' sistem kullanıcısı oluşturur (giriş yapamaz)
#   - Uygulamayı /opt/playout-mam'a kopyalar
#   - Config ve veriyi /var/lib/playout-mam altında tutar (güncellemede korunur)
#   - systemd servisi kurar: açılışta başlar, çökerse yeniden başlar
#   - ufw / firewalld açıksa portu açar
#
#  Ayarlanabilir (ortam değişkeni):
#   PORT=4100  MAIN_PATH=/mnt/arsiv  PREFIX=/opt/playout-mam  DATA=/var/lib/playout-mam
# ==============================================================
set -euo pipefail

PORT="${PORT:-4100}"
PREFIX="${PREFIX:-/opt/playout-mam}"
DATA="${DATA:-/var/lib/playout-mam}"
LOGDIR="${LOGDIR:-/var/log/playout-mam}"
SVC_USER="${SVC_USER:-playoutmam}"
MAIN_PATH="${MAIN_PATH:-$DATA/main}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ok()   { echo -e "\e[32m[OK]\e[0m $*"; }
warn() { echo -e "\e[33m[UYARI]\e[0m $*"; }
err()  { echo -e "\e[31m[HATA]\e[0m $*" >&2; }

if [[ $EUID -ne 0 ]]; then err "root olarak çalıştırın: sudo bash linux/kur.sh"; exit 1; fi
[[ -f "$SRC/server/src/server.js" ]] || { err "Paket eksik: $SRC/server/src/server.js yok"; exit 1; }

echo
echo "==== PLAYOUT MAM - LINUX KURULUM ===="
echo "Kaynak : $SRC"
echo "Hedef  : $PREFIX   Veri: $DATA   Log: $LOGDIR   Port: $PORT"
echo

PKG=""
command -v apt-get >/dev/null 2>&1 && PKG=apt
command -v dnf >/dev/null 2>&1 && [[ -z "$PKG" ]] && PKG=dnf

# ------------------------------------------------------------ 1) Node.js
NODE_BIN=""
if [[ -x "$SRC/runtime/node/bin/node" ]]; then
  # Taşınabilir Node (internetsiz kurulum): paketle birlikte gelir
  NODE_BIN="$PREFIX/runtime/node/bin/node"
fi
node_major() { "$1" -e 'console.log(parseInt(process.versions.node))' 2>/dev/null || echo 0; }

if [[ -z "$NODE_BIN" ]]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "Node.js kuruluyor..."
    if [[ "$PKG" == apt ]]; then { apt-get update -qq && apt-get install -y -qq nodejs; } || true
    elif [[ "$PKG" == dnf ]]; then dnf install -y -q nodejs || true; fi
  fi
  if command -v node >/dev/null 2>&1 && [[ $(node_major "$(command -v node)") -ge 18 ]]; then
    NODE_BIN="$(command -v node)"
  else
    err "Node.js 18+ bulunamadı (sistemdeki: $(node -v 2>/dev/null || echo yok))."
    echo "  Ubuntu 22.04'ün deposundaki Node eskidir. Seçenekler:"
    echo "   a) NodeSource: https://github.com/nodesource/distributions (Node 24 LTS)"
    echo "   b) İnternetsiz: nodejs.org'dan 'node-v24.x-linux-x64.tar.xz' indirip"
    echo "      paketin içinde runtime/node/ olarak açın (runtime/node/bin/node) ve tekrar çalıştırın."
    exit 1
  fi
fi
ok "Node.js: $NODE_BIN"

# ------------------------------------------------------------ 2) ffmpeg
FFMPEG="ffmpeg"; FFPROBE="ffprobe"
if [[ -x "$SRC/runtime/ffmpeg/ffmpeg" && -x "$SRC/runtime/ffmpeg/ffprobe" ]]; then
  FFMPEG="$PREFIX/runtime/ffmpeg/ffmpeg"; FFPROBE="$PREFIX/runtime/ffmpeg/ffprobe"
elif ! command -v ffprobe >/dev/null 2>&1; then
  echo "ffmpeg kuruluyor..."
  if [[ "$PKG" == apt ]]; then apt-get install -y -qq ffmpeg || true
  elif [[ "$PKG" == dnf ]]; then dnf install -y -q ffmpeg || warn "RHEL ailesinde ffmpeg için RPM Fusion deposu gerekir."; fi
fi
if [[ "$FFMPEG" == ffmpeg ]] && ! command -v ffprobe >/dev/null 2>&1; then
  warn "ffmpeg/ffprobe yok: MAM çalışır ama thumbnail ve süre okunamaz."
else
  ok "ffmpeg: $FFMPEG"
fi

# ------------------------------------------------------------ 3) kullanıcı
if ! id "$SVC_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA" --no-create-home --shell /usr/sbin/nologin "$SVC_USER"
  ok "Sistem kullanıcısı oluşturuldu: $SVC_USER"
else
  ok "Sistem kullanıcısı mevcut: $SVC_USER"
fi

# ------------------------------------------------------------ 4) dosyalar
# Güncellemede: uygulama dosyaları yenilenir, $DATA (config, local depo, cache) korunur.
# Güncelleme: çalışan servis durdurulur, aşağıda (enable --now) yeniden başlatılır.
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet playout-mam 2>/dev/null; then
  systemctl stop playout-mam || true
fi
mkdir -p "$PREFIX"
rm -rf "$PREFIX/server" "$PREFIX/web" "$PREFIX/runtime"
cp -a "$SRC/server" "$PREFIX/server"
mkdir -p "$PREFIX/web" && cp -a "$SRC/web/dist" "$PREFIX/web/dist"
[[ -d "$SRC/runtime" ]] && cp -a "$SRC/runtime" "$PREFIX/runtime"
for f in README.md KURULUM.md API.md SISTEM-GEREKSINIMLERI-VM.md config.ornek.json; do
  [[ -f "$SRC/$f" ]] && cp -a "$SRC/$f" "$PREFIX/$f"
done
chown -R root:root "$PREFIX"
chmod -R go-w "$PREFIX"
ok "Uygulama kopyalandı: $PREFIX"

# ------------------------------------------------------------ 5) veri + config
mkdir -p "$DATA/local" "$DATA/cache" "$LOGDIR"
[[ "$MAIN_PATH" == "$DATA/main" ]] && mkdir -p "$DATA/main"
CONFIG="$DATA/config.json"
if [[ ! -f "$CONFIG" ]]; then
  CONFIG="$CONFIG" MAIN_PATH="$MAIN_PATH" DATA="$DATA" LOGDIR="$LOGDIR" PORT="$PORT" FFMPEG="$FFMPEG" FFPROBE="$FFPROBE" \
  "$NODE_BIN" -e '
    const fs = require("fs");
    const c = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const e = process.env;
    c.server.port = Number(e.PORT) || 4100;
    c.storage.mainPath = e.MAIN_PATH;
    c.storage.localPath = e.DATA + "/local";
    c.storage.cachePath = e.DATA + "/cache";
    c.logging.dir = e.LOGDIR;
    c.paths = { ffmpeg: e.FFMPEG, ffprobe: e.FFPROBE };
    fs.writeFileSync(e.CONFIG, JSON.stringify(c, null, 2));
  ' "$SRC/config.ornek.json"
  ok "config.json oluşturuldu: $CONFIG"
else
  ok "config.json mevcut, korundu: $CONFIG"
fi
chown -R "$SVC_USER:$SVC_USER" "$DATA" "$LOGDIR"
chmod 750 "$DATA"; chmod 600 "$CONFIG"

if ! runuser -u "$SVC_USER" -- test -r "$MAIN_PATH" 2>/dev/null; then
  warn "Ana depo ($MAIN_PATH) '$SVC_USER' kullanıcısı tarafından okunamıyor. KURULUM.md > Ağ paylaşımı bölümüne bakın."
fi

# ------------------------------------------------------------ 6) systemd
UNIT=/etc/systemd/system/playout-mam.service
if [[ -d /run/systemd/system ]]; then
  cat > "$UNIT" <<EOF
[Unit]
Description=Playout MAM - medya varlik yonetimi
Documentation=file://$PREFIX/KURULUM.md
After=network-online.target remote-fs.target
Wants=network-online.target

[Service]
Type=simple
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$DATA
Environment=CONFIG_PATH=$CONFIG
Environment=NODE_ENV=production
ExecStart=$NODE_BIN $PREFIX/server/src/server.js
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=15
LimitNOFILE=65536
# Sertleştirme: uygulama dosyaları ve sistem salt-okunur, yazma yalnız veri/log klasörlerine
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=read-only
PrivateTmp=true
ReadWritePaths=$DATA $LOGDIR

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now playout-mam >/dev/null 2>&1
  sleep 2
  if systemctl is-active --quiet playout-mam; then ok "systemd servisi çalışıyor: playout-mam"
  else err "Servis başlamadı. Ayrıntı: journalctl -u playout-mam -n 50"; fi
else
  warn "systemd bulunamadı; servis kurulmadı. Elle çalıştırmak için:"
  echo "  cd $DATA && runuser -u $SVC_USER -- env CONFIG_PATH=$CONFIG $NODE_BIN $PREFIX/server/src/server.js"
fi

# ------------------------------------------------------------ 7) güvenlik duvarı
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "$PORT/tcp" >/dev/null && ok "ufw: $PORT/tcp açıldı"
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port="$PORT/tcp" >/dev/null && firewall-cmd --reload >/dev/null && ok "firewalld: $PORT/tcp açıldı"
fi

IPS="$( (hostname -I 2>/dev/null || true) | tr ' ' '\n' | grep -v '^$' | head -3 | sed "s|.*|http://&:$PORT|" | tr '\n' ' ' || true)"
echo
echo "==== KURULUM TAMAM ===="
echo "Arayüz      : ${IPS:-http://<VM-IP>:$PORT}   (ilk giriş: admin / admin -> parolayı değiştirin)"
echo "Config      : $CONFIG"
if [[ -d /run/systemd/system ]]; then
  echo "Durum       : systemctl status playout-mam"
  echo "Canlı log   : journalctl -u playout-mam -f"
  echo "Yeniden baş.: systemctl restart playout-mam"
fi
[[ "$MAIN_PATH" == "$DATA/main" ]] && echo "NOT: Ana depo şimdilik $DATA/main. Arşivinizi Ayarlar > Depolar'dan veya MAIN_PATH=... ile gösterin."
echo
