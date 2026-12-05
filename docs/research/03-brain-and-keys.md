# Research note 03: brain and keys (One Body, Sprint 2)

2026-12-05 · Musubi Research · Status: done, local only (not pushed)

## The goal
Kin's brain comes from one of three sources: the user's own key (BYOK), a free model, or a future optional Musubi subscription. Keys stay with Kin, outside the fence; organs never see them. Kin picks the web search provider, which turns on Hermes's web tools behind the Gate with the real provider host checked. Nous Portal is optional, never required.

## Step 0: Sprint 1 audit
`npm test` was green before any change (kin: 14 suites; tui: 47 pass). Three things were hollow and are fixed:
1. **The fence's new Hermes rule had no test.** Sprint 1 added `~/.hermes/auth.json` and `~/.hermes/.env` to `secretPaths` but nothing checked it. `test/sandbox.ts` now plants both files in a fake home and tries to read and append to them from inside bwrap; `config.yaml` beside them stays readable. Verified the test fails when the rule is removed.
2. **"A cancelled or hung call takes the host down" had no test.** `test/organ-hermes.ts` now aborts `sleep 4 && touch late.txt` after 1.5 s and runs the same command against a 1.5 s call timeout; in both cases the organ goes down, its tools drop out and the file never appears.
3. **`demo/one-body.ts` printed fixed text** ("1 match: notes/hello.txt", "the fence held", "every call fenced") whatever happened. Each line is now computed from the real result.
Also found: `bun` lives at `/opt/app-runtime/bin` here, so the root `npm test` needs that on `PATH`.

## What was built

### 1. The brain: `packages/kin/src/brain/`
- `brain.ts`: one message shape (OpenAI-style roles, `tool_calls`, tool results), `Brain.chat({ messages, tools, onToken, signal })` returning `{ content, toolCalls, finish }`. Errors name the status in plain words and echo only the provider's own message, key-shaped text removed.
- `openai.ts`: any OpenAI-compatible API. Streams text and tool calls (names and arguments arrive in fragments by index and are reassembled), reads one-piece answers too, refuses redirects, sends the key only as `Authorization: Bearer`, and sends no header at all without a key.
- `anthropic.ts`: Anthropic's own Messages API (`x-api-key`, `anthropic-version: 2023-06-01`). System messages become `system`, assistant tool calls become `tool_use` blocks, tool results become one user turn of `tool_result` blocks (merged so turns alternate). Streams `text_delta` and `input_json_delta`.
- `musubi.ts`: `MusubiPlan` (what a plan must provide) and `MusubiBrain`, which throws "The Musubi subscription isn't available yet..." and makes no network call. `musubi/<model>` routes here without asking the Gate.
- `sources.ts`: `sourceOf()` says free for this machine or a private network and for OpenRouter `:free` models, musubi for `musubi`, byok otherwise; `brainFor()` picks Anthropic's native adapter for the anthropic provider and the OpenAI-compatible one for the rest.
- `ModelLoop` (`loop.ts`) now goes through a brain for `turn`, `stream`, Dream and Reflect. Same Gate check on the model's host, same journal entries (plus `source`), same behaviour on esc (what arrived is kept).

### 2. Keys
- Model keys: unchanged path, `/connect` into the OS keychain or the 0600 file keyring in `~/.elakyn`. `~/.elakyn` is in `secretPaths`, so the fence hides it from every organ and spool (tested in `test/sandbox.ts`).
- Web key: keyring id `web:tavily`, set by `/web tavily`. The choice itself is in `~/.elakyn/web.json` (provider and address, never the key); `ELAKYN_WEB` and `ELAKYN_WEB_URL` override for one launch.

