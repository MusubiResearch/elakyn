#!/usr/bin/env bash
# Elakyn installer: Linux, macOS, WSL2.
#
#   curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash                      latest stable
#   curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s 0.9.0             a pinned version
#   curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --channel next the next channel
#
# Options:  [version]  --channel stable|next  --no-modify-path  --non-interactive  --from-source  --rollback  --help
# Env:      ELAKYN_VERSION, ELAKYN_CHANNEL, ELAKYN_HOME (default ~/.elakyn), ELAKYN_TARGET (force a build), NO_COLOR,
#           ELAKYN_RELEASE_URL or ELAKYN_BASE_URL (where releases live, laid out like GitHub's; file:// works, for tests)
#
# In order: pick the build for this machine, download it with SHASUMS256.txt, check its SHA-256 (refuse on mismatch),
# unpack it into ~/.elakyn/versions/<v>/, run its --version, then point ~/.elakyn/bin/elakyn at it with one atomic
# rename (the previous link stays as elakyn.old for --rollback). Then PATH lines, an offer to install bubblewrap on
# Linux (one y/N, never silent), and `elakyn setup` when there's a terminal.
#
# Patterns learned from, not copied: Grok Build's installer (Apache-2.0; smoke-test before swap, .old rollback,
# `bash -s <version>`), OpenCode's (MIT; Rosetta, musl and AVX2 detection, GITHUB_PATH, --no-modify-path) and
# Hermes Agent's (MIT; owner-only skeleton, idempotent shell lines, prompts on /dev/tty). None of them verify a
# checksum. This one always does. No telemetry: the only requests are the two downloads.
set -euo pipefail
umask 077

REPO_URL="https://github.com/MusubiResearch/elakyn"
# Where releases come from. ELAKYN_RELEASE_URL, or ELAKYN_BASE_URL when it's a file:// path or ends in /releases.
# (Elakyn also reads ELAKYN_BASE_URL as your model endpoint, so a value like http://localhost:11434/v1 is ignored here.)
BASE_URL="$REPO_URL/releases"; URL_OVERRIDE=""; IGNORED_BASE=""
if [ -n "${ELAKYN_RELEASE_URL:-}" ]; then BASE_URL="$ELAKYN_RELEASE_URL"; URL_OVERRIDE=1
elif [ -n "${ELAKYN_BASE_URL:-}" ]; then
  case "$ELAKYN_BASE_URL" in file://*|*/releases|*/releases/) BASE_URL="${ELAKYN_BASE_URL%/}"; URL_OVERRIDE=1 ;; *) IGNORED_BASE=1 ;; esac
fi
ELAKYN_HOME="${ELAKYN_HOME:-$HOME/.elakyn}"
BIN_DIR="$ELAKYN_HOME/bin"
VERSIONS="$ELAKYN_HOME/versions"
LINK="$BIN_DIR/elakyn"
MARK="# added by the elakyn installer"
# The release key. SHASUMS256.txt is signed with it (minisign, prehashed), and that signature is checked before any
# checksum in the file is trusted. Empty means signing isn't switched on yet. SIGNED_SINCE is the first signed version:
# asking for an older one by number installs it on its checksum alone, and says so.
SIGN_PUBKEY="RWSXssyZM+v/rlBW/8xHTJ13ZRuQTGDhjO8VBhHALb7bGzhzNhZ+mCU+"
SIGNED_SINCE="0.12.2"
# a release from somewhere you chose (ELAKYN_RELEASE_URL, a local build) isn't signed by the release key: it may bring
# its own test key, or is checked on its checksums alone. The real GitHub download never takes a key from the environment.
if [ -n "$URL_OVERRIDE" ]; then SIGN_PUBKEY="${ELAKYN_TEST_PUBKEY:-}"; SIGNED_SINCE="${ELAKYN_TEST_SIGNED_SINCE:-0.0.0}"; fi

REQ="${ELAKYN_VERSION:-}"; CHANNEL="${ELAKYN_CHANNEL:-}"; MODIFY_PATH=1; INTERACTIVE=1; FROM_SOURCE=0; MODE=install

# ---- output: Kin's madder diamond, plain text when it isn't a terminal or NO_COLOR is set
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != dumb ]; then
  M=$'\033[38;2;216;67;47m'; D=$'\033[2m'; B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; X=$'\033[31m'; R=$'\033[0m'
