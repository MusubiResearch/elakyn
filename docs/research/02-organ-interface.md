# Research note 02: the organ interface (One Body, Sprint 1)

2026-12-05 · Musubi Research · Status: done, local only (not pushed)

## The goal
Kin is the only mind. A harness she absorbs becomes an **organ**: tools with no loop, no memory and no voice. The user only ever sees Kin, and every organ call goes through Kin's Gate and runs inside the fence. Sprint 1 was done when Kin could call a Hermes tool through her Gate and the user saw only Kin. It can.

## What was built

### 1. The organ contract: `packages/kin/src/organs/organ.ts`
- `Organ`: `start`, `list_tools`, `call_tool`, `health`, `stop`. The `id` goes in the journal only; it's never shown to the user and never used to route.
- `OrganTool`: name, description, JSON-Schema parameters, a **capability** (`edit`, `search`, `shell`, `web`, `media`, `other`) and a **plan**. The plan is Kin-side code, never the organ's word. It turns arguments into the effects her Gate checks, and the arguments actually sent (paths made absolute, risky arguments stripped). It throws to refuse.
- `OrganHealth`: ok, fenced, a one-line reason, the tools it can offer, and the ones it can't, with why.

### 2. The registry and routing: `packages/kin/src/organs/registry.ts`
- `add(organ, rank)`, `start()`, `stop()`, `health()`, `route(capability)`, `tools(capability?)`, `weaker()`, `call(name, args, { capability? })`.
- **Routing by capability, never by brand.** `route("edit")` returns the healthy organs offering edit tools, best rank first. When two organs offer the same tool name, the better-routed one wins. `tools()` gives Kin's loop a flat list with no organ named.
- **One door.** `call()` is the only way to reach `call_tool`. In order: find the tool by route; run Kin's plan (a refused plan, or one with no effects, never runs); ask the Gate for **every** effect (any "no" stops the call before the organ sees it); call the organ inside its fence; strip terminal escapes and secrets from the output; journal it.
- **Weaker, not broken.** An organ that fails to start, stops answering `health`, or throws mid-call goes down. Its tools drop out of `tools()` and `route()`, the next organ offering the same tool gets the call, and `weaker()` lists what's missing with the reason. A missing organ never throws into Kin's loop: the call returns `{ ok: false, unavailable: true }` with a plain sentence.

### 3. The Hermes organ: `packages/kin/organs/hermes_host.py` + `packages/kin/src/organs/hermes.ts`
- **Host (Python, original code).** It imports only the 8 keep/adapt tool modules from Hermes's registry, never the agent loop, and serves them over newline-delimited JSON-RPC 2.0 on stdio: `initialize`, `tools/list`, `tools/call`, `health`, `shutdown`. It moves fd 1 to stderr so Hermes logging or a child process can't corrupt the wire, strips `background`, `pty`, `notify`, `heartbeat` and `persist_on_release` from terminal calls, and reports tools it can't load (missing key, failed import) under `missing`.
- **HermesOrgan (TypeScript).** It finds Hermes's Python (`ELAKYN_HERMES_PYTHON`, else the `#!` line of the `hermes` command) and refuses an interpreter that lives inside the project. Then the fence-first check runs: no sandbox means no start, unless the user chose `--unsafe` or the sandbox off. It spawns `python -I -B hermes_host.py` inside `wrap()` with the **network off**, a minimal environment (no keys), and its own state folder as `HERMES_HOME` (`~/.local/share/elakyn-hermes-organ`, never the user's `~/.hermes`). Calls time out (11 min by default), and a cancelled or hung call takes the host down, so no half-finished command keeps running.
- **Kin's plans for Hermes tools** (`HERMES_TOOLS`): `read_file` and `search_files` are search tools (read effects); `write_file` and `patch` are edit tools (write effects); `terminal` is shell (an exec effect for **every** command, plus a read effect when `workdir` leaves the project). `web_search` and `web_extract` are web (network effects; each URL is gated, and non-http(s) URLs are refused). `vision_analyze` is media. Only the first five are on by default.
- **Terminal and the Gate.** Kin's Gate sees every command, including `echo`. "Always" can be remembered only for plain commands (the existing `grantKey` rules), and Kin remembers it, not Hermes. Hermes's own guard doesn't prompt outside its CLI, so it never asks the user; its hardline blocklist still runs inside the host as a second line, and a test proves `rm -rf /` is blocked there even after the Gate allowed it.

### 4. The audit: `docs/research/organ-audit-hermes.md`
All 60 tools were called loop-free through `registry.dispatch()` inside bubblewrap with no network and a scratch home (`packages/kin/organs/audit_hermes.py`). **Keep 4, adapt 4, drop 52.** Keep: read_file, write_file, patch, search_files. Adapt: terminal (Gate on every command), web_search, web_extract, vision_analyze (Sprint 2). Drop: everything that thinks, remembers, talks, schedules, orchestrates, installs, holds secrets, drives a browser or desktop, or belongs to Hermes's desktop app.

