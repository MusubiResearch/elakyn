# @elakyn/tui — Kin's terminal face (v0.3)
Built on OpenTUI (MIT), the same native engine OpenCode uses. Runs on Bun 1.3.14+ (or Node 26.4+ with --experimental-ffi).

    bun install
    bun src/main.ts          # ELAKYN_BASE_URL, ELAKYN_MODEL, ELAKYN_API_KEY pick the model (default: local Ollama)
                             # ELAKYN_MODELS="a,b,c" seeds the model list in the palette
    bun test                 # 9 tests across 3 files
    bun scripts/shot.ts preview && python3 scripts/shot.py preview   # also: approve, slash, mention, palette

## Keys
| Key | What it does |
|---|---|
| enter | send (while she's busy: queue it; it sends when she's done) |
| shift+enter, alt+enter, ctrl+j, or `\` then enter | new line (the composer grows to 8 rows) |
| ↑ / ↓ on the first / last row | walk what you've sent; your unsent draft comes back at the end |
| esc | stop her reply now; what she said so far stays |
| esc esc | clear the composer (the draft goes to history, so ↑ brings it back) |
| `/` at the start | command menu: ↑↓, tab completes, enter runs |
| `@` anywhere | file menu (fuzzy); `@path#20-45` sends just those lines |
| ctrl+p | palette: commands, threads, models (type "model") |
| ctrl+r | search what you've sent |
| ctrl+o | unfold every tool row and long diff, or fold them back |
| ctrl+t | fold the plan strip to one line |
| ctrl+b | sidebar · pgup/pgdn scroll the feed while you type |
| approval card | ←/→ enter, or o once · a always · d deny |

## What's on screen
- Your words in a soft bubble (mentions and commands lit in madder); Kin's replies as plain markdown with a quiet ◆.
- Live work cards: steps tick off, tool rows sit inside (`▸ bash  bun test  ✓ 7 pass  7 lines`), then the card folds to one line. Click a row to open it. A failed call opens itself.
- Inline diffs for spool edits: path, +adds −dels, numbered rows tinted green and madder; long diffs fold at 12 rows. When an edit needs your OK, the diff sits inside the approval card, so you approve exactly what you see.
- Plan strip above the composer: `Plan 2/4` with a progress rule; the active step shimmers.
- Footer: left is her state (the label shimmers while she works), memories and grants; right is the next keys for this moment, and it changes with the moment.
- One motion clock (80 ms) drives every spinner, shimmer and typing dot, and it stops when nothing moves.

## API (app.ts; knows nothing about models or disks)
`say(who, text, thread)` → Reply (append / set / done / stopped) · `card(title, lines)` · `work(title)` → step / tool / finish · `tool(name, detail)` → output / done ·
`diff(path, patch | {before, after})` · `plan(items | null)` · `ask(what, why, { diff })` → once | always | deny · `toast(text)` ·
`setCommands` · `setSlash` · `setModels(list, current)` · `palette(query)` · `historySearch()` · `busy(label)` · `setStatus` · `setSpools` · `thread(name)`.
Handlers: `onSubmit(text, thread, mentions)`, `onInterrupt()`, `onModel(name)`, `onThread(name)`, `files()`.
main.ts wires it to the core: esc aborts the model stream (ModelLoop.stream takes an AbortSignal), mentioned files go to the model as context through the gate's read check, /model and the palette call loop.setModel (journaled).

## Credits
Patterns studied (no code copied): OpenCode (MIT) for @ files and the palette, Hermes Agent (MIT) for the tool rail and interrupt-and-redirect, superagent grok-cli (MIT) and Grok Build docs for the slash menu and plan view, Claude Code public docs for esc / esc esc, ctrl+r, ctrl+o and ctrl+t. Teardown: 01_research/tui-ux-teardown.md.
