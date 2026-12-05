# Research note 04: routing and one Gate (One Body, Sprint 3)

2026-12-05 · Musubi Research · Status: done, local only (not pushed)

## The goal
Wire the organs into Kin's model loop and the terminal app: the model's tool calls route by capability (edit and search go to Hermes for now), through one Gate whose questions show in the TUI, with no per-harness user command.

## What was built
- **`packages/kin/src/act.ts`**: the tool loop. Each step offers the model `registry.tools()`, which is re-read every step, so a dead organ's tools vanish. The tools come by name, description and schema, with no organ named. For each tool call the loop parses the arguments (a non-object gets a plain message back and nothing runs), refuses names it didn't offer, and calls `registry.call()` with the tool's capability. That is the only door: Kin's plan, the Gate for every effect, then the organ in its fence. The result goes back as a tool message, capped at 20,000 characters, and a denial is worded so the model accepts it. The loop stops when the model stops asking, after 12 steps (journaled), or on esc. `TOOL_GUIDE` goes into the system prompt and says every action passes the user's Gate and never to claim what a tool didn't confirm.
- **`ModelLoop.act()`**: gates the model's host once per turn, journals the call with the tool count, and runs `act()`.
- **`packages/tui/src/body.ts`**: `Body` starts the Hermes organ on first use with the app's sandbox mode, `--unsafe` and Kin's web choice. It ranks Hermes 10 for edit, search, shell and web. If Hermes or the fence is missing, Kin says once "I'll answer without tools: ..." and streams as before. `kinTurn()` draws a bubble for each step of text and one tool row per call ("write notes/plan.md", "run cat notes/plan.md", "search weave"; never a brand), and fills the row with a short summary (bytes, exit code, matches) and its output. Gate questions go through the app's existing asker, so they are the normal "Needs your OK" card.
- **`packages/tui/src/tui.ts`**: the normal turn uses `kinTurn` when tools are up. `/web` picks the search provider (it is Kin's setting, not a harness command). `/sandbox` and `/web` restart the organs, and quitting stops them. `ELAKYN_TOOLS=off` turns tools off for a launch. No `/hermes` was added.
- **`packages/tui/src/main.ts`**: adds 127.0.0.1, localhost and ::1 to `NO_PROXY`. Bun's fetch follows `HTTP_PROXY`, and in this sandbox that sent the mock model's requests (and would send a local Ollama's) to the proxy, which answered 403. Node's fetch ignores the variable, which is why the Kin suites never saw it.

## Tests
- `test/act.ts` (stand-in organs, mock model): two organs offer `write_file`, and the ranked one gets the call; a full turn runs edit without a question, then shell with a question, then the answer; a denied call never reaches the organ and the model is told; bad JSON and an unknown tool run nothing; the step limit holds; a capability filter hides `terminal` and refuses a call to it; esc returns aborted; through `ModelLoop`, the model's host is asked once, then the command.
- `test/e2e-act.ts`: **Kin loop, then mock model, then the real Hermes organ in bwrap, then the Gate, then the answer.** Three tool calls (write_file, search_files, terminal) are routed as edit, search and shell. The file really exists with the right content. The Gate asked only for the model host and `wc -l`. The final answer quotes Hermes's real output (`2 notes/plan.md`). Text streamed across all three steps, no organ brand appears in the tools the model saw, and all 3 organ calls were journaled as fenced.
- `packages/tui/test/s3-body.test.ts`: **the same path through the terminal app** (OpenTUI test renderer, real `App`, real `Body`, real Hermes in bwrap). The test waits for the "Needs your OK" card for the model host and presses → and enter (Always), then waits for the card "run wc -l notes/plan.md" and presses enter (Allow once). The file is written, the answer "All set. 2 notes/plan.md." is on screen with "Always allowed" and "Allowed once", and "hermes" appears nowhere in the conversation pane.
- Totals: `npm --prefix packages/kin test` 19 suites pass; `bun test` 49 pass, 0 fail.

## The demo
`/workspace/work/demo/elakyn-tui.{cast,gif,mp4}` is a real recording of `bun packages/tui/src/main.ts`, made with asciinema 2.4.0 through `packages/tui/demo/record-tui.py`. That script drives keystrokes through a pty and uses pyte to read the screen so it knows when to press. The model is a **mock** (`packages/kin/demo/mock-model-server.ts`). The recording says so in a title card, in the model name `MOCK-scripted-model`, and in every reply ("[mock model] ..."). Shown: the request; an Always for the model's own host; Hermes writing `notes/plan.md` with no question (inside the project); the Gate card for `cat notes/plan.md`, allowed once; the run row with exit 0 and 4 lines; the final answer computed from the command's real output. The frames were checked by eye and are legible.

## Not done, and limits
- **The sidebar still lists "hermes" and "opencode" under spools.** That predates this sprint. In One Body the user shouldn't see organ names, so it needs a decision.
- **`/opencode` still exists** (the Puppeteer spool command from v0.7). It is a per-harness command. Sprint 3 didn't add one, but it didn't remove this one either. That needs a decision.
- **History keeps only the final text of a tool-using turn**, not the tool calls and results, so the next turn doesn't see the exact tool output. That is simpler and safer for saved sessions, but weaker for follow-ups.
- **The model's host is checked once per turn.** "Allow once" on the model covers every step of that turn.
- **No quiet restart:** an organ that dies (cancel, timeout) stays down until `/sandbox`, `/web` or a relaunch. Restart with backoff is still to do.
- **No diff on the approval card for edits.** Edits inside the project don't ask. Edits outside it ask, but without showing the change.
- **Folder trust (`TrustStore`) isn't checked before the organ starts.** The host runs `python -I` with its own `HERMES_HOME` and doesn't read project config, so the risk is lower than for spools, but it isn't zero.
- **Packaging:** `hermes_host.py` still isn't in the compiled binary (noted in 02).
- **macOS:** Seatbelt paths weren't run (Linux only here).
