# Contributing to Elakyn

Thanks for wanting to help. Elakyn is young, so small, focused changes land fastest.

**Start here:** [docs/handoff.md](docs/handoff.md) maps the code, lists the rules that must not break, and shows how to test against a real local model. [docs/roadmap.md](docs/roadmap.md) is what's left to do, [docs/known-issues.md](docs/known-issues.md) is what's rough today, and [docs/decisions/](docs/decisions/README.md) explains past choices.

1. **Open an issue first** for anything bigger than a bug fix, so we agree on the shape before you build it. For a roadmap item, use the **Roadmap item** template and put the item's ID (like `P2.1`) in the title.
2. **Fork, branch, and keep the change small.** One idea per pull request.
3. **Run the tests:** `cd packages/kin && npm test` and `cd packages/tui && bun test`. CI runs both, and `main` only takes green changes.
4. **Never weaken the fence.** Changes to the Gate, the sandbox, key handling or folder trust need a test that shows the attack they stop or allow.
5. **Ideas, not code.** Re-implement ideas from other projects. No copied code from projects whose licence isn't MIT, Apache-2.0, BSD or ISC. Say where an idea came from in the PR.

Security bugs go through [SECURITY.md](SECURITY.md), not public issues.

By contributing, you agree that your work is released under this project's licence.
