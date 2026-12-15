# 0001. Install only through curl

Status: Accepted

## Context

Elakyn runs other agents on your machine and holds your keys, so how it gets onto the machine matters. Every extra channel (npm, Homebrew, distro packages) is another build to sign, test and keep in step, and another place a stale or tampered copy can come from.

## Decision

There is one supported way in: `curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash`. The installer downloads a release from GitHub Releases, checks that `SHASUMS256.txt` is signed by Elakyn's release key, then checks the SHA-256, and installs nothing if either fails. Building from source is for contributors. Releases are cut only by `scripts/release.ts` and `release.yml`, and a version number is never reused (see [releasing.md](../releasing.md)).

## Consequences

- One path to test (`packages/tui/test/v09-install.test.ts`, `signed-install.test.ts`) and one to fix when it breaks.
- No package-manager convenience for now. An npm release is on the roadmap's "Later" list and would need a new record.
- The hosted `install.sh` must match the repo's. Today it lags and has no deploy workflow (see [known issues](../known-issues.md)).
