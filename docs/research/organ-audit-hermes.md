# Organ audit: Hermes Agent's tools

Sprint 1 of One Body, 2026-12-05. Every tool in Hermes Agent's registry, sorted into **keep**, **adapt** or **drop** for Kin's Hermes organ, with the reason and what happened when we called it.

**Count: 60 tools. Keep 4, adapt 4, drop 52.**

## How we tested
- Hermes Agent `main` at commit `5578674c` (2026-12-05), MIT, installed editable into a Python 3.14 venv from its own `uv.lock` (`uv sync --frozen --no-dev`).
- `packages/kin/organs/audit_hermes.py` imports all 38 tool modules (`discover_builtin_tools()`), which registers **60 tools**, then calls each one once through `registry.dispatch()` with **no agent loop**: no `AIAgent`, no model and no session. Arguments were harmless (a list, a read, a no-op, a write into a scratch folder).
- It ran inside bubblewrap with **no network**, a scratch `HOME` and `HERMES_HOME`, its own `/tmp` and PID namespace, and only the scratch folder writable. Nothing could leave the box, so it was safe to call every tool, including ones we drop.
- "check_fn" is Hermes's own availability probe: `pass`, `fail`, or `none` when the tool has none. "Loop-free call" is what `dispatch()` returned (trimmed; scratch paths shown as `<scratch>`).
- Capability tags are the ones Kin routes by: edit, search, shell, web, media, other.

## What it means
- **Keep (4):** the file tools work loop-free as they are. Kin turns each call into a `read` or `write` effect on an absolute path, and her Gate decides.
- **Adapt (4):** `terminal` is kept with Kin's rules on top: every command is an `exec` effect for the Gate, and the arguments that start work outliving the call are stripped. The web and vision tools work loop-free but need a provider key, network and (for vision) a model. They wait for Sprint 2 (brain and keys) and are **off by default**.
- **Drop (52):** anything that thinks (delegation, todo planning, vision/video analysis, guardian approvals), remembers (memory, sessions, skills), talks to the user or speaks for them (clarify, Discord, reactions), schedules or orchestrates (cron, the 15 kanban tools), installs code (catalog, connections, computer_use), holds secrets (browser_vault), drives a browser or desktop, or belongs to Hermes's desktop app. `execute_code` is dropped because a script can call every tool, which would skip the per-call Gate.
- The organ host (`packages/kin/organs/hermes_host.py`) only ever imports the modules of the 8 keep/adapt tools, so the dropped 52 aren't even loaded. Kin also refuses any tool it has no plan for, whatever the host offers.

## Findings worth remembering
1. `registry.dispatch()` is a clean seam: it validates arguments, runs sync or async handlers, and returns JSON strings. No loop needed for 8 of the tools we want.
2. Outside a CLI, gateway or ask flow, Hermes's command guard doesn't prompt; it approves, except for its **hardline blocklist** (`rm -rf /` and friends), which still blocks. So inside the organ, Kin's Gate is the approver and Hermes's floor is a second line. Verified: `rm -rf /` is refused by the host even after Kin's Gate allows it.
3. `write_file` has a **stale-write guard**: it won't overwrite an existing file this task hasn't fully read. Kin keeps that; it's a good habit for her loop too.
4. `web_extract` blocks private and internal addresses itself, and with no network every host looks internal. `web_search` falls back to a keyless Firecrawl endpoint when no key is set, so it would reach Firecrawl's servers if the fence allowed network. That's one more reason web stays off until Kin hands over a key and a per-host rule.
5. `computer_use` and `browser_exec` try to **download and install** things (a Python build, Chromium) at call time. An organ must never install itself; dropped.
6. Importing all 38 modules takes several seconds; importing only the kept ones starts the host in under a second once Python has warmed up.
7. Several tools need state only the loop creates (`todo_list` needs a TodoStore, `delegate_task` a parent agent, `react_to_message` a session). That's the line between a tool and a part of a mind.

## All 60 tools

