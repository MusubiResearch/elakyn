# Elakyn (v0.7)

Open-source, self-adapting harness of harnesses. Character: Kin. By Vektra Research.
Built from scratch. Hermes, OpenClaw, OpenCode, pi, Codex, Goose and I.L.O. are references only.

## Anatomy
- `crates/elakyn-core` (Rust): skeleton and sealed memory core. Journal, effect broker, memory intake scan.
- `packages/kin` (TypeScript): living tissue. Her loop, threads, spool adapters.
- `packages/tui` (TypeScript, OpenTUI on Bun): the terminal app.
- Bridge: napi-rs (planned). Until it compiles, `kin` runs on `DevCore`, a TypeScript stand-in with the same contract.

## Run the tests
- `cd packages/kin && npm test` (Node 22; the sandbox tests need bubblewrap on Linux)
- `cd packages/tui && bun test`

## Security
Every spool runs inside an OS sandbox (bubblewrap on Linux, Seatbelt on macOS) and behind Kin's Gate. Report problems privately: see SECURITY.md.

## Status
Private preview. Not published. Licence pending (Apache-2.0 recommended), so no LICENSE file yet: all rights reserved until it is chosen.
