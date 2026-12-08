# Roadmap

This is a direction, not a promise. What shipped through 0.11.1 is in the changelog. How the pieces fit is in `docs/architecture.md`.

## Now

Bring an organ back after it stops, show the diff on the approval card, and keep tool results in the thread.

## Next

- Ship Hermes's host inside the binary, so a helper does not depend on a Python you installed
- Run Seatbelt on a real Mac in CI
- Sign releases (minisign over the checksum file)
- Landlock, for a Linux machine without bubblewrap
- Rewind, and a worktree per thread
- A stricter per-host allowlist on top of the checkpoint's profiles
- OpenClaw as an organ
- The Rust spine (journal, broker, sandbox) in place of the TypeScript core
- Dream and Reflect that tidy memory, with your OK
- Windows
- An npm release

## Already here

Hermes's tools, OpenCode's read-only search, MCP servers, language servers, handing work to a helper from chat, the Shuttle, helper levels, the checkpoint and the Watcher, the shared pool of lessons, one memory tagged by source, and the checked release path.
