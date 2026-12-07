# Security model

Elakyn runs other agents on your computer. Assume any spool, model or repository can be hostile, and fence it.

## Layers

1. **OS sandbox.** Each spool runs in bubblewrap on Linux or Seatbelt on macOS.
   - `workspace` (default): write the project and temp, read the rest.
   - `read-only`: write nothing but temp.
   - `strict`: refuses to start with no sandbox.
   - `off`: asks you first.

   **Fence first:** a spool won't start where there's no sandbox. Kin says why and how to get one. You can let it start anyway, either for one launch with `elakyn --unsafe` or by turning the sandbox off in your config. `strict` never runs unfenced. `elakyn doctor` runs a real escape test.

   In every mode, `~/.elakyn`, SSH and cloud key folders are hidden, and `.git/config`, `.git/hooks` and `.git/info` are read-only.
2. **The Gate.** Commands, edits outside the project, config that can run code, secret-looking files and network use are asked first. Paths are checked after resolving symlinks.
3. **Grants.** "Always" is offered only for a plain command with no chaining, pipes or substitutions, and only for one project. You can see and revoke grants with `/grants` and `/revoke`.
4. **Folder trust.** Kin's tools don't start in a folder until her Gate has asked you once: Allow once (this launch), Always (kept in Kin's own `~/.elakyn/trusted.json`) or Deny (no tools, and no agent process starts). Trust is fingerprinted against the files that make tools run code on their own, so a changed config asks again. `/trust revoke` or `elakyn trust --revoke` forgets it.
5. **Keys.** Keys go into the system keychain through a hidden field. They never go in argv, chat, the journal, memory or a spool's environment unless that spool needs them. They're bound to their provider's host and redacted from anything written down.
6. **Output.** Terminal escape sequences from models and tools are stripped before they reach your screen.
7. **Journal.** Every effect is written to a hash-chained journal you can verify. A refused spool start is journaled too.
8. **Install.** The installer checks every download against `SHASUMS256.txt` and refuses on a mismatch. It runs the new binary before switching to it, and it never installs bubblewrap or an agent without asking.

## Not done yet

- Signed checksums (minisign) for releases
- A Landlock fallback for Linux without bubblewrap
- A per-host network allowlist, so a spool reaches only its model provider
- Windows (AppContainer)
- Seatbelt tested on real Macs
- Signed releases

Found a hole? See [SECURITY.md](../SECURITY.md).

## Helper levels and wild mode

Kin can hand a whole job to a helper (Hermes, OpenCode, or a helper on another machine) at one of three levels:

| Level | Inside its private copy | Commands | Network | Your yes |
| --- | --- | --- | --- | --- |
| guarded (default) | every read and write asks | ask | ask | per step |
| trusted | free | ask | ask, if allowed for the job | per step for commands |
| wild | free | free (helper's own guards off) | free, if allowed for the job | once, for this job |

What holds at every level:

- **The arena.** A copy of the project with no `.git`, `.env`, keys or dependencies. Symlinks never come back.
- **The wall.** Wild runs only inside bubblewrap or Seatbelt, or on a remote box over SSH. With neither, Kin refuses. Hermes in wild mode also refuses `--unsafe` and a sandbox switched off.
- **The tower.** Only a diff you approve reaches your project, one file at a time through the Gate. A file you changed in the meantime is skipped.
- **Alarms.** Reads, writes or commands aimed outside the copy or at keys are refused and journaled. Spending and sending are never allowed from a helper.
- **Data, not orders.** Helper output reaches Kin's model fenced as data, with injection attempts flagged. Risky files in a diff are marked before you review it.
- **Records.** Each model earns its level from its own record. An alarm cages it at guarded until you overrule her.

### The checkpoint and the Watcher

With a network profile, the helper's sandbox has no network at all (bubblewrap `--unshare-net`; Seatbelt denies it). `bridge.ts` runs inside the sandbox. It opens `127.0.0.1:<port>` there and carries each connection through a Unix socket to Kin's checkpoint, and the helper's `HTTP(S)_PROXY` points at it. Every request goes through the checkpoint, including the ones to the helper's model.

| Profile | Allowed |
| --- | --- |
| locked | the model's host only |
| neighborhood | the model, package registries, GitHub, a few docs sites, and any hosts you add |
| open | anywhere, downloads included; a new site or a bare IP is flagged amber |

Red hosts are blocked under every profile: dark-web domains, paste sites, request catchers, tunnels, anonymous file drops, dynamic DNS, mining pools, and cloud metadata. A key in a request body, or in the headers to any host other than the model's, is blocked. Big uploads that send far more than they get back are flagged.

The Watcher keeps its own log, apart from Kin's journal, with one hash-chained entry per connection. It records the host, port, method, plain-HTTP path, the verdict, and the bytes each way. It can't read HTTPS bodies, because those are encrypted end to end. The diff's tripwires catch what a download did once it landed.

**Kin coaches; she doesn't take over.** When something is flagged, the helper's run ends and Kin reads the Watcher's log. She hands the helper a short note: what she stopped, what she checked and cleared, anything new it can use, and that it's clear to continue. Then the helper picks the job back up (`reloops`, default 1). Small models get the note short and literal. A red host counts against the model's record. On request, a second helper double-checks the diff before you see it. Its answer must start with PASS, and any tripwire turns a PASS into FIX.

Wild mode needs a network profile, or a remote box.

### Redirects and the shared pool

When a helper's check fails, Kin doesn't take the job over. She hands it the check's output (fenced as output, never as instructions) and a few tips from the pool, and it fixes its own work in the same copy. That happens up to `reloops` times.

The pool (`~/.elakyn/pool.jsonl`) is one store that Kin and every helper learn from. Lessons come from what happened: hosts the checkpoint stopped, check failures, a reviewer's FIX notes, and the approach behind a passing run. At the start of a job Kin recalls the few that fit, and each one is scored on the runs it was in play. A lesson is proven after two passing runs where it helped more than it hurt, and retired when it keeps showing up on failures. Proven approaches are offered as skills, and they wait in the skill store for your OK like any other skill. Because lessons can come from helper output, secrets are stripped, text aimed at an AI is refused, and they're recalled as experience rather than orders.


### OpenCode organ and MCP servers

`opencode serve` runs in the fence with network off and its own config, data and cache under Kin's state folder (never `~/.config/opencode`), with plugins off (`--pure`). The fence has no network, so Kin reaches it through a relay inside the fence that listens on a Unix socket in a folder only Kin and the fence share. Kin calls only two read-only endpoints (`/find`, `/find/file`, ``); each call is planned as a read of the project and checked by the Gate. Nothing from OpenCode's agent, sessions, model calls, shell or edits is used.

An MCP server from `~/.elakyn/mcp.json` runs fenced over stdio, network off unless that server's entry turns it on. Every call is an exec effect at the Gate (and a network effect when its network is on). Tool names that aren't plain are dropped, server-to-client requests (sampling, roots) are refused, and output is cleaned and redacted like any organ's. With network on, it goes through Kin's checkpoint (below).


### MCP network and language servers

When an MCP server's network is on, its fence still has none: a bridge inside the fence carries its proxy traffic to Kin's checkpoint with the profile from its entry (`locked` lets through only the hosts in `allow`). Red hosts are blocked and every request goes to the Watcher's log. A server that ignores proxy settings simply gets no network.

Language servers for `find_symbol` run fenced over stdio with no network, from the project or your PATH only. Kin opens a few project files so they load the project, and asks only `workspace/symbol`.