else M=""; D=""; B=""; G=""; Y=""; X=""; R=""; fi
say()  { printf '%s◆%s %s\n' "$M" "$R" "$*"; }
note() { printf '  %s%s%s\n' "$D" "$*" "$R"; }
ok()   { printf '  %s✓%s %s\n' "$G" "$R" "$*"; }
warn() { printf '  %s⚠%s %s\n' "$Y" "$R" "$*"; }
die()  { printf '%s✗%s %s\n' "$X" "$R" "$*" >&2; exit 1; }
# shellcheck disable=SC2088  # a literal ~ for display
tildify() { case "$1" in "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;; *) printf '%s' "$1" ;; esac; }

usage() { cat <<EOF
Elakyn installer

  curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash [-s -- options]

  [version]            install this version (0.9.0 or v0.9.0); default: the newest on the channel
  --channel <name>     stable (default) or next
  --no-modify-path     don't touch shell startup files
  --non-interactive    ask nothing: no bubblewrap offer, no setup
  --from-source        clone the repo and run it with Bun instead (needs git)
  --rollback           go back to the version installed before this one
  -h, --help           this

Installs to $(tildify "$ELAKYN_HOME"). Downloads are checked against SHASUMS256.txt before anything is installed.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --channel) [ $# -ge 2 ] || die "--channel needs stable or next"; CHANNEL="$2"; shift ;;
    --channel=*) CHANNEL="${1#*=}" ;;
    --no-modify-path) MODIFY_PATH=0 ;;
    --non-interactive|--yes|-y) INTERACTIVE=0 ;;
    --from-source) FROM_SOURCE=1 ;;
    --rollback) MODE=rollback ;;
    --update) MODE=update; INTERACTIVE=0; MODIFY_PATH=0 ;;    # what `elakyn update` runs
    --print-target) MODE=print-target ;;
    -h|--help) usage; exit 0 ;;
    -*) die "Unknown option $1. See --help." ;;
    *) REQ="$1" ;;
  esac
  shift
done
REQ="${REQ#v}"
if [ -n "$REQ" ] && ! printf '%s' "$REQ" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([-.+][0-9A-Za-z.-]+)?$'; then die "\"$REQ\" isn't a version (try 0.9.0)."; fi
# remember the channel across updates: an explicit --channel wins, then the one saved at install, then stable
if [ -z "$CHANNEL" ] && [ -f "$ELAKYN_HOME/install.json" ]; then
  CHANNEL="$(sed -n 's/.*"channel": *"\([a-z]*\)".*/\1/p' "$ELAKYN_HOME/install.json" | head -n1)"
fi
CHANNEL="${CHANNEL:-stable}"
case "$CHANNEL" in stable|next) ;; *) die "Channels are stable and next (got \"$CHANNEL\")." ;; esac
# a prompt needs a terminal we can actually open; CI and pipes without one get no questions
if [ "$INTERACTIVE" = 1 ]; then
  if [ -n "${CI:-}" ] || ! { : </dev/tty; } 2>/dev/null; then INTERACTIVE=0; fi
fi

# ---- which build fits this machine
is_musl() {
  [ -f /etc/alpine-release ] && return 0
  for f in /lib/ld-musl-*.so.1 /usr/lib/ld-musl-*.so.1; do [ -e "$f" ] && return 0; done
  ldd --version 2>&1 | grep -qi musl
}
has_avx2() {
  case "$1" in
    linux)  grep -qwi avx2 /proc/cpuinfo 2>/dev/null ;;
    darwin) [ "$(sysctl -n hw.optional.avx2_0 2>/dev/null || echo 0)" = 1 ] ;;
    *) return 1 ;;
  esac
}
detect_target() {
  if [ -n "${ELAKYN_TARGET:-}" ]; then printf '%s' "$ELAKYN_TARGET"; return; fi
  local os arch t
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    MINGW*|MSYS*|CYGWIN*) die "Native Windows isn't supported yet. Install WSL2 and run this inside it." ;;
    *) die "No build for $(uname -s) yet." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) die "No build for $(uname -m) yet." ;;
  esac
  # an arm64 Mac running this shell under Rosetta still wants the native build
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
  t="$os-$arch"
  if [ "$os" = linux ] && is_musl; then t="$t-musl"; fi
  # x64 CPUs without AVX2 get the baseline build (the normal one would crash with an illegal instruction)
  if [ "$arch" = x64 ] && ! has_avx2 "$os"; then t="$t-baseline"; fi
  printf '%s' "$t"
}

