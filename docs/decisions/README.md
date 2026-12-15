# Decisions

Short records of design decisions, in the style of architecture decision records (ADRs). Each one says what was decided, why, and what it costs. They explain why the code is the way it is, so a change that undoes one needs a new record first.

| # | Decision | Status |
|---|---|---|
| [0001](0001-curl-only-install.md) | Install only through `curl \| bash` with a signed checksum | Accepted |
| [0002](0002-kin-holds-keys.md) | Kin holds the keys; helpers get a placeholder through the key relay | Accepted |
| [0003](0003-os-sandboxes.md) | bubblewrap on Linux and Seatbelt on macOS; no fence, no start | Accepted |
| [0004](0004-acp-helper-protocol.md) | The Agent Client Protocol (ACP) between Kin and her helpers | Accepted |
| [0005](0005-hermes-unknown-context.md) | Block Hermes when Ollama doesn't report a context size? | **Open** |

## Writing one

Copy this shape, number it next, and keep it under a page:

```markdown
# NNNN. Title

Status: Proposed | Accepted | Superseded by NNNN | Open

## Context
What forced a choice.

## Decision
What we chose.

## Consequences
What it costs, what it rules out, what to watch.
```
