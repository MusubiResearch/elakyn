<p align="center"><img src="docs/img/banner.png" alt="Elakyn: the harness that runs your harnesses" width="100%"></p>

<p align="center">
  <a href="https://github.com/VektraResearch/elakyn/actions/workflows/ci.yml"><img src="https://github.com/VektraResearch/elakyn/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/version-0.7.0--preview-D8432F" alt="version">
  <img src="https://img.shields.io/badge/node-22-ECE9E3" alt="node 22">
  <img src="https://img.shields.io/badge/bun-1.3%2B-ECE9E3" alt="bun 1.3+">
  <img src="https://img.shields.io/badge/sandbox-bwrap%20%7C%20seatbelt-0B0B0D" alt="sandbox">
</p>

<p align="center"><a href="docs/architecture.md">Architecture</a> · <a href="docs/configuration.md">Configuration</a> · <a href="docs/security-model.md">Security model</a> · <a href="docs/roadmap.md">Roadmap</a> · <a href="CHANGELOG.md">Changelog</a></p>

Elakyn (EL-uh-kin) gives you one calm terminal, and one companion in it: **Kin**. Kin runs the coding agents you already use, such as OpenCode (first), Hermes and OpenClaw, as *spools*. Every spool is fenced by an OS sandbox, every risky step is asked through Kin's Gate, and every effect is journaled. Kin remembers how you work, proposes changes to herself, and waits for your OK.

<p align="center"><img src="docs/img/working.png" alt="Kin working in the Elakyn terminal" width="90%"></p>

> **Status: v0.7 preview.** It works end to end with OpenCode on Linux. Expect rough edges and breaking changes.

## Why

Every coding agent ships its own permissions, its own memory and its own way of doing things. Elakyn sits one level up. You talk to Kin, and she picks the spool, holds the keys, decides what each one may touch, and keeps one memory across all of them.

## What's in v0.7

- **Kin's loop:** threads that run side by side, saved sessions (resume, fork, rename, search) and a dashboard of every thread.
- **Spools over ACP:** OpenCode is live through the Agent Client Protocol. Hermes is next.
- **Providers:** `/connect` and `/models` work with any of 300+ providers on models.dev, plus local runtimes (Ollama, LM Studio). Keys go into the system keychain through a hidden field. They never go in argv or chat.
- **The Gate:** commands, edits and network use are asked first. Grants are scoped to the project, and "always" is offered only for plain commands.
- **OS sandbox:** bubblewrap on Linux and Seatbelt on macOS. Modes are `workspace` (default), `read-only`, `strict` and `off`. Secrets are hidden from spools, and the repo's `.git/hooks` and config are read-only.
- **Folder trust:** a repo's own config can't run code until you trust the folder.
- **Memory:** intake is automatic and tagged by spool, and contradictions come to you. Dream and Reflect run when idle. They never interrupt, never send anything and never spend.

<p align="center"><img src="docs/img/dashboard.png" alt="The thread dashboard" width="45%"> <img src="docs/img/home.png" alt="First launch" width="45%"></p>

## Try it

Elakyn isn't on npm yet. From a clone:

```sh
git clone https://github.com/VektraResearch/elakyn && cd elakyn
bun install          # Bun 1.3+
npm test             # Kin core (Node 22) and the terminal app
npm run tui          # open Elakyn
```

On Linux, install `bubblewrap` so spools run fenced. For the OpenCode spool, put `opencode` on your PATH.

Inside, `/connect` adds a model provider, `/opencode` starts the OpenCode spool, `/sandbox` shows or changes the fence, and `ctrl+p` opens everything else.

## Anatomy

| Part | What it is |
|---|---|
| `packages/kin` | Kin's core in TypeScript: loop, Gate, threads, memory, spool adapters, sandbox |
| `packages/tui` | The terminal app on [OpenTUI](https://github.com/anomalyco/opentui) |
| `crates/elakyn-core` | The Rust skeleton: journal, effect broker, memory intake. The napi-rs bridge is planned |

## Security

Elakyn runs other agents on your machine, so safety is the product. To report a problem privately, see [SECURITY.md](SECURITY.md).

## Credits

Built from scratch. We studied the public code and docs of OpenCode, Hermes Agent, OpenClaw, pi, Goose, Codex CLI and Grok Build (all MIT or Apache-2.0) for ideas, and copied no code. Thank you to all of them.

---

By **[Vektra Research](https://github.com/VektraResearch)**. Humans stay in command.
