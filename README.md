<p align="center"><img src="docs/img/banner.png" alt="Elakyn" width="100%"></p>

# Elakyn ◆

<p align="center">
  <a href="docs/architecture.md"><img src="https://img.shields.io/badge/Docs-architecture%20%C2%B7%20config%20%C2%B7%20security-D8432F?style=for-the-badge" alt="Docs"></a>
  <a href="https://github.com/MusubiResearch/elakyn/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/MusubiResearch/elakyn/ci.yml?style=for-the-badge&label=CI" alt="CI"></a>
  <a href="https://github.com/MusubiResearch/elakyn/releases"><img src="https://img.shields.io/badge/Release-v0.13.0-ECE9E3?style=for-the-badge" alt="Release"></a>
  <a href="https://musubiresearch.com"><img src="https://img.shields.io/badge/Built%20by-Musubi%20Research-10132B?style=for-the-badge" alt="Built by Musubi Research"></a>
</p>

**One assistant. One body. Built by [Musubi Research](https://musubiresearch.com).**

Elakyn (EL-uh-kin) is a terminal coding environment with a single assistant, **Kin**. You talk to Kin and grant permissions to Kin alone. Underneath, Kin drives open-source agents as her organs (Hermes Agent and OpenCode today, plus any MCP servers you add) and calls their tools through one Gate inside an OS-level sandbox. Every step is visible: `/status` reports what is working and what each ability is built on, and each tool call shows which part ran it.

Bring your own model: any OpenAI-compatible or Anthropic API key, or a free or local model such as Ollama. No account is required, and there is no lock-in.

<p align="center"><img src="docs/img/hero.png" alt="Kin in the Elakyn terminal: tool rows, a settled approval, and an approval card showing the exact diff" width="100%"></p>

> **Status: v0.13.0 (pre-1.0).** Kin drives sandboxed Hermes, OpenCode and MCP organs end to end. Interfaces may change between minor releases; see the [CHANGELOG](CHANGELOG.md).

<table>
<tr><td><b>One body</b></td><td>Kin routes each tool call by ability: edit, search, shell, web. Hermes Agent (MIT) does the work today, fenced and loop-free, and keeps 4 of its 60 tools, adapts 4 and drops 52. There are no per-agent commands to learn.</td></tr>
<tr><td><b>Fenced first</b></td><td>Organs run inside bubblewrap (Linux) or Seatbelt (macOS) with no network. Your keys, SSH folder, <code>~/.elakyn</code> and agent auth files are hidden. A new folder asks for trust before any tool starts.</td></tr>
<tr><td><b>Asked, not assumed</b></td><td>Commands, edits and network use go through Kin's Gate, with the exact command or diff on the card. "Always" is offered only for plain commands, one project at a time.</td></tr>
<tr><td><b>One memory</b></td><td>Intake is automatic, every note says who wrote it, and contradictions come to you. While you're away, Kin tidies it on her own: after a quarter hour idle she tidies, after an hour she Reflects, and after six she Dreams.</td></tr>
<tr><td><b>A real terminal app</b></td><td>Multiline composer, <code>/</code> and <code>@</code> menus, streaming markdown, folding tool rows, approval cards that show the exact diff, and esc to stop.</td></tr>
<tr><td><b>Parallel threads</b></td><td>Run threads side by side. Sessions save as you go, and you can resume, fork, rename, search or export them. The sidebar shows each agent and what it's doing right now, and <code>/agents</code> opens a live read-only view of one. A dashboard (<code>ctrl+\</code>) shows everything at once: pin, search, and answer approvals right there.</td></tr>
<tr><td><b>Your keys stay yours</b></td><td>Keys stay with Kin, bound to their provider's host. Web search goes through a relay where Kin adds the key, so organs never see it. Keys never appear in argv, chat, the journal or an organ's environment.</td></tr>
<tr><td><b>Rewind</b></td><td>Kin snapshots the project before each turn. <code>/rewind &lt;n&gt;</code> restores files and conversation to before turn n, and <code>/rewind undo</code> reverses it. It never runs git in your repository.</td></tr>
<tr><td><b>Signed releases</b></td><td>Every release publishes a minisign-signed <code>SHASUMS256.txt</code>. The installer and <code>elakyn update</code> verify the signature and checksum before installing anything.</td></tr>
<tr><td><b>Open about its parts</b></td><td><code>/status</code> shows each ability as ok, warn or down with a fix, plus a <b>Built on</b> list with every open-source part's licence, version and source, read live.</td></tr>
</table>

---

## Quick Install

### Linux, macOS, WSL2

```bash
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash
```

The installer picks the build for your machine, checks that the release's `SHASUMS256.txt` is signed by Elakyn's release key (minisign), checks the download's SHA-256 against it, and installs it to `~/.elakyn`. If either check fails, nothing is installed. It needs no Bun, Node or git. It adds `~/.elakyn/bin` to your PATH, offers to install `bubblewrap` on Linux (one y/N, never silent), then runs `elakyn setup`. Pin a version with `bash -s 0.10.0`, or see **[docs/install.md](docs/install.md)** for every option. This is the one way to install for now: no npm, Homebrew or AUR packages.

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
elakyn spool add hermes     # install an organ with its own installer, after you say yes
elakyn update           # newest signed release on your channel (stable or next)
elakyn --help           # everything else
```

<p align="center"><img src="docs/img/home.png" alt="The Elakyn launch screen" width="49%"> <img src="docs/img/dashboard.png" alt="The thread dashboard" width="49%"></p>

---

## In the app

Type `/` for the command menu or `ctrl+p` for everything. The ones you'll reach for most:

| Command | What it does |
|---|---|
| `/connect [provider]` | Add a model provider. The key goes in a hidden field, then your keychain, never into chat |
| `/models`, `/model [name]` | Pick the model Kin thinks with |
| `/status`, `/status details` | What's working, by ability, and the open-source parts Kin is built on. `details` adds the tools behind each ability |
| `/sandbox [workspace\|read-only\|strict\|off]` | Show or change the fence. Turning it off asks first |
| `/rewind`, `/rewind <n>`, `/rewind undo` | List the turns, put files and talk back to before turn n, or undo that. It never runs git |
| `/goal <objective>` | Keep working toward an objective until it's verifiably done (`/goal status`, `pause`, `resume`, `clear`) |
| `/web [tavily\|searxng <url>\|off]` | How Kin searches the web |
| `/trust [revoke]` | This folder's trust: see it, be asked again, or forget it |
| `/agents`, `/agent <name>` | Who's working on what, and a live read-only view of one agent at work |
| `/accounts` | Each agent's accounts: which one it uses. Switch one or add another; keys go to your keychain |
| `/mcp` | MCP servers: up or down, their tools, and the route a call takes |
| `/new <name>`, `/fork`, `/rename`, `/resume`, `/dashboard` | Threads and sessions |
| `/grants`, `/revoke` | See and take back standing permissions |
| `/update`, `/quit` | Is there a newer Elakyn; check the journal, then exit |

| Key | What it does |
|---|---|
| `ctrl+p` | Palette: commands, threads, models and themes |
| `ctrl+\` | Dashboard: every thread at once. Pin, search, reply, and answer approvals there |
| `ctrl+o` | Unfold every tool row and long diff. An open row says which part ran it |
| `ctrl+r` | Resume a saved session: pick one from the list (it doesn't search your history) |
| `ctrl+b` | Show or hide the sidebar |
| `@` | Attach a file (`@path#20-45` sends just those lines) |
| `esc` | Stop Kin mid-reply; what she said so far stays |
| `enter` while she works | Queue your message; it sends when she's done |
| `o` `a` `d` | On an approval card: allow once, always, or deny (or `←` `→` and `enter`) |

<p align="center"><img src="docs/img/rewind.png" alt="/rewind listing the turns of a thread" width="49%"> <img src="docs/img/status.png" alt="/status with the Built on section" width="49%"></p>

<p align="center"><img src="docs/img/accounts.png" alt="/accounts: each agent's accounts, the active one marked, keys shown only by their last four characters" width="80%"></p>

Every command, key, environment variable and file is in **[docs/configuration.md](docs/configuration.md)**.

---

## Documentation

| Section | What's covered |
|---|---|
| [Install](docs/install.md) | The curl installer, its options and builds, the fence it sets up first, uninstalling |
| [Configuration](docs/configuration.md) | Slash commands, dashboard keys, the CLI, environment variables, the files in `~/.elakyn` |
| [Architecture](docs/architecture.md) | Kin, her organs and the Gate: the parts, what happens in a turn, the principles |
| [Security model](docs/security-model.md) | The layers of the fence, what isn't done yet, helper levels and wild mode |
| [What Elakyn sends](docs/privacy.md) | Every network call Elakyn makes, when, and how to turn it off. No telemetry |
| [Roadmap](docs/roadmap.md) | The plan: phases P1–P4 with sizes and what "done" means, and the prior art |
| [Picking up the work](docs/handoff.md) | Architecture map, the rules that must not break, live testing with Ollama, how to claim an item |
| [Known issues](docs/known-issues.md) | Rough edges we know about, and which roadmap item fixes each |
| [Decisions](docs/decisions/README.md) | Short records of design decisions, and the ones still open |
| [Releasing](docs/releasing.md) | How a signed release is cut (maintainers) |
| [Hermes organ audit](docs/research/organ-audit-hermes.md) | All 60 of Hermes Agent's tools, sorted into keep, adapt or drop, with the reasons |
| [How installers work](docs/research-installers.md) | What we learned from the Hermes Agent, OpenCode and Grok Build installers |

---

## Why

Every coding agent ships its own permissions, its own memory and its own habits. Elakyn sits one level up. You talk to Kin, and she picks the right organ for each step, holds the keys, decides what each one may touch, and keeps one memory across all of them. Read who she is in [SOUL.md](SOUL.md).

## Anatomy

| Part | What it is |
|---|---|
| `packages/kin` | Kin's core in TypeScript: loop, Gate, threads, memory, spool adapters, sandbox |
| `packages/tui` | The terminal app on [OpenTUI](https://github.com/anomalyco/opentui) |
| `crates/elakyn-core` | The Rust skeleton: journal, effect broker, memory intake. The napi-rs bridge is planned |

## Roadmap & contributing

The plan is public. [docs/roadmap.md](docs/roadmap.md) lists what's left, phase by phase, with an effort size and a "done when" line for each item. [docs/handoff.md](docs/handoff.md) explains how to pick up the work, [docs/known-issues.md](docs/known-issues.md) lists what's rough today, and [docs/decisions/](docs/decisions/README.md) records why things are the way they are. To take an item, open an issue with the **Roadmap item** template.

See [CONTRIBUTING.md](CONTRIBUTING.md), and [GOVERNANCE.md](GOVERNANCE.md) for how decisions are made. Coding agents working on this repo should read [AGENTS.md](AGENTS.md) first.

The screenshots in this README are drawn by the app itself: `packages/tui/scripts/readme-shots.sh` drives the real terminal app off-screen with sample content and writes them to `docs/img` (it needs Bun, Python 3 with Pillow, and the DejaVu Sans Mono font).

## Openness

Everything is public, and there's nothing hosted to sign up for:

- **All the code**, under Apache-2.0. There's no closed component, server or paid tier. You bring your own model and keys, and local models work.
- **No telemetry.** [docs/privacy.md](docs/privacy.md) lists every network call Elakyn makes and how to turn each off.
- **The plan and its rough edges:** [roadmap](docs/roadmap.md), [known issues](docs/known-issues.md) and [decisions](docs/decisions/README.md), including the open ones.
- **How it's run:** [GOVERNANCE.md](GOVERNANCE.md), [CONTRIBUTING.md](CONTRIBUTING.md), and public issues. GitHub Discussions isn't turned on; use an issue.
- **Releases:** [CHANGELOG.md](CHANGELOG.md), the release workflow in `.github/workflows/release.yml`, and minisign-signed checksums whose public key is pinned in `scripts/install.sh`.
- **Security:** private reports through [SECURITY.md](SECURITY.md), and the fence in [docs/security-model.md](docs/security-model.md).

## Security

Elakyn runs other agents on your machine, so safety is the product. To report a problem privately, see [SECURITY.md](SECURITY.md).

## License

Elakyn is licensed under the [Apache License 2.0](LICENSE). Third-party components keep their own licences; see [NOTICE](NOTICE) and `THIRD_PARTY/`.

## About the name

<p align="center"><img src="docs/img/musubi.png" alt="Musubi Research" width="140">&nbsp;&nbsp;<img src="docs/img/kin.png" alt="Kin" width="140"></p>

Musubi (結び) means a knot. In Shinto, musubi is the force that brings things into being and binds them together. Elakyn ties many agents into one pattern that stays yours, so it fits. Kin wears it too: the red cord on her obi is tied in an awaji knot, the kind used for bonds meant to last. Musubi Research is an open research lab: [musubiresearch.com](https://musubiresearch.com).

## Trust and credits

You talk to one assistant, Kin, but she isn't hiding what she runs on. Her tools come from open-source agents, and you can always see which:

- **Folder trust.** Before Kin's tools start in a folder you haven't trusted, her Gate asks once: Allow once (this launch), Always (remembered in `~/.elakyn/trusted.json`, Kin's own state, never an agent's), or Deny (chat keeps working, with no tools, and no agent process starts). If files that make tools run code on their own appear there later, she asks again. `/trust revoke` in the app or `elakyn trust --revoke` in a shell forgets it.
- **Built on.** `/status` lists each open-source part with its licence, its installed version (for an editable Hermes install, the source commit), its source link, what it gives Kin and whether it's running: today [Hermes Agent](https://github.com/NousResearch/hermes-agent) (MIT) for file editing, project search, commands and web search; [OpenCode](https://github.com/sst/opencode) (MIT) for read-only code search (ripgrep and file search) when it's installed, fenced with no network; and the fence, [bubblewrap](https://github.com/containers/bubblewrap) (LGPL-2.0-or-later) or macOS Seatbelt. Every value is read live from the install or the running part. `/status details` lists the actual tools behind each ability (`write_file`, `patch`, `terminal`...) and whether each was kept as it is or adapted with Kin's rules on top, per [the audit](docs/research/organ-audit-hermes.md).
- **Per step.** Expand a tool row (`ctrl+o`) to see which part ran it, from the journal entry the call left: for example `via Hermes Agent, fenced (bwrap), 0.6s · journal #42`. Folded rows stay one clean line.

Hermes Agent and the other agents aren't bundled: Kin uses them from your own install. Elakyn's own code was written from scratch; we also studied the public code and docs of OpenClaw, pi, Goose, Codex CLI and Grok Build for ideas, and copied no code. [NOTICE](NOTICE) has the full credits. Thank you to all of them.

---

By **[Musubi Research](https://github.com/MusubiResearch)**. Humans stay in command.
