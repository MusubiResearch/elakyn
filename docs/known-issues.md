# Known issues

Rough edges we know about, as of v0.13.0 plus [PR #22](https://github.com/MusubiResearch/elakyn/pull/22). Each one says what happens and, where there is one, the roadmap item that fixes it. Security problems don't go here: see [SECURITY.md](../SECURITY.md).

## Models and turns

- **A small model's tool call printed as text ends the turn.** Small local models sometimes print a tool call as JSON in their reply instead of making the call. Kin treats that reply as a finished turn. A reply cut off by the token limit is also treated as finished. Fix: [P2.1, P2.3](roadmap.md#p2-small-model-reliability).
- **No compaction.** Nothing counts tokens or summarizes old turns. History, tool notes and tool results grow until a small context window (16K on many local setups) overflows, and Ollama trims silently. Fix: [P2.6](roadmap.md#p2-small-model-reliability).
- **The tool check isn't re-run on `/model`.** PR #22 saves setup's tool check per model and base URL, but switching models inside the app leaves the new one unchecked, so small models don't qualify for helpers until setup runs again. Fix: [P2.7](roadmap.md#p2-small-model-reliability).

## Helpers

- **OpenCode can't be a helper yet.** OpenCode works as read-only search, but only Hermes Agent can take a hand-off. Fix: [P1.1](roadmap.md#p1-one-mind).
- **Hand-offs from chat are routed by regex.** Before Kin reads your message, a pattern match on its length and wording ("implement", "research", "and also") can send it to a helper, so a small change can trigger a hand-off and an approval card. Fix: [P1.5](roadmap.md#p1-one-mind).
- **`lastAsk` is shared across threads.** Threads that run at once share one model loop, so pool tips chosen for one thread can come from another thread's last request. Fix: [P1.7](roadmap.md#p1-one-mind).
- **The relay address works like a pass during a run.** A helper reaches its model through `http://127.0.0.1:<port>/<lease>/...`, where the lease is a random token made for that run and dropped when it ends. Until then, anything that learns the address can use that one provider, as that account, through Kin. The real key never leaves Kin. Recommendation: also require a separate per-run token in a header, so the address alone isn't enough.
- **Hermes Agent 1.0.3 is untested.** It was released on 2026-12-12. The last live test used 1.0.2.

## Providers and accounts

- **OpenCode Zen as Kin's brain is unverified.** Zen's free models only answer inside the OpenCode app; called directly they return a free-usage-limit error. Kin now explains that a Zen API key is needed, but the path with a paid Zen key hasn't been tested live.
- **Claude Code, Codex CLI and Grok Build accounts are saved but not used.** You can add accounts for them, and they are kept for later, but Kin doesn't drive these agents yet and hands them no key.

## Platforms and release

- **Seatbelt is tested only in CI.** The macOS sandbox tests (escape, scratch folders, the live checkpoint) run on CI's macOS runners on every change. Nobody has run Elakyn by hand on a Mac yet.
- **The hosted installer lags `main`.** `https://elakyn.musubiresearch.com/install.sh` is an older copy of `scripts/install.sh` without the signature check, and there's no workflow that deploys it yet. The installer in this repo verifies the signature; the hosted copy needs updating and a deploy step.
- **One release-flow test is flaky.** `the admit check refuses bad claims` in `packages/tui/test/release-flow.test.ts` has failed once locally and passed on rerun and in CI. Cause not found yet.
