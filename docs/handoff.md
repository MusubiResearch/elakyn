# Picking up the work

This guide is for anyone who wants to work on Elakyn: a contributor, a fork, or a maintainer coming back after a break. It covers how the code is laid out, the rules that must not break, how to test against a real local model, where things stand, and how to claim a roadmap item.

Read these too: [architecture.md](architecture.md) (the parts and a turn, with a diagram), [security-model.md](security-model.md) (the fence), [roadmap.md](roadmap.md) (what's next), [known-issues.md](known-issues.md) (what's rough), [decisions/](decisions/) (why things are the way they are), [privacy.md](privacy.md) (what Elakyn sends), [GOVERNANCE.md](../GOVERNANCE.md) (who decides), and [AGENTS.md](../AGENTS.md) if you work with a coding agent.

## Architecture map

### `packages/kin`: Kin's core (TypeScript, Node 22, no runtime dependencies)

| Module | Responsibility |
|---|---|
| `core.ts` | The `CoreBridge` contract and `DevCore`: the hash-chained journal, memory intake (injection checks, self-changes become proposals) and the effect broker that decides allow, ask or deny |
| `gate.ts`, `safety.ts`, `trust.ts` | The Gate: turns "ask" into a question for you, holds grants, and handles folder trust. Shell syntax is never granted "always" |
| `loop.ts` | `ModelLoop`: Kin's system prompt (rules, skills, recent notes, pool tips) and her turns |
| `act.ts` | The tool loop: call the brain with tools, run each call through the organ registry (Gate first), cap results |
| `brain/` | OpenAI-compatible and Anthropic adapters, and readable error messages |
| `organs/registry.ts` | The one door to every organ: routes by capability and rank, restarts an organ that died |
| `organs/hermes.ts` | Hermes Agent's kept tools (edit, search, run, web) behind a small host, inside the fence |
| `organs/opencode.ts` | OpenCode as read-only search |
| `organs/mcp.ts`, `organs/lsp.ts` | MCP servers and language servers, fenced |
| `organs/helpers.ts`, `route.ts` | The `hand_off` tool: model profiles, probation for small models, picking a helper and a model |
| `spools/acp.ts`, `spools/hermes.ts`, `spools/opencode.ts` | ACP clients for whole agents. Permission requests are bridged to the Gate |
| `shuttle.ts` | A private copy of the project per helper, the diff back, and changes applied file by file through the Gate |
| `wild.ts` | Helper levels (guarded, trusted, wild), tripwires, and one redirect after a failed check |
| `checkpoint.ts` | A helper's only path to the network, with per-helper profiles and a log |
| `auth/` | Accounts in the keychain, and `keyrelay.ts`, which gives helpers a placeholder key and adds the real one per request |
| `memory.ts`, `pool.ts`, `reflect.ts`, `dream.ts` | One memory store tagged by source, shared lessons, and idle-time learning |
| `sessions.ts`, `rewind.ts` | Threads, forks, and snapshots before each turn (no git) |
| `sandbox.ts`, `fence.ts` | bubblewrap on Linux, Seatbelt on macOS |
| `toolcheck.ts`, `status.ts`, `goal.ts`, `boot.ts`, `chores.ts` | The tool-call check, `/status`, `/goal`, startup and idle chores |

### `packages/tui`: the terminal app (Bun 1.3+, OpenTUI)

