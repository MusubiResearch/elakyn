# 0002. Kin holds the keys

Status: Accepted

## Context

You bring your own model key. Helpers such as Hermes Agent and OpenCode want "a base URL and a key" in their config or environment. A key placed there can be read, logged or sent anywhere by the helper or by anything running inside it.

## Decision

Only Kin holds keys, in the system keychain (or an owner-only file), each bound to the host it was saved for. A helper gets a lease on Kin's key relay instead: an address on Kin's loopback with a random per-run token in the path, plus a placeholder key. For each request the relay drops the helper's auth headers, adds the real key, and forwards only to the key's host. The lease ends with the run. Helpers behind the checkpoint reach the relay through it and nothing else. Details: [security-model.md](../security-model.md#how-keys-reach-agents).

## Consequences

- No helper process holds the real key. Live tests confirmed this with an environment scan of every fenced helper process and a proxy that logged which key each request carried.
- Until a run ends, anything that learns the lease address can use that one provider through Kin. A separate per-run header token is recommended (see [known issues](../known-issues.md)).
- Agents that only work with their own login (Claude Code, Codex CLI, Grok Build) aren't driven yet.