# ---- downloads and checksums
fetch() { # url dest
  if command -v curl >/dev/null 2>&1; then
    local proto="=https"; [ -n "$URL_OVERRIDE" ] && proto="=https,http,file"
    curl -fsSL --proto "$proto" --proto-redir "=https" --retry 2 --connect-timeout 20 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    case "$1" in file://*) cp "${1#file://}" "$2" ;; *) wget -q --https-only -O "$2" "$1" ;; esac
  else die "curl or wget is needed. Install one, then run this again."; fi
}
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then openssl dgst -sha256 -r "$1" | awk '{print $1}'
  else die "No SHA-256 tool (sha256sum, shasum or openssl), so I can't check the download. Install one, then run this again."; fi
}

# ---- the release signature over SHASUMS256.txt
version_lt() { # a b → true when version a is older than b (numeric x.y.z)
  local IFS=. i; local -a x=($1) y=($2)
  for i in 0 1 2; do
    [ "${x[i]:-0}" -lt "${y[i]:-0}" ] && return 0; [ "${x[i]:-0}" -gt "${y[i]:-0}" ] && return 1
  done; return 1
}
b64d() { openssl base64 -d -A 2>/dev/null || base64 -d 2>/dev/null || base64 -D; }
# minisign's prehashed format, checked with OpenSSL 3: Ed25519 over BLAKE2b-512 of the file, then over (signature|comment)
verify_openssl() { # file sig dir
  local f="$1" sig="$2" d="$3"
  command -v openssl >/dev/null 2>&1 || return 2
  printf '%s' "$SIGN_PUBKEY" | b64d > "$d/pk" 2>/dev/null || return 2
  sed -n 2p "$sig" | tr -d '\r' | b64d > "$d/sig" 2>/dev/null || return 2
  sed -n 4p "$sig" | tr -d '\r' | b64d > "$d/global" 2>/dev/null || return 2
  [ "$(wc -c < "$d/pk" | tr -d ' ')" = 42 ] && [ "$(wc -c < "$d/sig" | tr -d ' ')" = 74 ] || return 1
  [ "$(head -c 2 "$d/sig")" = ED ] || return 1
  [ "$(dd if="$d/pk" bs=1 skip=2 count=8 2>/dev/null | od -An -tx1 | tr -d ' \n')" = "$(dd if="$d/sig" bs=1 skip=2 count=8 2>/dev/null | od -An -tx1 | tr -d ' \n')" ] || return 1
  { printf '\x30\x2a\x30\x05\x06\x03\x2b\x65\x70\x03\x21\x00'; tail -c 32 "$d/pk"; } > "$d/pk.der"
  openssl pkey -pubin -inform DER -in "$d/pk.der" -out "$d/pk.pem" 2>/dev/null || return 2
  openssl dgst -blake2b512 -binary "$f" > "$d/h" 2>/dev/null || return 2
  tail -c 64 "$d/sig" > "$d/s"
  openssl pkeyutl -verify -pubin -inkey "$d/pk.pem" -rawin -in "$d/h" -sigfile "$d/s" >/dev/null 2>&1 || {
    # tell "this OpenSSL can't" from "the signature is wrong": a LibreSSL or OpenSSL 1.1 without -rawin can't
    openssl pkeyutl -help 2>&1 | grep -q rawin && return 1 || return 2; }
  { cat "$d/s"; sed -n 3p "$sig" | tr -d '\r' | sed 's/^trusted comment: //' | tr -d '\n'; } > "$d/t"
  openssl pkeyutl -verify -pubin -inkey "$d/pk.pem" -rawin -in "$d/t" -sigfile "$d/global" >/dev/null 2>&1 || return 1
  return 0
}
# check SHASUMS256.txt.minisig with whatever is here: minisign, OpenSSL 3, or the Elakyn already installed (update)
verify_sums() { # dir url
  local d="$1" url="$2" r
  [ -n "$SIGN_PUBKEY" ] || return 0
  if ! fetch "$url/SHASUMS256.txt.minisig" "$d/SHASUMS256.txt.minisig" 2>/dev/null; then
    if [ -n "$REQ" ] && [ -n "$SIGNED_SINCE" ] && version_lt "$REQ" "$SIGNED_SINCE"; then
      note "$REQ came out before releases were signed, so only its SHA-256 is checked."; return 0; fi
    die "This release has no signature (SHASUMS256.txt.minisig), so I can't trust its checksums. Nothing was installed."
  fi
  mkdir -p "$d/sigcheck"
  if command -v minisign >/dev/null 2>&1; then
    minisign -Vqm "$d/SHASUMS256.txt" -x "$d/SHASUMS256.txt.minisig" -P "$SIGN_PUBKEY" >/dev/null 2>&1 \
      || die "SHASUMS256.txt isn't signed by Elakyn's release key. The download isn't what was published, so I installed nothing."
    ok "Signed by Elakyn's release key (minisign)"; return 0; fi
  r=0; verify_openssl "$d/SHASUMS256.txt" "$d/SHASUMS256.txt.minisig" "$d/sigcheck" || r=$?
  if [ "$r" = 0 ]; then ok "Signed by Elakyn's release key (OpenSSL)"; return 0; fi
  [ "$r" = 1 ] && die "SHASUMS256.txt isn't signed by Elakyn's release key. The download isn't what was published, so I installed nothing."
  if [ -n "${ELAKYN_VERIFY_BIN:-}" ] && [ -x "$ELAKYN_VERIFY_BIN" ]; then
    "$ELAKYN_VERIFY_BIN" __verify-sig "$d/SHASUMS256.txt" "$d/SHASUMS256.txt.minisig" "$SIGN_PUBKEY" >/dev/null 2>&1 \
      || die "SHASUMS256.txt isn't signed by Elakyn's release key. The download isn't what was published, so I installed nothing."
    ok "Signed by Elakyn's release key (checked by the Elakyn you have)"; return 0; fi
  [ -n "${ELAKYN_REQUIRE_SIGNATURE:-}" ] && die "I can't check the release signature here (no minisign, and no OpenSSL 3). Install minisign, then run this again."
  note "I couldn't check the release signature here (no minisign, and no OpenSSL 3), so only the SHA-256 was checked. Install minisign to check it too."
}

