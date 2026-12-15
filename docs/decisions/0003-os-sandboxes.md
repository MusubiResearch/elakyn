# 0003. OS sandboxes: bubblewrap and Seatbelt

Status: Accepted

## Context

Helpers and organs run code, edit files and reach the network. A permission prompt alone doesn't stop a tool from doing something it wasn't asked to do. We wanted a fence from the operating system, with nothing to install beyond what the OS already offers.

## Decision

On Linux, organs, helpers and MCP servers run inside bubblewrap (`bwrap`). On macOS they run under Seatbelt (`sandbox-exec`). Each sees only its folder and the paths it needs, and gets no network unless the checkpoint lets a request through. If no sandbox is available, spools don't start unless you turn the sandbox off or launch with `--unsafe`. Wild mode never runs unfenced.

## Consequences

- Linux needs bubblewrap, and on some distributions unprivileged user namespaces enabled.
- Seatbelt is tested in CI on macOS runners on every change, but not yet by hand on a Mac.
- No Windows support yet, and no fallback for Linux without bubblewrap. Landlock is on the roadmap's "Later" list.
