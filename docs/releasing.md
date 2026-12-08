# Releasing Elakyn

A release never starts from a tag push. This follows the shape Nous Research uses for Hermes Agent, sized to what
Elakyn ships: nine binaries and their checksums, which `install.sh` and `/update` read from the latest GitHub Release.

```sh
bun scripts/release.ts release --bump minor          # or --bump patch, --bump major, --version X.Y.Z
bun scripts/release.ts release --bump minor --dry-run
bun scripts/release.ts abandon --version X.Y.Z       # clear an attempt that didn't publish
```

## What happens

1. **`scripts/release.ts`** (on your machine, from a clean `main` that matches `origin`): refuses if the CHANGELOG's
   Unreleased section is empty or `vX.Y.Z` already exists, runs `scripts/bump-version.ts` (every version string, the
   README badge, and the CHANGELOG heading), runs `npm test`, commits `release: vX.Y.Z`, pushes `main`, pushes an
   annotated claim tag `rc.N-vX.Y.Z`, and starts `release.yml` on it with `gh workflow run`.
2. **`admit`** (`scripts/release-check.sh`): the claim is annotated, on `main`, and the code it points at says
   `X.Y.Z` in every place; `vX.Y.Z` isn't taken; the CHANGELOG has notes for it.
3. **`ci`**: the whole of `ci.yml` on the claimed commit (not main's tip; a dispatch's own commit is main's tip).
4. **`build`**: every target on a runner that can run it (Linux x64 and arm64, macOS arm64 and Intel), each binary
   run with `--version`, `help` and `doctor` before it's packed; musl builds run in Alpine.
5. **`install`**: the real `install.sh` against those tarballs, laid out like a GitHub release, on all four runners,
   then the installed `elakyn --version` must say `X.Y.Z`.
6. **`publish`**: only after all of the above. Exactly nine builds, fresh `SHASUMS256.txt`, a draft `vX.Y.Z` on the
   claimed commit with the CHANGELOG section as notes, then published as latest, then a check that GitHub's latest is
   `vX.Y.Z`. That's the moment `/update` offers it.

If anything fails, nothing is published. Fix it, then run `release.ts release --version X.Y.Z` again for claim
`rc.N+1`, or `abandon` it.

## Rules

- Don't tag `vX.Y.Z` or publish a release by hand; `publish` makes both. A tag ahead of `VERSION` makes `/update`
  offer an update forever, and `packages/tui/test/version-agree.test.ts` fails CI if any version string drifts.
- Versions are never reused.
- Jobs get `contents: read`; only `publish` gets `contents: write`, through the workflow's own `GITHUB_TOKEN`.
  No personal token is stored in the repo's secrets.
- Pushing changes under `.github/workflows/` needs a token with the Workflows permission.