# ---- the swap: a new symlink renamed over the old one (atomic), the previous target kept as elakyn.old
MV_T=""; mv --version 2>/dev/null | grep -q GNU && MV_T="-T"
point_link() { # target
  ln -sfn "$1" "$BIN_DIR/.elakyn.$$"
  mv -f $MV_T "$BIN_DIR/.elakyn.$$" "$LINK"
}
swap_to() { # target
  local prev=""
  if [ -L "$LINK" ]; then prev="$(readlink "$LINK")"
  elif [ -e "$LINK" ]; then mv -f "$LINK" "$BIN_DIR/elakyn.old"; fi   # a plain file someone put here: keep it as .old
  if [ -n "$prev" ] && [ "$prev" != "$1" ]; then ln -sfn "$prev" "$BIN_DIR/.elakyn-old.$$"; mv -f $MV_T "$BIN_DIR/.elakyn-old.$$" "$BIN_DIR/elakyn.old"; fi
  point_link "$1"
  # the link must run; if it doesn't, put the old one back
  if ! "$LINK" --version >/dev/null 2>&1; then
    if [ -n "$prev" ]; then point_link "$prev"; die "The new version didn't start from $LINK, so I put the previous one back."; fi
    die "The new version didn't start from $LINK."
  fi
}
version_of() { # binary → its version, or nothing
  local out; out="$("$1" --version 2>/dev/null | head -n1)" || return 1
  printf '%s' "$out" | awk '$1=="elakyn"{print $2}' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+([-.+][0-9A-Za-z.-]+)?$'
}
write_state() { # version target method
  local now; now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '{\n  "version": "%s",\n  "channel": "%s",\n  "target": "%s",\n  "method": "%s",\n  "at": "%s"\n}\n' "$1" "$CHANNEL" "$2" "$3" "$now" > "$ELAKYN_HOME/install.json.tmp"
  chmod 600 "$ELAKYN_HOME/install.json.tmp"; mv -f "$ELAKYN_HOME/install.json.tmp" "$ELAKYN_HOME/install.json"
}

