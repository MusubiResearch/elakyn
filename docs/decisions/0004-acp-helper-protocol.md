# 0004. ACP as the helper protocol

Status: Accepted

## Context

Kin needs to drive whole agents (Hermes Agent today, OpenCode and others later) without writing a custom adapter for each. Each agent has its own CLI, output format and permission prompts.

## Decision

Kin talks to helper agents over the Agent Client Protocol (ACP), as a client. Hermes runs as `hermes acp`. The agent's permission requests are bridged to Kin's Gate, so you approve everything in one place. We implement the open spec ourselves (the spec and SDKs are Apache-2.0); we don't copy Zed's code, which is GPL/AGPL.

## Consequences

- One protocol for every body: streaming, tool calls, permissions and plans come with it.
- `spools/acp.ts` is generic, but the helper runner still only accepts Hermes. A generic runner is roadmap item [P1.1](../roadmap.md#p1-one-mind).
- Agents without ACP need an adapter, or wait.
