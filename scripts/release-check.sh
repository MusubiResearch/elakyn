#!/usr/bin/env bash
# Admit a release claim: is this tag a real, annotated rc.N-vX.Y.Z on main, and does the code it points at say the
# same version everywhere? Used by .github/workflows/release.yml (the admit job) and runnable by hand.
#   scripts/release-check.sh rc.1-v0.12.0        prints "version=0.12.0" and "commit=<sha>" on success
# Needs a clone with tags and origin/main fetched. Exits non-zero with a reason on the first problem.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${1:-}"; MAIN="${RELEASE_MAIN:-origin/main}"
fail() { echo "release-check: $*" >&2; exit 1; }
[[ "$TAG" =~ ^rc\.([0-9]+)-v([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?)$ ]] || fail "'$TAG' isn't a claim tag (rc.N-vX.Y.Z)"
v="${BASH_REMATCH[2]}"
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || fail "tag $TAG isn't here (fetch tags first)"
[ "$(git cat-file -t "refs/tags/$TAG")" = tag ] || fail "$TAG is a lightweight tag; claims are annotated (scripts/release.ts makes them)"
c="$(git rev-parse "refs/tags/$TAG^{commit}")"
git merge-base --is-ancestor "$c" "$MAIN" || fail "$TAG points at $c, which isn't on $MAIN"
at() { git show "$c:$1"; }
code="$(at packages/tui/src/version.ts | sed -n 's/.*VERSION = "\(.*\)".*/\1/p')"
[ "$code" = "$v" ] || fail "$TAG says $v but the code at $c says VERSION $code (run scripts/bump-version.ts)"
for f in package.json packages/kin/package.json packages/tui/package.json; do
  pv="$(at "$f" | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -n1)"
  [ "$pv" = "$v" ] || fail "$f says $pv, not $v"
done
at packages/kin/src/spools/acp.ts | grep -q "version: \"$v\"" || fail "packages/kin/src/spools/acp.ts doesn't say $v"
at README.md | grep -q "Release-v$v" || fail "README badge doesn't say v$v"
at CHANGELOG.md | grep -q "^## $v " || fail "CHANGELOG.md has no '## $v' section"
if git rev-parse -q --verify "refs/tags/v$v" >/dev/null; then fail "v$v is already tagged; versions are never reused"; fi
echo "version=$v"; echo "commit=$c"
