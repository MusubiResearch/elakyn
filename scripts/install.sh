#!/usr/bin/env bash
# Elakyn installer: Linux, macOS, WSL2.
# curl -fsSL https://raw.githubusercontent.com/MusubiResearch/elakyn/main/scripts/install.sh | bash
set -euo pipefail
REPO="${ELAKYN_REPO:-https://github.com/MusubiResearch/elakyn}"
SRC="${ELAKYN_SRC:-$HOME/.local/share/elakyn}"
BIN="${ELAKYN_BIN:-$HOME/.local/bin}"
say() { printf '\033[38;2;216;67;47m◆\033[0m %s\n' "$*"; }
die() { printf 'elakyn: %s\n' "$*" >&2; exit 1; }

command -v git >/dev/null || die "git is needed. Install it, then run this again."
if ! command -v bun >/dev/null; then
  say "Installing Bun (bun.sh)…"
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi
command -v node >/dev/null || say "Node 22 isn't on your PATH. Kin's tests need it; the app runs on Bun."

if [ -d "$SRC/.git" ]; then say "Updating $SRC"; git -C "$SRC" pull --ff-only --quiet
else say "Cloning into $SRC"; git clone --depth 1 --quiet "$REPO" "$SRC"; fi
( cd "$SRC" && bun install --silent )

mkdir -p "$BIN"
printf '#!/usr/bin/env bash\nexec bun "%s/packages/tui/src/main.ts" "$@"\n' "$SRC" > "$BIN/elakyn"
chmod +x "$BIN/elakyn"

case "$(uname -s)" in
  Linux) command -v bwrap >/dev/null || say "Install bubblewrap (apt install bubblewrap · dnf install bubblewrap) so spools run fenced." ;;
  Darwin) say "macOS: spools run inside Seatbelt (sandbox-exec)." ;;
esac
case ":$PATH:" in *":$BIN:"*) ;; *) say "Add $BIN to your PATH: export PATH=\"$BIN:\$PATH\"" ;; esac
say "Done. Run: elakyn"
