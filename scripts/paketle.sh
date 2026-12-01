#!/usr/bin/env bash
# Playout MAM dağıtım paketi: dist/playout-mam-<sürüm>.zip
#
# - Arayüzü derler (web/dist).
# - Windows .bat dosyalarını denetler (yalnız ASCII) ve CRLF'e çevirir;
#   .ps1 dosyalarına UTF-8 BOM ekler (Windows PowerShell 5.1 Türkçe karakterleri
#   BOM olmadan yanlış okur).
# - Pakete girmez: config.json (parola özetleri, API anahtarları), cache, logs,
#   storage, web/node_modules, .git, dist.
# - server/node_modules pakete girer (internetsiz kurulum için).
#
# Kullanım: bash scripts/paketle.sh
set -euo pipefail

KOK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$KOK"

SURUM="$(node -p "require('./server/package.json').version")"
WEB_SURUM="$(node -p "require('./web/package.json').version")"
if [ "$SURUM" != "$WEB_SURUM" ]; then
  echo "HATA: sürümler farklı (server $SURUM, web $WEB_SURUM)." >&2
  exit 1
fi
if ! grep -q "^## $SURUM " CHANGELOG.md; then
  echo "HATA: CHANGELOG.md içinde '## $SURUM' başlığı yok." >&2
  exit 1
fi

echo "== Sunucu sözdizimi denetimi"
for f in server/src/*.js windows/*.js; do node --check "$f"; done

echo "== Sunucu bağımlılıkları"
if [ ! -d server/node_modules ]; then
  (cd server && npm ci --omit=dev --no-audit --no-fund)
fi

echo "== Arayüz derleniyor"
(cd web && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npx vite build)

echo "== Windows dosyaları"
for f in windows/*.bat; do
  if LC_ALL=C grep -q '[^[:print:][:space:]]' "$f"; then
    echo "HATA: $f ASCII dışı karakter içeriyor (cmd.exe kod sayfası sorunu)." >&2
    exit 1
  fi
  # LF -> CRLF (zaten CRLF olan satırlara dokunmaz)
  sed -i 's/\r$//; s/$/\r/' "$f"
done
for f in windows/*.ps1; do
  if [ "$(head -c3 "$f" | od -An -tx1 | tr -d ' ')" != "efbbbf" ]; then
    printf '\xef\xbb\xbf' | cat - "$f" > "$f.tmp" && mv "$f.tmp" "$f"
  fi
done

echo "== Paket"
mkdir -p dist
HEDEF="dist/playout-mam-$SURUM.zip"
GECICI="$(mktemp -d)"
trap 'rm -rf "$GECICI"' EXIT
mkdir -p "$GECICI/playout-mam"
tar -C "$KOK" -cf - \
  --exclude='./config.json' --exclude='./config.json.*' \
  --exclude='./cache' --exclude='./logs' --exclude='./storage' \
  --exclude='./web/node_modules' --exclude='./.git' --exclude='./dist' \
  --exclude='./runtime' --exclude='./windows/.durdur' --exclude='*.log' \
  --exclude='./node_modules' --exclude='./package.json' --exclude='./package-lock.json' \
  --exclude='./eslint.config.js' --exclude='./tsconfig.json' --exclude='./.github' \
  --exclude='*.tmp' --exclude='*.bak' --exclude='*.part' \
  . | tar -C "$GECICI/playout-mam" -xf -
rm -f "$HEDEF"
(cd "$GECICI" && zip -qr -X "$KOK/$HEDEF" playout-mam)

if unzip -l "$HEDEF" | grep -qE 'playout-mam/config\.json$'; then
  echo "HATA: config.json pakete girmiş." >&2
  exit 1
fi
echo "Hazır: $HEDEF ($(du -h "$HEDEF" | cut -f1), $(unzip -l "$HEDEF" | tail -1 | awk '{print $2}') dosya)"