### 3. Web through Kin: `packages/kin/src/organs/web.ts`, `organs/hermes_host.py`, `organs/hermes.ts`
Hermes's web providers have hard-coded addresses and read keys from the environment, so handing a key to the organ was the only path Hermes offered. Instead:
- Kin picks the provider. Two are supported because Hermes lets their address be set: **Tavily** (`TAVILY_BASE_URL`; search and extract) and **SearXNG** (`SEARXNG_URL`; search only).
- The host starts a tiny HTTP relay on the fence's own loopback and points that variable at it. `TAVILY_API_KEY` is set to the placeholder `held-by-kin` so Hermes takes its keyed path. The fence still has **no network**.
- Each relay request goes to Kin over the existing stdio wire as `relay/fetch`. Kin answers only for a web call she opened (a one-time path prefix, set just for that call, `closed` otherwise), only on that provider's path for that tool, only with the right method, at most 2 requests per call, and for extract only for pages the Gate already allowed. Then she adds the key in a header, fetches with redirects refused and a timeout, and returns the body. CONNECT and proxy-form requests are refused.
- Kin's plans gate the **real provider host** (no more `web-search.invalid`) plus each extract page. Pages on loopback, private, link-local or metadata addresses are refused before the Gate. Hermes's own URL guard does a DNS lookup that always fails in a fence with no network, so the host sets `HTTPS_PROXY` to the relay (which refuses proxy requests). That makes Hermes defer the lookup, and Kin's check replaces it.
- With no provider chosen, `web_search` and `web_extract` refuse in Kin's plan and are never offered.

## Test results (2026-12-05, Linux arm64, Node 22.23, Bun 1.3.14, bwrap 0.12.0, Hermes `main` @ 5578674c)
- `test/brain.ts` (mock server in `test/mock-model.ts`, real wire formats): OpenAI streaming text; two tool calls streamed in fragments and reassembled, including quotes and newlines; the same in one piece; tool results round-trip; 401 gives a key-free message; no key sends no header; a 307 redirect never reaches the second host; esc mid-stream keeps the partial text; Anthropic headers, system split, `tool_use` and `input_json_delta`, `tool_result` round-trip, merged tool results; source classification; Musubi refuses with no request and no Gate question; ModelLoop through `/connect` accounts with the key from a file keyring and no key in the journal.
- `test/web.ts`: real host in the plan; seven private or malformed page addresses refused; relay refuses an unknown nonce, the wrong path, the wrong method, a third request, a request after the call ends, and an extract of a page the Gate didn't allow; the key is added in a header and an organ-supplied `api_key` is dropped; keyless mode; redirects refused; SearXNG forwards only `q`, `format` and `pageno`; `web.json` never holds the key.
- `test/organ-web.ts` (real Hermes in real bwrap, mock Tavily and mock SearXNG): denied means the provider got 0 requests; allowed means Hermes's own web_search and web_extract return the mock's results and the mock saw `Bearer <key>` from Kin. From inside the fence, a Python script found the relay address `closed`, got 403 on three relay paths and no direct network, and dumped every `/proc/*/environ` it could read: no key. From outside, the organ's whole process tree (`environ`, `cmdline`), its state folder and the project hold no key. SearXNG offers search only and sends no auth.
- `test/live-keyless.ts` (**not** in `npm test`; `ELAKYN_LIVE=1`): a real keyless model, Pollinations' public OpenAI-compatible endpoint, ran through `OpenAICompatBrain`. Result: streamed reply "woven", and a real tool call `read_file {"path":"notes.txt"}` with `finish=tool_calls`. Its free tier allows about one reply per 45 s per IP, so the test waits 50 s between calls. No local Ollama or LM Studio was running here; OpenRouter `:free` was not tried (it needs a key).
- Full run: `npm --prefix packages/kin test` all 19 suites pass; `bun test` 49 pass, 0 fail (425 expects) across 11 files.

## Not done, and limits
- **Only Tavily and SearXNG** for web. Brave, Exa, Parallel, Firecrawl (its SDK isn't in this Hermes venv, and its keyless mode hard-codes the cloud address) and the rest can't be relayed without changing Hermes. Perplexity has `PERPLEXITY_BASE_URL` and is the next easy one.
- **Real Tavily was not called** (no key here). Only the mock was.
- **`vision_analyze`** is still off. Routing images into Kin's own multimodal turn is still to do.
- **Anthropic's real API, OpenAI's real API and OpenRouter** were not called (no keys here). The adapters are tested only against the mock's copy of their wire formats.
- **The model's host is gated once per turn**, not once per step, in a tool-using turn (see note 04).
- The relay's one-time path lives in the host's environment during a web call. A process inside the fence can't read it (calls are sequential, the shell is a child that can't ptrace its parent, and `/proc/<pid>/environ` shows only the starting environment), but that rests on those OS rules, not on a test that tries ptrace.
- Nous Portal: not added as a built-in. Anyone can add it with `/connect custom` as an OpenAI-compatible endpoint; untested here.
