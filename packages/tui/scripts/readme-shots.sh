#!/usr/bin/env bash
# Regenerates the README's screenshots in docs/img from the real App (see scripts/readme.ts).
# Needs Bun, Python 3 with Pillow, and the DejaVu Sans Mono fonts (/usr/share/fonts/truetype/dejavu).
#   packages/tui/scripts/readme-shots.sh
set -euo pipefail
cd "$(dirname "$0")/.."
out=../../docs/img
for shot in hero:hero home:home dash:dashboard rewind:rewind status:status accounts:accounts; do
  name=${shot%%:*} file=${shot##*:}
  ELAKYN_THEME=ink bun scripts/readme.ts "$name"
  python3 scripts/shot.py "$name" "$out/$file.png"
  rm -f "scripts/shot-$name.json"
  echo "docs/img/$file.png"
done
