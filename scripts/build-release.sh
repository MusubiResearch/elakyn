#!/usr/bin/env bash
# Build Elakyn's release binaries: one `bun build --compile` per target, each packed as dist/elakyn-<target>.tar.gz,
# plus dist/SHASUMS256.txt (what install.sh checks every download against).
#
#   scripts/build-release.sh                    every target
#   scripts/build-release.sh linux-x64 linux-arm64
#   ELAKYN_BUILD_SKIP_RUN=1 scripts/build-release.sh   don't run the binaries that match this machine
#
# Needs Bun (1.3.14+; built and tested with 1.4.5). Cross-compiling downloads each target's Bun runtime once.
# A tarball holds `elakyn` (OpenTUI's native library is embedded in it) and THIRD_PARTY/ (licences of what's embedded).
# Binaries for this machine's OS and arch are run before they're packed: --version, help, and doctor --json.
set -euo pipefail
cd "$(dirname "$0")/.."
ALL="darwin-arm64 darwin-x64 darwin-x64-baseline linux-x64 linux-x64-baseline linux-x64-musl linux-x64-musl-baseline linux-arm64 linux-arm64-musl"
TARGETS="${*:-$ALL}"
command -v bun >/dev/null 2>&1 || { [ -x "$HOME/.bun/bin/bun" ] && export PATH="$HOME/.bun/bin:$PATH"; }
command -v bun >/dev/null 2>&1 || { echo "build-release: Bun is needed (https://bun.sh)" >&2; exit 1; }
VERSION="$(bun -e 'console.log((await import("./packages/tui/src/version.ts")).VERSION)')"
say() { printf '\033[38;2;216;67;47m◆\033[0m %s\n' "$*"; }

# OpenTUI's native packages for every OS/CPU (musl ones are fetched by build-release.ts; bun install skips them)
bun install --frozen-lockfile --os='*' --cpu='*' >/dev/null

host_os="$(uname -s | tr '[:upper:]' '[:lower:]')"; case "$(uname -m)" in x86_64|amd64) host_arch=x64 ;; aarch64|arm64) host_arch=arm64 ;; *) host_arch="$(uname -m)" ;; esac
host_musl=""; ldd --version 2>&1 | grep -qi musl && host_musl=1
sha() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

mkdir -p dist/stage
say "Elakyn $VERSION: building $(echo "$TARGETS" | wc -w | tr -d ' ') target(s)"
for t in $TARGETS; do
  stage="dist/stage/$t"; rm -rf "$stage"; mkdir -p "$stage"
  start=$(date +%s)
  bun scripts/build-release.ts "$t" "$stage/elakyn"
  chmod 755 "$stage/elakyn"
  os="${t%%-*}"; rest="${t#*-}"; arch="${rest%%-*}"
  # run what this machine can run (the right OS, CPU and libc); a baseline build runs anywhere its normal build does
  t_musl=""; [[ "$t" == *musl* ]] && t_musl=1
  if [ -z "${ELAKYN_BUILD_SKIP_RUN:-}" ] && [ "$os" = "$host_os" ] && [ "$arch" = "$host_arch" ] && [ "$t_musl" = "$host_musl" ]; then
    got="$("$stage/elakyn" --version)"; [ "$got" = "elakyn $VERSION" ] || { echo "build-release: $t --version said: $got" >&2; exit 1; }
    "$stage/elakyn" help >/dev/null
    ELAKYN_HOME="$(mktemp -d)" "$stage/elakyn" doctor --json --no-escape-test >/dev/null || true   # exits 1 where there's no sandbox; it must still run
    # the relay and bridge Kin starts inside a fence come from the binary itself (there are no .ts files beside it)
    for k in __relay __bridge; do rc=0; "$stage/elakyn" "$k" >/dev/null 2>&1 || rc=$?
      [ "$rc" = 2 ] || { echo "build-release: $t: elakyn $k answered $rc, not its usage (2)" >&2; exit 1; }; done
    ran=" · ran --version, help, doctor, __relay, __bridge"
  else ran=" · not run here (cross-compiled)"; fi
  tar --version 2>/dev/null | grep -q GNU && own=(--owner=0 --group=0 --numeric-owner) || own=()
  tar ${own[@]+"${own[@]}"} -cf - -C "$stage" elakyn THIRD_PARTY | gzip -9n > "dist/elakyn-$t.tar.gz"
  say "$t: $(du -h "$stage/elakyn" | cut -f1) binary, $(du -h "dist/elakyn-$t.tar.gz" | cut -f1) packed, $(( $(date +%s) - start ))s$ran"
done

( cd dist && sha elakyn-*.tar.gz > SHASUMS256.txt )
say "dist/SHASUMS256.txt"; sed 's/^/  /' dist/SHASUMS256.txt
