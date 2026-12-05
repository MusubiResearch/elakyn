<p align="center"><img src="docs/img/banner.png" alt="Elakyn" width="100%"></p>

# Elakyn ◆

<p align="center">
  <a href="docs/architecture.md"><img src="https://img.shields.io/badge/Docs-architecture%20%C2%B7%20config%20%C2%B7%20security-D8432F?style=for-the-badge" alt="Docs"></a>
  <a href="https://github.com/MusubiResearch/elakyn/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/MusubiResearch/elakyn/ci.yml?style=for-the-badge&label=CI" alt="CI"></a>
  <a href="https://github.com/MusubiResearch/elakyn/releases"><img src="https://img.shields.io/badge/Release-v0.9.0%20preview-ECE9E3?style=for-the-badge" alt="Release"></a>
  <a href="https://research.vektraindustries.com"><img src="https://img.shields.io/badge/Built%20by-Musubi%20Research-10132B?style=for-the-badge" alt="Built by Musubi Research"></a>
</p>

**The harness that runs your harnesses, built by [Musubi Research](https://research.vektraindustries.com).** Elakyn (EL-uh-kin) gives you one calm terminal with one companion in it: **Kin**. Kin runs the coding agents you already use, such as OpenCode, Hermes and OpenClaw, as *spools*. She fences each one in an OS sandbox, asks you before anything risky, and keeps one memory across all of them. She learns how you work, proposes changes to herself, and waits for your OK.

Use any model you want: 300+ providers from [models.dev](https://models.dev), your own endpoint, or a local runtime like Ollama. Switch with `/models`, with no lock-in.

<table>
<tr><td><b>Agents as spools</b></td><td>Run full coding agents headless over the <a href="https://agentclientprotocol.com">Agent Client Protocol</a>. OpenCode is live, Hermes is next, and every spool answers to the same Gate.</td></tr>
<tr><td><b>Fenced first</b></td><td>Each spool runs inside bubblewrap (Linux) or Seatbelt (macOS), and won't start without one unless you say so. Your keys, SSH folder and <code>~/.elakyn</code> are hidden, and <code>.git/hooks</code> is read-only.</td></tr>
<tr><td><b>Asked, not assumed</b></td><td>Commands, edits and network use go through Kin's Gate, with the exact command or diff on the card. "Always" is offered only for plain commands, one project at a time.</td></tr>
<tr><td><b>One memory</b></td><td>Intake is automatic and tagged by spool, and contradictions come to you. Dream and Reflect tidy it while you're away. They never interrupt, send or spend.</td></tr>
<tr><td><b>A real terminal app</b></td><td>Multiline composer, <code>/</code> and <code>@</code> menus, streaming markdown, inline diffs, approval cards, a plan strip, and esc to stop.</td></tr>
<tr><td><b>Parallel threads</b></td><td>Run threads side by side. Sessions save as you go, and you can resume, fork, rename, search or export them. A dashboard (<code>ctrl+\</code>) shows everything at once: pin, search, and answer approvals right there.</td></tr>
<tr><td><b>Your keys stay yours</b></td><td>Keys go into the system keychain through a hidden field and are bound to their provider's host. They never go in argv, chat, the journal or a spool's environment.</td></tr>
</table>

<p align="center"><img src="docs/img/working.png" alt="Kin working in the Elakyn terminal" width="90%"></p>

> **Status: v0.9 "Threaded" preview.** It installs as one checked binary and works end to end with OpenCode on Linux. Expect rough edges and breaking changes.

---

## Quick Install

### Linux, macOS, WSL2

```bash
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash
```

The installer picks the build for your machine, checks its SHA-256 against the release's `SHASUMS256.txt`, and installs it to `~/.elakyn`. It needs no Bun, Node or git. It adds `~/.elakyn/bin` to your PATH, offers to install `bubblewrap` on Linux (one y/N, never silent), then runs `elakyn setup`. Pin a version with `bash -s 0.9.0`, or see **[docs/install.md](docs/install.md)** for every option.

### From source

```bash
git clone https://github.com/MusubiResearch/elakyn && cd elakyn
bun install
npm test        # Kin core (Node 22) and the terminal app
npm run tui     # open Elakyn
```

---

## Getting Started

```bash
elakyn                  # open Kin in this folder
elakyn -c               # continue the last thread here
elakyn --resume         # pick a saved thread
elakyn dashboard        # every thread at a glance
elakyn auth login       # connect a model provider
elakyn models           # list the models you can use
elakyn setup            # name, provider, fence and agents, again any time
elakyn doctor           # is everything healthy? (--json for scripts)
elakyn spool add opencode   # install an agent with its own installer, after you say yes
elakyn update           # newest on your channel (stable or next)
elakyn --help           # everything else
```

Inside, `/connect` adds a provider, `/status` shows what's working and what Kin is built on, `/sandbox` shows or changes the fence, and `ctrl+p` opens everything else.

📖 **[Install →](docs/install.md)** · **[Configuration →](docs/configuration.md)** · **[Architecture →](docs/architecture.md)** · **[Security model →](docs/security-model.md)** · **[Roadmap →](docs/roadmap.md)**

<p align="center"><img src="docs/img/dashboard.png" alt="The thread dashboard" width="45%"> <img src="docs/img/home.png" alt="First launch" width="45%"></p>

---

## Why

Every coding agent ships its own permissions, its own memory and its own habits. Elakyn sits one level up. You talk to Kin, and she picks the spool, holds the keys, decides what each one may touch, and remembers across all of them. Read who she is in [SOUL.md](SOUL.md).

## Anatomy

| Part | What it is |
|---|---|
| `packages/kin` | Kin's core in TypeScript: loop, Gate, threads, memory, spool adapters, sandbox |
| `packages/tui` | The terminal app on [OpenTUI](https://github.com/anomalyco/opentui) |
| `crates/elakyn-core` | The Rust skeleton: journal, effect broker, memory intake. The napi-rs bridge is planned |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Coding agents working on this repo should read [AGENTS.md](AGENTS.md) first.

## Security

Elakyn runs other agents on your machine, so safety is the product. To report a problem privately, see [SECURITY.md](SECURITY.md).

## About the name

<p align="center"><img src="docs/img/musubi.png" alt="Musubi Research" width="140">&nbsp;&nbsp;<img src="docs/img/kin.png" alt="Kin" width="140"></p>

Musubi (結び) means a knot. In Shinto, musubi is the force that brings things into being and binds them together. Elakyn ties many agents into one pattern that stays yours, so it fits. Kin wears it too: the red cord on her obi is tied in an awaji knot, the kind used for bonds meant to last. Musubi Research is the open research lab of Vektra Industries.

## Trust and credits

You talk to one assistant, Kin, but she isn't hiding what she runs on. Her tools come from open-source agents, and you can always see which:

- **Folder trust.** Before Kin's tools start in a folder you haven't trusted, her Gate asks once: Allow once (this launch), Always (remembered in `~/.elakyn/trusted.json`, Kin's own state, never an agent's), or Deny (chat keeps working, with no tools, and no agent process starts). If files that make tools run code on their own appear there later, she asks again. `/trust revoke` in the app or `elakyn trust --revoke` in a shell forgets it.
- **Built on.** `/status` lists each open-source part with its licence, its installed version (for an editable Hermes install, the source commit), its source link, what it gives Kin and whether it's running: today [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT) for file editing, project search, commands and web search; [OpenCode](https://github.com/sst/opencode) (MIT), installable but not yet driven as a part of Kin; and the fence, [bubblewrap](https://github.com/containers/bubblewrap) (LGPL-2.0-or-later) or macOS Seatbelt. Every value is read live from the install or the running part. `/status details` lists the actual tools behind each ability (`write_file`, `patch`, `terminal`...) and whether each was kept as it is or adapted with Kin's rules on top, per [the audit](docs/research/organ-audit-hermes.md).
- **Per step.** Expand a tool row (`ctrl+o`) to see which part ran it, from the journal entry the call left: for example `via Hermes Agent, fenced (bwrap), 0.6s · journal #42`. Folded rows stay one clean line.

Hermes Agent and the other agents aren't bundled: Kin uses them from your own install. Elakyn's own code was written from scratch; we also studied the public code and docs of OpenClaw, pi, Goose, Codex CLI and Grok Build for ideas, and copied no code. [NOTICE](NOTICE) has the full credits. Thank you to all of them.

---

By **[Musubi Research](https://github.com/MusubiResearch)**. Humans stay in command.