# ---- ~/.elakyn: owner-only folders and files
skeleton() {
  local d
  for d in "$ELAKYN_HOME" "$BIN_DIR" "$VERSIONS" "$ELAKYN_HOME/sessions" "$ELAKYN_HOME/skills" "$ELAKYN_HOME/logs" "$ELAKYN_HOME/cache"; do
    mkdir -p "$d"; chmod 700 "$d"
  done
  find "$ELAKYN_HOME" -maxdepth 1 -type f \( -name '*.json' -o -name '*.jsonl' \) -exec chmod 600 {} + 2>/dev/null || true
}

# ---- PATH lines: one per file, written once, each guarded so a nested shell doesn't add the folder twice
path_expr() { case "$BIN_DIR" in "$HOME"/*) printf '$HOME/%s' "${BIN_DIR#"$HOME"/}" ;; *) printf '%s' "$BIN_DIR" ;; esac; }
add_line() { # file line
  mkdir -p "$(dirname "$1")"
  if [ -f "$1" ] && grep -qF -- "$2" "$1"; then return 1; fi
  [ -s "$1" ] && [ -n "$(tail -c1 "$1")" ] && printf '\n' >> "$1"
  printf '%s\n' "$2" >> "$1"
}
modify_path() {
  local p line changed="" f z="${ZDOTDIR:-$HOME}" fishdir="${XDG_CONFIG_HOME:-$HOME/.config}/fish" sn="${SHELL:-}"
  sn="${sn##*/}"   # SHELL can be unset when this is run by something other than bash
  p="$(path_expr)"
  line="case \":\$PATH:\" in *\":$p:\"*) ;; *) export PATH=\"$p:\$PATH\" ;; esac $MARK"
  if command -v zsh >/dev/null 2>&1 || [ "$sn" = zsh ] || [ -f "$z/.zshrc" ]; then
    for f in "$z/.zshrc" "$z/.zprofile"; do add_line "$f" "$line" && changed="$changed $(tildify "$f")"; done
  fi
  for f in "$HOME/.bashrc" "$HOME/.profile"; do add_line "$f" "$line" && changed="$changed $(tildify "$f")"; done
  for f in "$HOME/.bash_profile" "$HOME/.bash_login"; do [ -f "$f" ] && add_line "$f" "$line" && changed="$changed $(tildify "$f")"; done
  if command -v fish >/dev/null 2>&1 || [ "$sn" = fish ] || [ -d "$fishdir" ]; then
    add_line "$fishdir/conf.d/elakyn.fish" "contains -- \"$p\" \$PATH; or set -gx PATH \"$p\" \$PATH $MARK" && changed="$changed $(tildify "$fishdir")/conf.d/elakyn.fish"
  fi
  if [ "${GITHUB_ACTIONS:-}" = true ] && [ -n "${GITHUB_PATH:-}" ]; then printf '%s\n' "$BIN_DIR" >> "$GITHUB_PATH"; changed="$changed GITHUB_PATH"; fi
  if [ -n "$changed" ]; then ok "Added $(tildify "$BIN_DIR") to PATH in:$changed"; else ok "PATH lines already in place"; fi
}

