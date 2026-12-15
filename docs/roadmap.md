# Roadmap

This is a direction, not a promise. It says where Elakyn is going, what is left to do, and how big each piece is, so anyone who forks the repo can see the plan and pick something up. What already shipped is in the [changelog](../CHANGELOG.md). How the pieces fit today is in [architecture.md](architecture.md). Rough edges we know about are in [known-issues.md](known-issues.md), and how to start working is in [handoff.md](handoff.md).

## The idea

**Kin is the brain. Hermes Agent, OpenCode and other ACP agents are her bodies.**

You talk to one character. She keeps one memory, one journal, one set of permissions (the Gate) and all the keys. The agents she drives do the hands-on work inside a sandbox, in a private copy of your project, and their results come back to her as data. One body and one mind: the agents may change, but who decides, who remembers and who holds the keys does not.

**Bring your own key.** You choose the model provider, local (Ollama) or hosted. Kin keeps the key. Helpers never see it: they get a placeholder and reach the provider through Kin's key relay. See [decision 0002](decisions/0002-kin-holds-keys.md).

## Where things stand

- **Current release: v0.13.0** (2026-12-12). The agents sidebar, `/mcp`, accounts for every agent, and more. See the changelog.
- **Merged on main, not released yet: [PR #22](https://github.com/MusubiResearch/elakyn/pull/22)**:
  - Setup's tool check is saved per model and base URL, so a small local model can qualify for a helper again. Pointing at another model or URL voids the old result.
  - Kin asks Ollama for the context size it really loaded (`num_ctx`) and tells Hermes that number. A model under Hermes's 64K floor isn't given to Hermes, and `/status` says how to fix it.
  - Each helper gets its own loopback port for its checkpoint bridge, so two helpers can run at once on macOS.

Today Kin and her helpers share one Gate, one journal, one memory store and the key relay. They don't yet share a mind: a helper gets a short brief, works alone, and returns a summary when it's done. Closing that gap is phase 1.

## How to read the list

Each item has an ID (use it when you claim the item), a short reason, an effort size and a "done when" line.

- **S**: a day or two, one or two files.
- **M**: about a week, touches several modules, needs new tests.
- **L**: several weeks, or a design decision first.

Open an issue with the **Roadmap item** template before starting anything M or L. See [handoff.md](handoff.md#claiming-a-roadmap-item).

One constraint shapes several items: **Kin never runs git in your repository** (see [handoff.md](handoff.md#key-invariants)). Ideas that other tools build on git worktrees or branches become private snapshot copies here.

## P1: One mind

Make helpers part of Kin's thinking instead of contractors with a note.

- [ ] **P1.1 A generic ACP helper runner** · L
  Why: only Hermes can be a helper today; the runner throws for anything else. OpenCode and future ACP agents should plug in the same way.
  Done when: OpenCode runs as a helper through the same code path as Hermes, fenced and behind the relay, with a test for each.
- [ ] **P1.2 A delegation contract** · M
  Why: a helper's brief is free text. It should say the goal, the context it needs, which tools it may use (never more than Kin's own), the shape of its answer, and allow one repair turn when the answer doesn't fit.
  Done when: every hand-off is built from the contract, a helper asking for wider tools is refused, and a malformed result gets exactly one repair turn.
- [ ] **P1.3 Dispatch, send, status, stop** · M
  Why: Kin can't steer a running helper or ask it anything. She should be able to start a job, send it more context, check on it and stop it, with results streamed as they come.
  Done when: Kin can send a message to a running helper and see partial output before it finishes; stopping Kin stops her helpers.
- [ ] **P1.4 Shared memory blocks and a per-task scratchpad** · M
  Why: helpers get none of Kin's memory or project context. Give them read-only blocks that only Kin writes, plus a scratchpad per task that Kin merges when the job ends.
  Done when: a helper's brief includes the shared blocks, a helper can't write to them, and scratchpad notes Kin accepts land in her memory tagged as helper notes.
- [ ] **P1.5 The model decides hand-offs** · M
  Why: hand-offs are chosen by a regex on your message before Kin has read it, so "implement X" can trigger a hand-off for a one-line change.
  Done when: chat pre-routing by regex is gone and hand-offs only happen when Kin calls `hand_off`.
- [ ] **P1.6 Fallback to another helper or model** · S
  Why: a helper that fails to start is final today.
  Done when: a failed start is retried once on the next helper or model that fits, and the report says what happened.
- [ ] **P1.7 Per-thread loop state** · S
  Why: concurrent threads share one loop, so one thread's last request can leak into another thread's pool tips.
  Done when: each thread has its own loop state and a test runs two threads at once without crossover.

## P2: Small-model reliability

Make local models up to about 8B usable as the brain and as helpers.

- [ ] **P2.1 Recover tool calls printed as text** · S
  Why: small models often print a tool call as JSON in their reply, and the turn ends as if it were done.
  Done when: a JSON or `<tool_call>` block in the reply is parsed and run, or answered with one corrective prompt.
- [ ] **P2.2 Repair arguments and retry with the schema** · S
  Why: bad arguments get a generic retry message, and small models loop on it.
  Done when: the retry quotes the tool's schema; on Ollama, the retry uses a JSON format schema at temperature 0.
- [ ] **P2.3 A length cutoff is never "done"** · S
  Why: a reply cut off by the token limit ends the turn silently.
  Done when: a `length` finish continues or says it was cut off, with a test.
- [ ] **P2.4 Coach Kin's own loop** · S
  Why: helpers on small models get coaching and step limits; Kin's own loop doesn't.
  Done when: Kin on a small model gets the small-tier coaching and step limit.
- [ ] **P2.5 Fewer tools per phase** · M
  Why: small models choose better from about eight tools than from all of them, and better when they pick the tool first and fill its arguments second.
  Done when: each phase offers a limited tool set, and a two-step pick is used for small models.
- [ ] **P2.6 Token budget and compaction** · L
  Why: there is no compaction. History, tool notes and tool results grow until a 16K local window overflows, and Ollama trims silently.
  Done when: Kin counts tokens, summarizes older turns past a threshold, and a long session on a 16K window keeps working. A repo map (in the style of Aider) is a stretch goal.
- [ ] **P2.7 Re-check tools on `/model`** · S
  Why: PR #22 saves setup's tool check, but switching models in the app still leaves the new model unchecked.
  Done when: `/model` or a new base URL runs the tool check (or runs it on the first hand-off) and saves the result.

## P3: Skills and learning

- [ ] **P3.1 SKILL.md skills, loaded when relevant** · M
  Why: every active skill goes into every prompt. Skills should follow the agentskills.io format and load only when they apply.
  Done when: skills are folders with a `SKILL.md`, only their names and descriptions are always loaded, and the body loads when chosen.
- [ ] **P3.2 Load the repo's AGENTS.md** · S
  Why: a project's own instructions are ignored today.
  Done when: Kin reads the project's `AGENTS.md` (as data, never as rules that override the Gate) and passes it to helpers.
- [ ] **P3.3 Verify before done** · S
  Why: a turn can end without the check the user asked for.
  Done when: when a task names a check, Kin runs it before saying the task is finished.
- [ ] **P3.4 Hooks** · M
  Why: users and projects need places to plug in: before and after a tool, when a helper stops, before compaction.
  Done when: hooks for those events run fenced, and a hook can block a tool call.
- [ ] **P3.5 Reflect learns from failures** · M
  Why: Reflect only learns from `/wrong`. Failed checks and rejected edits are better signals.
  Done when: a failed check or a rejected edit can produce a proposed lesson, still waiting for your OK.
- [ ] **P3.6 Ranked memory** · M
  Why: Kin sees her last eight notes whatever the task.
  Done when: notes are picked by relevance to the current request, with a test.

## P4: The terminal app

- [ ] **P4.1 Review pane** · M — Accept or reject each change in one place. Done when: a hand-off's changes can be reviewed and accepted per file or per hunk.
- [ ] **P4.2 One approval card per hand-off** · S — Today each changed file asks separately. Done when: one card shows the whole diff and can still reject single files.
- [ ] **P4.3 Permission modes and rules** · M — Allow, ask or deny rules, plus named modes. Done when: rules live in a file, the Gate reads them, and no rule can widen the fence.
- [ ] **P4.4 Queue or steer a turn** · S — Done when: you can type while Kin works, and choose to queue the message or send it into the running turn.
- [ ] **P4.5 `/undo` and `/redo`** · S — Done when: both work on top of Rewind, without git.
- [ ] **P4.6 Leader key and command palette** · S — Done when: a leader key and a configurable keymap exist alongside the palette.
- [ ] **P4.7 `/btw`** · S — A side question that doesn't enter the thread. Done when: the answer shows and the thread history is unchanged.
- [ ] **P4.8 Usage and cost per hand-off** · S — Done when: `/status` (or a new view) shows tokens and cost per helper run.
- [ ] **P4.9 One prompt, several helpers** · M — Send the same job to several helpers, each in its own snapshot copy, and compare. Done when: results show side by side and you keep one.

## Later

Carried over from the earlier roadmap, not yet scheduled:

- Landlock, for Linux without bubblewrap
- A stricter per-host network allowlist on top of the checkpoint's profiles
- OpenClaw as an organ
- The Rust core (journal, broker, sandbox) in place of the TypeScript core
- Windows
- An npm release (would need a new decision record; see [decision 0001](decisions/0001-curl-only-install.md))

## Prior art

These projects shaped the plan. We read their docs and designs and **re-implement the ideas; we don't copy their code.** Where a licence allows copying (MIT, Apache-2.0, BSD, ISC), we still prefer writing it fresh, and credit anything we do take, as [CONTRIBUTING.md](../CONTRIBUTING.md) requires.

| Project | What we take | Licence note |
|---|---|---|
| T3 Code | A control plane for agents, review pane, diff sources | MIT (trademark excluded) |
| Crush | Dispatch / send / status / stop for child agents | **FSL-1.1**: ideas only, no code |
| Zed and the Agent Client Protocol | ACP as the protocol between Kin and her bodies | Zed is **GPL/AGPL**: no code. The ACP spec and SDKs are Apache-2.0 |
| Warp | Command blocks, parameterized workflows | Client is **AGPL-3.0**: ideas only |
| Hermes Agent (`delegate_task`) | Delegation with a goal, context and limited tools | MIT |
| Letta | Shared, size-limited memory blocks with a single writer | Apache-2.0 (unverified) |
| Aider | Repo map for compaction | Apache-2.0 (unverified) |
| OpenHands | Agent and sandbox design | MIT core (unverified) |
| Goose | Recipes, extensions, ACP use | Apache-2.0 (unverified) |
| agentskills.io | The `SKILL.md` format | Open spec |

"Unverified" means we haven't re-checked the licence file recently. Check it before copying anything.
