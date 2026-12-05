# Changelog

## Unreleased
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