# ---- bubblewrap: offered once, on Linux, behind an explicit y/N on the terminal. Never installed silently.
offer_bwrap() {
  [ "$(uname -s)" = Linux ] || return 0
  if command -v bwrap >/dev/null 2>&1; then
    if bwrap --ro-bind / / --dev /dev --die-with-parent true >/dev/null 2>&1; then ok "bubblewrap is here: spools will run fenced"
    else warn "bubblewrap is installed but can't start (user namespaces are off). On Ubuntu 24.04+: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0"; fi
    return 0
  fi
  local sudo="" pm="" cmd=""
  if [ "$(id -u)" -ne 0 ]; then command -v sudo >/dev/null 2>&1 && sudo="sudo "; fi
  if command -v apt-get >/dev/null 2>&1; then pm=apt; cmd="${sudo}apt-get install -y bubblewrap"
  elif command -v dnf >/dev/null 2>&1; then pm=dnf; cmd="${sudo}dnf install -y bubblewrap"
  elif command -v yum >/dev/null 2>&1; then pm=yum; cmd="${sudo}yum install -y bubblewrap"
  elif command -v pacman >/dev/null 2>&1; then pm=pacman; cmd="${sudo}pacman -S --noconfirm bubblewrap"
  elif command -v zypper >/dev/null 2>&1; then pm=zypper; cmd="${sudo}zypper --non-interactive install bubblewrap"
  elif command -v apk >/dev/null 2>&1; then pm=apk; cmd="${sudo}apk add bubblewrap"; fi
  say "Spools run inside bubblewrap, a small sandbox that keeps them in your project and away from your keys."
  note "It isn't installed, and I won't start a spool without it (unless you choose elakyn --unsafe)."
  if [ -z "$cmd" ]; then note "Install bubblewrap with your package manager, then run elakyn doctor."; return 0; fi
  if [ "$(id -u)" -ne 0 ] && [ -z "$sudo" ]; then note "Ask an admin to run: apt/dnf/pacman install bubblewrap"; return 0; fi
  if [ "$INTERACTIVE" = 0 ]; then note "Install it with: $cmd"; return 0; fi
  local ans=""
  printf '  Install it now with %s%s%s? %s[y/N]%s ' "$B" "$cmd" "$R" "$D" "$R" > /dev/tty
  read -r ans < /dev/tty || ans=""
  case "$ans" in y|Y|yes|YES|Yes) ;; *) note "Skipped. When you're ready: $cmd"; return 0 ;; esac
  # apt on a fresh box often has no package lists yet: refresh once and retry (same consent, same package)
  if ! $cmd < /dev/tty; then
    if [ "$pm" = apt ]; then ${sudo}apt-get update -qq < /dev/tty && $cmd < /dev/tty || { warn "That didn't work. Try: $cmd"; return 0; }
    else warn "That didn't work. Try: $cmd"; return 0; fi
  fi
  if command -v bwrap >/dev/null 2>&1 && bwrap --ro-bind / / --dev /dev --die-with-parent true >/dev/null 2>&1; then ok "bubblewrap installed and working"
  else warn "bubblewrap installed, but it can't start here yet. elakyn doctor will say why."; fi
}

old_launcher_hint() {
  local old="$HOME/.local/bin/elakyn"
  if [ -f "$old" ] && grep -q "packages/tui/src/main.ts" "$old" 2>/dev/null; then
    warn "The 0.8 launcher is still at ~/.local/bin/elakyn and may come first on your PATH. Remove it: rm ~/.local/bin/elakyn"
  fi
}

finish() { # version
  if [ "$MODE" = update ]; then return 0; fi
  if [ "$MODIFY_PATH" = 1 ]; then modify_path; else note "Left your shell files alone. Add $(tildify "$BIN_DIR") to PATH yourself."; fi
  old_launcher_hint
  offer_bwrap
  if [ "$INTERACTIVE" = 1 ]; then
    printf '\n'; "$LINK" setup < /dev/tty || note "Setup didn't finish. Run elakyn setup any time."
  else
    note "Next: type elakyn. The first launch sets you up: your name, a brain (a local model first, or your own key), then what Kin may control."
  fi
  case ":$PATH:" in *":$BIN_DIR:"*) ;; *) note "Open a new terminal, or run: export PATH=\"$(path_expr):\$PATH\"" ;; esac
}

# ---- --rollback: back to the version installed before this one
rollback() {
  [ -L "$BIN_DIR/elakyn.old" ] || [ -f "$BIN_DIR/elakyn.old" ] || die "There's no earlier version to roll back to."
  local old cur v
  if [ -L "$BIN_DIR/elakyn.old" ]; then old="$(readlink "$BIN_DIR/elakyn.old")"; else old="$BIN_DIR/elakyn.old"; fi
  v="$(version_of "$old")" || die "The earlier version at $old doesn't run, so I left things as they are."
  cur="$(readlink "$LINK" 2>/dev/null || true)"
  point_link "$old"
  if [ -n "$cur" ]; then ln -sfn "$cur" "$BIN_DIR/.elakyn-old.$$"; mv -f $MV_T "$BIN_DIR/.elakyn-old.$$" "$BIN_DIR/elakyn.old"; fi
  write_state "$v" "$(detect_target)" binary
  say "Rolled back to Elakyn $v. Run this again with --rollback to undo."
}