### 5. Clean-up
- The fence now also hides `~/.hermes/auth.json` and `~/.hermes/.env` (`sandbox.ts`, added to `secretPaths`; nothing was loosened).
- The `/hermes` TUI command: this staging copy had no `packages/kin/src/spools/hermes.ts` and no `/hermes` command (checked by grep across `packages/`), so there was nothing to remove. The prototype mentioned in the handoff isn't in this tree. `elakyn spool add hermes` (which shows Hermes's official installer and runs it only after a yes) stays, because the organ needs Hermes installed.
- `packages/tui/src/cli/spool.ts`: `onPath` passes `env` explicitly. Under Bun 1.3.14 a child didn't see a PATH changed at runtime, which made one existing TUI test fail on this machine before any Sprint 1 change.
- `NOTICE` added: it credits Hermes Agent (MIT, called at run time, not vendored), OpenCode, ACP and bubblewrap. No code was copied from any of them.

## Test results (2026-12-05, Linux arm64, Node 22.23, Bun 1.3.14, bubblewrap 0.12.0, Hermes `main` @ 5578674c in a Python 3.14 venv)
- `npm --prefix packages/kin test`: all 14 suites pass: smoke, gate, disk, boot, dream, reflect, chores, acp, auth, security, sandbox (bwrap), fence, **organs** (new) and **organ-hermes** (new).
- `cd packages/tui && bun test`: **47 pass, 0 fail** (405 expects) across 10 files.
- `test/organs.ts` (unit) covers the six capabilities; Kin's plans for every kept Hermes tool (absolute paths, stripped terminal arguments, timeout clamp, workdir outside the project, URL checks); finding Hermes's Python; routing by rank, not order or name; same-name tools; a view that never names an organ; a missing organ that's weaker, not broken; Gate allow, deny (the organ never runs), once and always; writes outside the workspace asking; refused plans and no-effect plans; output cleaning and redaction; fallback when an organ dies mid-call; health dropping a dead organ; a Hermes organ with no Python going down with a reason; and the journal chain.
- `test/organ-hermes.ts` (integration, real Hermes in real bwrap) covers: up and fenced with only the 5 default tools; write, read, patch and search in a temp project with no question asked; a denied `touch` that never ran; `echo` asked and run in the foreground even with `background: true`; "always" for `ls` remembered by Kin; a write outside the project asked, allowed and **still stopped by the fence**; a shell write outside blocked (read-only filesystem); no network; `rm -rf /` blocked by Hermes's floor after a Gate yes; dropped tools (memory, delegate_task, execute_code, browser_exec, cronjob_manage, session_search) unreachable; every call journaled as fenced; down after stop. It skips with a message when Hermes or a sandbox is missing.
- A typecheck of the new files with `tsc --strict` was clean (the existing fence.ts platform-type warnings are unchanged).
- The host starts in under a second once Python is warm (about 8 s cold on first import).

## What's not done, and known limits
- **Not wired into the TUI or Kin's loop.** The registry exists and is tested; Kin's model loop doesn't call tools yet (that's Sprint 3: routing plus one Gate). Nothing user-visible changes in the terminal app.
- **Packaging.** The host is a `.py` file next to the TypeScript, found with `import.meta.url`. The compiled single binary from `scripts/build-release.sh` won't carry it yet. It needs embedding or installing beside the binary.
- **Web and vision** wait for keys. The organ starts with no network, and `web_search` gates as one placeholder host (`web-search.invalid`) because Hermes picks the provider. Sprint 2 should pick the provider on Kin's side and gate its real host.
- **One fence for the whole organ.** Every terminal command shares the host's fence, which is right for workspace mode. Per-command network rules are later work (already noted in `sandbox.ts`).
- **No restart yet.** An organ that goes down stays down until Kin starts it again. A timed-out or cancelled call kills the host on purpose, so Sprint 3 should add a quiet restart with backoff.
- **Hermes version** shows as `0.0.0` for an editable install; the journal should also record the commit.
- **The research inputs** (`kin-one-body-research-plan.md`, `kin-one-body-vision-2026-12-04.md`, `kin-one-body-research-01.md`) weren't in the local workspace for this sprint. It followed the handoff summary (`00-START-HERE-handoff.md`); the originals are in Proton Drive.

## What's next: Sprint 2, brain and keys
1. **One brain.** Kin's `ModelLoop` is the only caller of any model. Add tool calling (OpenAI-style `tools` and `tool_calls`) so the model sees `registry.tools()` and Kin runs `registry.call()` for each call.
2. **Keys stay with Kin.** BYOK through the existing keyring and accounts, plus the free default model. An organ never gets a model key. A tool that needs a service key (web search) gets it injected per call by Kin, scoped to that provider's host, and never in argv, logs or the journal.
3. **Web on, safely.** Pick the search provider on Kin's side, open the organ's network only to that provider's host (a per-host network rule, or a Kin-side fetch proxy), and gate each extract URL as already planned.
4. **Vision through Kin.** Replace `vision_analyze` with loading the image into Kin's own multimodal turn, so no organ calls a model.
5. **Optional providers.** Portal stays at most one optional OpenAI-compatible provider, never required.
6. Then Sprint 3 (routing plus one Gate in the TUI), Sprint 4 (the OpenCode organ through `opencode serve`), and Sprint 5 (one memory).