| Tool | Hermes toolset | Verdict | Capability | check_fn | Loop-free call (fenced, no network) | Why |
|---|---|---|---|---|---|---|
| `patch` | file | **keep** | edit | pass | ok: {"success": true, "diff": "--- a/<scratch>/probe.txt\n+++ b/<scratch>/probe.txt\n@@ -1 +1 @@\n-probe\n+prob… | Fuzzy find-and-replace that returns a diff. Write effect. |
| `read_file` | file | **keep** | search | pass | ok: {"content": "1/probe", "total_lines": 1, "file_size": 6, "truncated": false, "is_binary": false, "is_image"… | Plain file read with line numbers and paging. Kin maps it to a `read` effect on the absolute path. |
| `search_files` | file | **keep** | search | pass | ok: {"total_count": 1, "matches": [{"path": "<scratch>/probe.txt", "line": 1, "content": "probed"}], "complete"… | ripgrep-style search. Read effect on the search root (the project by default). |
| `write_file` | file | **keep** | edit | pass | ok: {"bytes_written": 6, "dirs_created": true, "verified": true, "lint": {"status": "skipped", "message": "No l… | Atomic write with lint check and a stale-write guard (refuses to overwrite a file it hasn't read). Write effect. |
| `terminal` | terminal | **adapt** | shell | pass | ok: {"output": "probe", "exit_code": 0, "error": null} | Every command becomes an `exec` effect, so Kin's Gate sees all of them, not only the ones Hermes's scanner flags. `background`, `pty`, `notify`, `heartbeat` and `persist_on_release` are stripped (work that outlives the call), timeout clamped to 600 s. Hermes's hardline blocklist still runs inside the host as a second line. |
| `vision_analyze` | vision | **adapt** | media | fail | error: {   "success": false,   "error": "Error analyzing image: media file not found: '<scratch>/none.png'",   "an… | Calls a vision model, which is thinking. Sprint 2: route it through Kin's own brain and key (or load the image into Kin's context instead). Kin-side plan already exists (read or network effect). |
| `web_extract` | web | **adapt** | web | pass | ok: {   "results": [     {       "url": "https://example.com",       "title": "",       "content": "",       "e… | Same as web_search; Kin gates each URL as its own `network` effect and refuses non-http(s) URLs. Hermes already blocks private and internal addresses. |
| `web_search` | web | **adapt** | web | pass | error: Keyless Firecrawl search failed: [Errno -3] Temporary failure in name resolution. Set FIRECRAWL_API_KEY (ht… | Works loop-free, but needs a search provider key and network. Off by default until Sprint 2 hands keys from Kin's keyring; the provider is Hermes's choice, so it gates as one network host. |
| `browser_vault` | browser | **drop** | other | pass | ok: success | Fills saved logins, 2FA codes and cards. Kin never hands secrets to an organ. |
| `browser_cdp` | browser-cdp | **drop** | web | fail | error: No CDP endpoint is available. Run '/browser connect' to attach to a running Chrome, Brave, Chromium, or Edg… | Browser automation. Large surface (Chromium, CDP), downloads its own browser, and needs network; not part of a coding body yet. Revisit as its own organ with per-host network rules. |
| `browser_dialog` | browser-cdp | **drop** | web | fail | error: No CDP supervisor is attached to this task: no browser session has been started yet. Call browser_exec or /… | Browser automation. Large surface (Chromium, CDP), downloads its own browser, and needs network; not part of a coding body yet. Revisit as its own organ with per-host network rules. |
| `browser_exec` | browser-use | **drop** | web | pass | error: The local browser could not be started: Chromium is not installed: run `hermes pm install chromium`. Run `h… | Browser automation. Large surface (Chromium, CDP), downloads its own browser, and needs network; not part of a coding body yet. Revisit as its own organ with per-host network rules. |
| `manage_catalog` | catalog | **drop** | other | none | error: {"error": "manage_catalog is available only in the Hermes desktop app, where the approval card can be drawn… | Installs Hermes plugins and hub skills: code that runs on its own. Kin never lets an organ install itself. |
| `clarify` | clarify | **drop** | other | pass | error: Clarify tool is not available in this execution context. | Asks the user a question. Only Kin talks to the user. |
| `execute_code` | code_execution | **drop** | shell | pass | ok: {"status": "success", "output": "1\n", "exit_code": 0, "tool_calls_made": 0, "duration_seconds": 0.09, "ker… | Runs Python that can call every Hermes tool, which would bypass the per-call Gate. Kin's terminal covers running code, one gated command at a time. |
| `computer_use` | computer_use | **drop** | other | fail | error: {"error": "computer_use backend unavailable: python: install failed: download failed from https://github.co… | Desktop control; tried to download a Python build at call time. Too much power for a coding body. |
| `manage_connections` | connections | **drop** | other | pass | error: Hosted connectors could not be set up. The Nous service couldn't be reached. Check your internet connection… | Connects accounts and MCP servers through Nous's hosted service. Keys and connections are Kin's (Sprint 2), and Elakyn doesn't depend on Nous. |
| `cronjob_manage` | cronjob | **drop** | other | fail | ok: success | Schedules agent runs. Kin's idle work (Dream, Reflect) never sends or spends; scheduling is hers. |
| `delegate_task` | delegation | **drop** | other | pass | error: delegate_task requires a parent agent context. | Spawns sub-agents, i.e. more minds. Needs a parent agent context; Kin is the only mind. |
| `annotate_preview` | desktop_ui | **drop** | other | none | error: annotate_preview is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `close_terminal` | desktop_ui | **drop** | other | none | error: close_terminal is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `desktop_preview` | desktop_ui | **drop** | other | none | error: preview read must run inside a desktop session (no GUI callback here). | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `drive_preview` | desktop_ui | **drop** | other | none | error: drive_preview is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `focus_pane` | desktop_ui | **drop** | other | none | error: Pane focus is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `gui_tour` | desktop_ui | **drop** | other | pass | error: tour is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `react_to_message` | desktop_ui | **drop** | other | fail | error: No active session — reactions need a persisted conversation. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `read_terminal` | desktop_ui | **drop** | other | none | error: read_terminal is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `read_window_below` | desktop_ui | **drop** | other | none | error: read_window_below is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `set_theme` | desktop_ui | **drop** | other | none | error: set_theme is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `show_tip` | desktop_ui | **drop** | other | pass | error: tip is only available in the Hermes desktop app. | Hermes desktop app UI. Refuses outside its desktop app; Kin has her own TUI. |
| `discord` | discord | **drop** | other | fail | error: DISCORD_BOT_TOKEN not configured. | Messaging. Kin never speaks for the user through an organ. |
| `discord_admin` | discord_admin | **drop** | other | fail | error: DISCORD_BOT_TOKEN not configured. | Messaging. Kin never speaks for the user through an organ. |
| `image_generate` | image_gen | **drop** | media | fail | error: {   "success": false,   "image": null,   "error": "Image generation is unavailable in this environment.\n\n… | Paid generation through third-party providers (FAL, xAI). Not a coding tool; revisit as an optional organ with Kin-held keys. |
| `kanban_attach` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_attach_url` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_attachments` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_block` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_comment` | kanban | **drop** | other | fail | error: kanban_comment: unknown task none | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_complete` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_create` | kanban | **drop** | other | fail | ok: {"ok": true, "task_id": "t_ec2b5838", "status": "ready", "workspace_kind": "scratch", "workspace_path": nul… | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_heartbeat` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_link` | kanban | **drop** | other | fail | error: kanban_link: unknown task(s): a, b | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_list` | kanban | **drop** | other | fail | ok: {"tasks": [], "count": 0, "limit": 1, "truncated": false, "next_limit": null, "promoted": 0} | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_request_changes` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_request_review` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_schedule` | kanban | **drop** | other | fail | error: task_id is required: this session has no dispatcher-assigned task to default to. Pass an explicit task_id; … | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_show` | kanban | **drop** | other | fail | ok: {"current_task": null, "hint": "No dispatcher-assigned task in this session, so there is no task to show by… | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `kanban_unblock` | kanban | **drop** | other | fail | error: could not unblock none (not blocked or unknown) | Hermes's multi-agent task board (orchestrator plumbing). Kin's threads and dashboard do this job. |
| `memory` | memory | **drop** | other | pass | error: Memory is not available. It may be disabled in config or this environment. | Hermes's own memory. One memory: Kin's (Sprint 5). |
| `setup_beat` | onboarding | **drop** | other | none | error: Onboarding is not running in this chat. | Hermes's onboarding flow. |
| `desktop_project` | project | **drop** | other | none | ok: {"active_id": null, "projects": []} | Hermes desktop workspaces; Kin has threads and projects of her own. |
| `session_search` | session_search | **drop** | other | pass | error: Hermes can't open its session history right now: the session database could not be opened. Sessions will no… | Searches Hermes's conversation history; Kin keeps her own sessions. |
| `skill_manage` | skills | **drop** | other | none | error: operations must be a non-empty array. | Hermes's procedural memory. Kin's skills are proposals she owns (Reflect); Sprint 5 may import Hermes skills as data, not as a tool. |
| `skill_view` | skills | **drop** | other | pass | error: Skill 'probe' not found. | Hermes's procedural memory. Kin's skills are proposals she owns (Reflect); Sprint 5 may import Hermes skills as data, not as a tool. |
| `skills_list` | skills | **drop** | other | pass | ok: success | Hermes's procedural memory. Kin's skills are proposals she owns (Reflect); Sprint 5 may import Hermes skills as data, not as a tool. |
| `process_manage` | terminal | **drop** | shell | none | ok: {"processes": []} | Manages background processes that outlive a call, which Kin can't see or fence per call. Revisit if Kin needs long jobs. |
| `todo_list` | todo | **drop** | other | pass | error: TodoStore not initialized | Planning is thinking, and Kin does the thinking (her plan strip). Also needs Hermes's TodoStore from the agent loop. |
| `text_to_speech` | tts | **drop** | media | pass | error: TTS chunk 1 failed (edge): No TTS provider available. Enable Edge TTS with: hermes pm install --extra edge-… | Speech output for chat platforms. Kin lives in a terminal; revisit with a voice surface. |
| `video_analyze` | video | **drop** | media | fail | error: {   "success": false,   "error": "Error analyzing video: Invalid video source. Provide an HTTP/HTTPS URL or… | Calls a multimodal model (thinking) and fetches media. Not needed for coding. |
| `video_generate` | video_gen | **drop** | media | fail | error: {"success": false, "video": null, "error": "No video generation backend is configured. Run `hermes tools` \… | Paid generation through third-party providers (FAL, xAI). Not a coding tool; revisit as an optional organ with Kin-held keys. |

## Reproduce
```sh
S=$HOME/.audit-scratch; mkdir -p $S/.hermes
env -i PATH=/usr/bin:/bin HOME=$S HERMES_HOME=$S/.hermes TERMINAL_ENV=local TERMINAL_CWD=$S LANG=C.UTF-8 \
  bwrap --die-with-parent --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --unshare-net --unshare-pid \
        --bind $S $S --chdir $S -- /path/to/hermes/venv/bin/python -B packages/kin/organs/audit_hermes.py
```
It prints one JSON line per tool. Pass tool names to probe only some.
