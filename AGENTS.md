# Notes for coding agents working on this repo

Read `docs/handoff.md` for the architecture map and the invariants, and `docs/known-issues.md` before chasing a bug.

## Layout
- `packages/kin`: Kin's core (TypeScript, Node 22, no runtime deps). Tests: `npm --prefix packages/kin test`.
- `packages/tui`: the terminal app (Bun 1.3+, OpenTUI). Tests: `cd packages/tui && bun test`.
- `crates/elakyn-core`: the Rust skeleton. `cargo test`.
- `npm test` at the root runs both TypeScript suites.
- `scripts/install.sh` is the public installer (tested in `packages/tui/test/v09-install.test.ts`). `scripts/build-release.sh` builds the release binaries into `dist/`.

## Rules
- Run the tests before you say a change is done. The sandbox suite needs `bwrap` on Linux.
- Keep `packages/kin` dependency-free. Ask before adding any package anywhere.
- Never weaken `safety.ts`, `trust.ts`, `sandbox.ts` or the Gate to make a test pass. Fix the test or ask.
- Keys never go in argv, logs, fixtures or snapshots. Split fake secret strings in tests so scanners stay quiet.
- Copy code only from MIT, Apache-2.0, BSD or ISC sources, and credit them. When in doubt, write it fresh.
- Write UI text the way Kin talks (see `SOUL.md`): short, plain, no jargon.
- Small commits, one idea each. Update `CHANGELOG.md` for anything a user would notice.
