# Roadmap

This is a direction, not a promise. What shipped through 0.12.1 is in the changelog. How the pieces fit is in `docs/architecture.md`.

## Now

One way in, kept simple and checked: `curl | bash` with a signed checksum. No package managers for now.

## Next

- Landlock, for a Linux machine without bubblewrap
- A worktree per thread, as an opt-in for people who want branches (Rewind works without git)
- A stricter per-host allowlist on top of the checkpoint's profiles
- OpenClaw as an organ
- The Rust spine (journal, broker, sandbox) in place of the TypeScript core
- Windows
- An npm release

## Already here

Hermes's tools, OpenCode's read-only search, MCP servers, language servers, handing work to a helper from chat, the Shuttle, helper levels, the checkpoint and the Watcher, the shared pool of lessons, one memory tagged by source, the checked release path, Hermes's host inside the binary, organs that restart after they stop, diffs on approval cards, tool results kept for the next turn, Seatbelt tested on a real Mac in CI, signed releases, Rewind (files and talk back to before any turn, no git), Dream and Reflect tidying memory while you're idle, the agents sidebar with a live read-only view, and accounts for every agent.
