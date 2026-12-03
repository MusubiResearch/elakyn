# Changelog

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
