#!/usr/bin/env bash
# PLAYOUT MAM - LINUX KALDIRMA
#   sudo bash linux/kaldir.sh            -> servis + uygulama kaldırılır, VERİ KORUNUR
#   sudo bash linux/kaldir.sh --hepsi    -> config, local depo, cache ve loglar da silinir
set -euo pipefail
PREFIX="${PREFIX:-/opt/playout-mam}"
DATA="${DATA:-/var/lib/playout-mam}"
LOGDIR="${LOGDIR:-/var/log/playout-mam}"
SVC_USER="${SVC_USER:-playoutmam}"
[[ $EUID -eq 0 ]] || { echo "root olarak çalıştırın: sudo bash linux/kaldir.sh"; exit 1; }

if [[ -d /run/systemd/system ]]; then
  systemctl disable --now playout-mam >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/playout-mam.service
  systemctl daemon-reload || true
fi
rm -rf "$PREFIX"
echo "[OK] Servis ve uygulama kaldırıldı."

if [[ "${1:-}" == "--hepsi" ]]; then
  read -r -p "Config, LOCAL DEPO, cache ve loglar KALICI olarak silinecek ($DATA, $LOGDIR). Emin misiniz? [evet/hayır] " a
  if [[ "$a" == "evet" ]]; then
    rm -rf "$DATA" "$LOGDIR"
    userdel "$SVC_USER" 2>/dev/null || true
    echo "[OK] Veri ve kullanıcı silindi."
  else
    echo "Veri korundu."
  fi
else
  echo "Veri korundu: $DATA (config.json, local depo, cache)."
fi