| File | Responsibility |
|---|---|
| `src/tui.ts` | Wiring, slash commands and `converse()` (one turn from the app's side) |
| `src/body.ts` | Assembles Kin's organs and runs a turn, including chat pre-routing to helpers |
| `src/app.ts` | All rendering: threads, sidebar and agents, approval cards, dashboard |
| `src/cli/` | `elakyn setup`, `doctor`, `auth`, `accounts`, `spool`, `update` |

### `crates/elakyn-core`: the Rust skeleton

Journal, broker and memory intake. Not wired in yet; the TypeScript `DevCore` is the live path.

### `scripts/` and `.github/workflows/`

`install.sh` (the public installer), `release.ts` and `release.yml` (the only release path, see [releasing.md](releasing.md)), `build-release.*`, `bump-version.ts`, `embed-organs.ts`. CI (`ci.yml`) runs both TypeScript suites, `cargo test`, and the sandbox tests on Linux and macOS.

## Key invariants

Break one of these and the change won't be merged.

1. **`packages/kin` has no runtime dependencies.** Ask in an issue before adding a package anywhere.
2. **Kin never runs git in the user's repository.** Rewind, helper copies and diffs work on private snapshots. Ideas built on worktrees or branches elsewhere become snapshot copies here.
3. **Kin holds the keys.** No key in argv, logs, fixtures, snapshots, a helper's environment or a helper's config. Helpers get a placeholder and go through the key relay. See [decision 0002](decisions/0002-kin-holds-keys.md).
4. **Never weaken the fence to pass a test.** `safety.ts`, `trust.ts`, `sandbox.ts` and the Gate change only with a test for the attack the change handles.
5. **Releases only through `scripts/release.ts` and `release.yml`.** No hand-made tags or uploads.
6. **A version number is never reused.** A broken release gets a new version, not a re-tag.
7. **Install only via curl.** `curl | bash` with a signed checksum is the one supported way in. See [decision 0001](decisions/0001-curl-only-install.md).
8. **Run both suites before calling work done:**

   ```bash
   npm test                    # from the repo root: Kin's suite, then the app's
   cd packages/tui && bun test # the app's suite on its own
   ```

   The sandbox tests need `bwrap` on Linux. Some tests use a real Hermes or bubblewrap when installed and skip otherwise.

## Live test with a local model (Ollama)

The normal suites use mock models. To check a hand-off end to end on a real model, run the live tests. They are not part of `npm test`.

You need: Ollama running, Hermes Agent installed (`hermes acp` on your PATH), and bubblewrap on Linux (or macOS for Seatbelt).

```bash
# 1. Pull a small model with tool support
ollama pull qwen3:1.7b

# 2. Hermes needs at least 64K tokens of context. Ollama's OpenAI-style endpoint ignores
#    the size a client asks for, so set it in a Modelfile alias...
cat > Modelfile <<'EOF'
FROM qwen3:1.7b
PARAMETER num_ctx 65536
EOF
ollama create kinlocal -f Modelfile
#    ...or for the whole server: OLLAMA_CONTEXT_LENGTH=65536 ollama serve

# 3. Run the live tests from packages/kin
cd packages/kin
ELAKYN_LIVE_OLLAMA=1 ELAKYN_LIVE_MODEL=kinlocal \
  node --experimental-strip-types --no-warnings test/live-hermes-helper.ts
ELAKYN_LIVE_OLLAMA=1 ELAKYN_LIVE_MODEL=kinlocal \
  node --experimental-strip-types --no-warnings test/live-hand-off.ts
```

`ELAKYN_LIVE_BASE` points at another Ollama (default `http://127.0.0.1:11434/v1`). On a machine with little memory, `OLLAMA_KV_CACHE_TYPE=q4_0` and `OLLAMA_FLASH_ATTENTION=1` help; Kin, the Hermes gateway and a 4B model together can run out of 8 GB.

To try the whole app against the same model, use a throwaway home so your own state isn't touched:

```bash
ELAKYN_HOME="$(mktemp -d)" ELAKYN_BASE_URL=http://127.0.0.1:11434/v1 ELAKYN_MODEL=kinlocal \
  ELAKYN_SANDBOX=workspace npm run tui
```

To prove no helper holds the real key, put a small proxy in front of the provider that accepts only the real key and logs, per request, whether it saw the real key, the placeholder, or neither (never the key itself). Then scan the environment of every fenced helper process for the key.

What the last live runs showed (Hermes Agent 1.0.2, Linux, bubblewrap, CPU-only Ollama):

- Kin fixed a failing test through the Gate on a local model, and the test passed.
- A helper's model calls went through the relay with the real key added by Kin; every fenced Hermes process held only the placeholder.
- A 3B model never called `hand_off` (it answered in prose, or printed the call as text). A 4B model did.
- Hermes 1.0.3 has not been tested yet.

## Where things stand

- **Released:** v0.13.0 (2026-12-12).
- **Merged, not released yet:** [PR #22](https://github.com/MusubiResearch/elakyn/pull/22): the tool check saved per model and URL, Ollama's real context size passed to Hermes with a 64K floor, and a loopback port per helper.
- **Next:** phase 1 of the [roadmap](roadmap.md) (one mind), with phase 2 (small-model reliability) close behind, since small local models are the default free path.
- **Open decision:** whether to block Hermes when Ollama doesn't report a context size. See [decision 0005](decisions/0005-hermes-unknown-context.md).
- **Rough edges:** [known-issues.md](known-issues.md).

## Claiming a roadmap item

1. Pick an item from [roadmap.md](roadmap.md) and note its ID (for example `P2.1`).
2. Search the issues for that ID. If someone has it, comment there instead.
3. Open an issue with the **Roadmap item** template. Say how you plan to do it and how you'll test it. For **M** and **L** items, wait until a maintainer agrees on the shape.
4. Keep the pull request to that one item. Put the ID in the title, tick the box in `roadmap.md` in the same PR, and add a `CHANGELOG.md` line if a user would notice.
5. If you stop, say so on the issue so someone else can take it.

If your change settles a design question, add a short record to [decisions/](decisions/).
