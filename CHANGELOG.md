# Changelog

## Unreleased
- **`/goal`: work toward an objective until it's verifiably done.** The same idea as Hermes Agent's and Grok Build's `/goal` (the Ralph loop; independent code). After each turn a strict judge, using Kin's own model through the Gate, reads the goal, any extra criteria and the last 4 KB of her reply, and answers done, continue or blocked. On continue she takes the next step herself. It stops when the work is shown done with evidence, when it needs you, after 20 turns (`--turns N` changes it), or when it's stuck on the same thing three rounds running. Anything you type while it runs doesn't stop it: it joins the goal as a note, she takes it in on her next step and keeps going, and the judge checks it too (`/goal pause` or `/goal clear` stops). `/goal status | pause | resume | clear`, `/goal add <criterion>`, `/goal remove <N|all>`, `/goal -- <text starting with a control word>`. State is kept per session in `~/.elakyn/goals/`, so `/resume` brings a goal back. A judge that can't be reached or read counts as continue; the turn budget is the backstop.
- **`/update`** checks GitHub for a newer Elakyn and says how to get it (`elakyn update` verifies the SHA-256 and keeps the old version for `--rollback`). At launch, one quiet check a day through the Gate (it never prompts) shows a toast when there's a newer release; `ELAKYN_NO_UPDATE_CHECK=1` turns it off.
- The installer's last line points to the first-launch wizard.
- **`/goal` stops when you say stop.** Esc during a goal now pauses it (before, an interrupted turn's partial reply was judged and the loop carried on), and `/goal pause` marks it paused on disk right away, so `/goal status` and `/resume` show the truth. `/goal resume` while the previous step is still finishing no longer starts a second loop. The loop itself is now one function in Kin's core (`driveGoal`), shared by the app and the tests.
- **Setup checks that a local model can really use tools.** After you pick a model on this machine, one short private question offers a `read_file` tool and checks the reply: a real call passes; a call written into the text ("faked"), no call, or the wrong arguments get a plain warning. Hosted models are never called from setup; `ELAKYN_NO_TOOLCHECK=1` skips it.
- Optional live test against a real local model: `ELAKYN_LIVE_OLLAMA=1 node --experimental-strip-types packages/kin/test/live-ollama.ts` (tool check and a real `/goal` run; not part of `npm test`).

## 0.10.0 (2026-12-06)
- **Keys stay bound to their host.** A saved key is tied to the host it was saved for, and an environment key to the first host it's used with, never to a provider's name (the class of the Docker Sandboxes key-proxy bug, Dec 2026). If a catalog update or a re-added endpoint points a name somewhere new, Kin withholds the key and journals `auth.host-changed` until you log in again or confirm the move. A custom endpoint can't take a known provider's name.
- `.gitleaks.toml`: the repo's full history scans clean; the fake keys in test fixtures are allowlisted.
- **Folder trust is back, inside the one Gate.** Before Kin's tools start in a folder you haven't trusted, the Gate's card asks once: "Trust this folder? My tools can read and write here, fenced (bubblewrap, workspace sandbox)." Allow once lasts this launch, Always is remembered in Kin's own `~/.elakyn/trusted.json` (never in an agent's state), and Deny keeps chat working with no tools and starts no agent process at all. If files that make tools run code on their own (MCP configs, hooks, `.envrc` and the like) appear after you said Always, she asks again. `/trust` shows where the folder stands or asks again after a no, `/trust revoke` forgets it and stops her tools, and `elakyn trust [--revoke [dir] | --revoke --all]` does the same from a shell. `/status` has a "This folder" row. `/status` and `elakyn doctor` never ask the question themselves: doctor starts the tools in an empty scratch folder it removes afterwards.
- **"Built on" in `/status`, shown by default.** Each open-source part Kin uses, with every value read live: Hermes Agent's licence (its package metadata checked against its LICENSE file), its installed version, or for an editable install the source commit and branch read from the checkout, its source link, what it gives Kin and whether it's running and fenced; OpenCode's licence and version from its own install, or "not installed" with the licence NOTICE records, labelled as such, and "installed, joins as an organ in a later sprint" when it's there but not driven yet; the fence (`bwrap --version`, or the macOS version for Seatbelt, which is part of macOS and not open source); and an ELAKYN line with its version, licence and a link to NOTICE. `elakyn doctor` prints the same section.
- **`/status details` lists the tools behind each ability:** for example Edit files: `write_file` and `patch`, kept as they are; Run commands: `terminal`, adapted (every command asks the Gate; background, pty and notify removed). It reads the live registry and the audit's verdict for each tool. The ability rows themselves still name abilities only.
- **Per-step provenance.** Expand a tool row (`ctrl+o`, or click it) and its first line says which part ran it, how it was fenced and how long it took, for example "via Hermes Agent, fenced (bwrap), 0.6s · journal #42", or "not run: the Gate said no". It's read from the journal entry the call left, which now records the fence backend, the mode and the time. Folded rows stay one clean line, and the chat text and sidebar still name no agent.
- `elakyn spool add` no longer suggests `/opencode` (removed earlier); it says whether Kin drives that agent yet. The README's `/opencode` line and the stale `/opencode` and `/untrust` rows in `docs/configuration.md` are gone, and the README has a "Trust and credits" section.
- **One Kin, one source (One Body):** the terminal app no longer names the parts underneath. The sidebar's "spools: opencode, hermes, openclaw" list is gone; in its place, "can do" shows what Kin can do right now (edit files, search, run commands, web search), read from her tools as they actually stand. When her tools can't start, the note in chat says why in plain words (not installed, no sandbox, stopped) and what to do, with no organ named.
- **`/opencode` is gone,** with the rest of the OpenCode spool path in the app (and `/untrust`, which only guarded it). There's no per-organ command; Kin uses her tools herself. `elakyn spool add <agent>` stays for installing.
- **`/status`:** what's working and what isn't, by ability: Brain (source, model, and whether its host answers), Edit files, Search the project, Run commands, Web search (provider, and whether a key is saved; never the key), Sandbox and Memory. Each row is ok, warn or down with a one-line fix, and every row comes from a live check when you ask: the brain's host is pinged (after the Gate allows it), her tools are asked for their health, the sandbox is detected, the journal's hash chain is verified. `/status details` adds what provides each ability, for example "via Hermes Agent, running fenced".
- **`elakyn doctor` opens with the same panel,** "What Kin can do", from the same live checks: it starts her tools as the app does (then stops them) and reads your memory without changing `~/.elakyn`. `--details` shows the parts underneath, `--offline` skips pinging the model. The exit code still follows the install checks only.
- **`elakyn setup` explains Kin:** one assistant you talk to, who drives tools from open-source agents as parts of herself through her Gate and inside the fence, then lists each agent with its install state and what it gives her (Hermes Agent: file editing, project search, commands and web search; the others: installable, not driven yet).
- Brains can be pinged: each adapter checks its host's model list with its own key, sent only to its own host.
- **Kin's brain (One Body, Sprint 2):** one place calls a model, with three sources. Your own key for any OpenAI-compatible API or Anthropic's own Messages API (native tool use), free models (Ollama, LM Studio, vLLM or any server on this machine or your private network, and OpenRouter's `:free` models with your key), and a placeholder for a future, optional Musubi subscription that says plainly it isn't available yet and makes no call. Streaming and tool calls work in both formats. Nous Portal is not required anywhere.
- **Web search, chosen by Kin:** `/web tavily` (your key, or Tavily's keyless tier) or `/web searxng <your instance>`. Hermes's own web_search and web_extract run inside the fence with no network and no key: they reach the provider only through Kin, who checks the real provider host and each page with her Gate, adds the key herself and refuses anything else. Pages on private networks are refused.
- **Kin uses her tools (Sprint 3):** when Hermes is installed, Kin's replies in the terminal app can read, search, write and edit files and run commands. The model asks for a tool by name, Kin routes it by what it does (edit and search go to Hermes for now), and every action goes through the one Gate, whose questions appear as the usual approval card. There is no per-harness command. Without Hermes or a fence she says why once and answers without tools; `ELAKYN_TOOLS=off` turns tools off for a launch.
- The terminal app no longer sends requests for this machine (a local model, Kin's own relay) through `HTTP_PROXY`.
- **Organs (One Body, Sprint 1):** Kin can now use another harness's tools as part of herself instead of running it as a separate agent. An organ offers tools only (`list_tools`, `call_tool`, `health`), each tagged edit, search, shell, web, media or other, and Kin picks one by what it does, never by brand. Every call goes through her Gate first and runs inside the fence. A missing or broken organ just means fewer tools; nothing else stops working. Not wired into the terminal app yet.
- **Hermes tools as an organ:** Kin runs Hermes Agent's file tools (read, write, patch, search) and its terminal with Hermes's own loop, memory, skills, cron, delegation, browser, messaging and MCP left out. Every terminal command goes to Kin's Gate, not only the ones Hermes thinks are risky. The organ starts with no network. Web search, page reading and image analysis are ready but off until Kin can hand over keys. See `docs/research/organ-audit-hermes.md` for all 60 Hermes tools and why each was kept, adapted or dropped.
- The fence now also hides `~/.hermes/auth.json` and `~/.hermes/.env`.
- `elakyn spool add` finds npm correctly when your PATH changes while Elakyn runs.

## v0.9.0 "Threaded" · 2026-12-04
- **One-line install, checked:** `curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash` now installs a single prebuilt binary, with no Bun, Node or git needed. Every download is checked against the release's `SHASUMS256.txt`, and a mismatch installs nothing. The new binary has to answer `--version` before it's used, the switch to it is atomic, and `--rollback` goes back. Builds cover macOS (arm64, x64), Linux (x64, arm64), musl, and CPUs without AVX2. The old clone-and-run path is still there as `--from-source`.
- **`elakyn setup`:** a short first run with your name, a model provider (into your keychain), a fence check, and the agents it found. Run it again any time, and press Esc to skip.
- **`elakyn doctor`:** checks the version, PATH, the fence (with a real escape test), keychain, provider keys, agents, `~/.elakyn` permissions and disk space. Each check gets ✓, ⚠ or ✗ with a one-line fix, and it exits 1 on ✗. Add `--json` for scripts.
- **Fence first:** spools won't start without bubblewrap or Seatbelt, and Kin says why and what to do. `elakyn --unsafe` (one launch) or turning the sandbox off in your config lets them run unfenced. Strict mode always needs a fence.
- **`elakyn spool add <opencode|claude|codex|grok|hermes>`:** shows that agent's official install command and runs it only after you say yes.
- **`elakyn update [--channel stable|next]`** runs the same checked installer, and **`elakyn uninstall`** removes the programs and PATH lines, then asks before deleting your threads and the ledger.
- Shell commands (`--version`, `doctor`, `setup` and the rest) no longer load the terminal UI, so they work over ssh, in CI, and where OpenTUI can't start.
- `elakyn --help` lists everything. When OpenCode is missing, Kin now points to `elakyn spool add opencode`.

## v0.8.0 · 2026-12-03
- **Dashboard:** pin threads with `ctrl+t` (they stay on top, marked ✦, and are saved per folder). Type `/` to search by name, title or last reply. Answer a thread that's waiting on you with `o`, `a` or `d` without opening it.
- **Sidebar fits the terminal:** 22 columns when there's room, 18 when it's tight, and hidden under 96. It reflows when you resize, and long thread names truncate cleanly.
- **Quieter home:** the footer no longer repeats the keys the launch menu already shows.
- `elakyn --help` and `elakyn --version`, plus `scripts/install.sh`.

## v0.7.0 · 2026-12-03
- **Providers:** `/connect`, `/models`, `/disconnect`, `elakyn auth` and `elakyn models`. 300+ providers from models.dev, local runtimes, keychain storage and host-bound keys.
- **Security pass:** folder trust, plain-command-only grants, realpath containment, minimal spool environment, refusal of binary hijacks, stripping of terminal escapes, secret redaction, and 0700/0600 state.
- **OS sandbox:** bubblewrap and Seatbelt, with `workspace`, `read-only`, `strict` and `off` modes, plus `/sandbox`.
- **OpenCode spool** over ACP, with Kin's Gate answering its permission asks.
- Session timestamps are strictly increasing, so "newest first" never ties.

## v0.6.0
- Saved sessions: resume, fork, rename, search and export.
- Parallel threads, a dashboard (`ctrl+\`) and a compact spindle mark.

## v0.5.0
- Launch screen with tips, a brief and recent threads. The spindle turns while Kin works.

## v0.4.0
- The `ink` palette (default) and `loom` theme, plus micro-animations that `ELAKYN_MOTION=off` turns off.

## v0.3.0
- Multiline composer with history, `/` and `@` menus, esc to stop, queued sends, folded tool rows, inline diffs, a plan strip and a model switcher.

## v0.2.0
- The terminal app's first real design: bubbles, streaming markdown, work cards and approval cards.

## v0.1.0 "Seed"
- Kin's bare core: loop, Gate, journal, memory intake, boot, and Dream and Reflect stubs.
