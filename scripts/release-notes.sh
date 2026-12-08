#!/usr/bin/env bash
# Print one version's CHANGELOG section (the lines under "## <version> (...)"), for the GitHub Release notes.
#   scripts/release-notes.sh 0.12.0 [CHANGELOG.md]
set -euo pipefail
v="${1:?usage: release-notes.sh <version> [file]}"; f="${2:-$(dirname "$0")/../CHANGELOG.md}"
out="$(awk -v h="## $v " 'index($0, h) == 1 { on = 1; next } /^## / { on = 0 } on' "$f" | sed -e '/./,$!d')"
[ -n "$out" ] || { echo "release-notes: no notes for $v in $f" >&2; exit 1; }
printf '%s\n' "$out"