# ---- --from-source: the old clone-and-run path, kept as a fallback
from_source() {
  command -v git >/dev/null 2>&1 || die "git is needed for --from-source. Install it, then run this again."
  if ! command -v bun >/dev/null 2>&1; then
    say "Installing Bun (bun.sh), which runs Elakyn from source…"
    curl -fsSL https://bun.sh/install | bash
    export PATH="$HOME/.bun/bin:$PATH"
  fi
  local src="${ELAKYN_SRC:-$ELAKYN_HOME/src}" dest="$VERSIONS/source" v
  if [ -d "$src/.git" ]; then say "Updating $src"; git -C "$src" pull --ff-only --quiet
  else say "Cloning into $src"; git clone --depth 1 --quiet "$REPO_URL" "$src"; fi
  ( cd "$src" && bun install --silent )
  mkdir -p "$dest"; chmod 700 "$dest"
  printf '#!/usr/bin/env bash\nexec "%s" "%s/packages/tui/src/main.ts" "$@"\n' "$(command -v bun)" "$src" > "$dest/elakyn.new"
  chmod 700 "$dest/elakyn.new"; mv -f "$dest/elakyn.new" "$dest/elakyn"
  v="$(version_of "$dest/elakyn")" || die "The source checkout didn't start (elakyn --version failed)."
  swap_to "$dest/elakyn"; write_state "$v" source source
  say "Elakyn $v (from source) is installed at $(tildify "$LINK")."
  finish "$v"
}

# ---- the normal path: a prebuilt, checksummed binary
from_release() {
  local target asset url tmp expected actual v dest
  target="$(detect_target)"; asset="elakyn-$target.tar.gz"
  if [ -n "$REQ" ]; then url="$BASE_URL/download/v$REQ"
  elif [ "$CHANNEL" = next ]; then url="$BASE_URL/download/next"
  else url="$BASE_URL/latest/download"; fi
  TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/elakyn-install.XXXXXX")"; tmp="$TMP_DIR"; trap 'rm -rf "${TMP_DIR:-}"' EXIT

  [ -n "$IGNORED_BASE" ] && note "ELAKYN_BASE_URL looks like a model endpoint, so downloads come from GitHub. ELAKYN_RELEASE_URL points the installer elsewhere."
  say "Downloading Elakyn ${REQ:-($CHANNEL)} for $target"
  fetch "$url/SHASUMS256.txt" "$tmp/SHASUMS256.txt" || die "Couldn't download $url/SHASUMS256.txt.${REQ:+ Is $REQ a released version?}"
  verify_sums "$tmp" "$url"
  fetch "$url/$asset" "$tmp/$asset" || die "Couldn't download $url/$asset. There may be no build for $target in this release."
  expected="$(awk -v f="$asset" '$2==f || $2=="*"f {print tolower($1); exit}' "$tmp/SHASUMS256.txt")"
  [ -n "$expected" ] || die "SHASUMS256.txt has no line for $asset, so I can't check it. Nothing was installed."
  actual="$(sha256_of "$tmp/$asset" | tr 'A-F' 'a-f')"
  if [ "$expected" != "$actual" ]; then
    die "Checksum mismatch for $asset: expected $expected, got $actual. The download is damaged or isn't what was published, so I installed nothing."
  fi
  ok "SHA-256 matches SHASUMS256.txt"

  mkdir -p "$tmp/x"; tar -xzf "$tmp/$asset" -C "$tmp/x" elakyn 2>/dev/null || die "$asset doesn't hold an elakyn binary. Nothing was installed."
  chmod 700 "$tmp/x/elakyn"
  v="$(version_of "$tmp/x/elakyn")" || die "The downloaded binary didn't run (elakyn --version failed on this machine). Nothing was installed."
  if [ -n "$REQ" ] && [ "$v" != "$REQ" ]; then die "Asked for $REQ but the binary says $v. Nothing was installed."; fi
  ok "elakyn --version says $v"

  skeleton
  dest="$VERSIONS/$v"
  if [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$dest/elakyn" ] && cmp -s "$tmp/x/elakyn" "$dest/elakyn"; then
    ok "Already on $v"
  else
    mkdir -p "$dest"; chmod 700 "$dest"
    mv -f "$tmp/x/elakyn" "$dest/elakyn.new"; mv -f "$dest/elakyn.new" "$dest/elakyn"
    swap_to "$dest/elakyn"
    ok "Installed to $(tildify "$dest"), linked from $(tildify "$LINK")"
  fi
  write_state "$v" "$target" binary
  say "Elakyn $v is ready."
  finish "$v"
}

case "$MODE" in
  print-target) detect_target; printf '\n' ;;
  rollback) rollback ;;
  *) if [ "$FROM_SOURCE" = 1 ]; then skeleton; from_source; else from_release; fi ;;
esac
