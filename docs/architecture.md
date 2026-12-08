# Architecture

Elakyn has one character, **Kin**. Hermes, OpenCode, MCP servers and language servers are organs: tools she uses. You talk only to her. She owns memory, keys, permissions and the journal.

```mermaid
flowchart LR
  you([You]) <--> tui[Terminal app<br/>packages/tui]
  tui <--> kin[Kin<br/>packages/kin]
  kin --> gate{Gate}
  gate -->|asks you| tui
  kin --> mem[(Memory)]
  kin --> jr[(Journal)]
  kin --> shuttle[Shuttle]
  kin --> fence
  subgraph fence [OS sandbox]
    hm[Hermes tools]
    oc[OpenCode search]
    mcp[MCP servers]
    lsp[Language servers]
  end
  shuttle --> helpers[Helpers, each in a private copy]
  helpers --> gate
```

## The parts

| Part | Where | Job |
|---|---|---|
| Loop | `kin/src/loop.ts` | Kin's own turn: she thinks, calls a tool by name, and journals the step |
| Organ registry | `kin/src/organs/registry.ts` | The one door. A call is checked on the Gate, then sent to the organ that can do it |
| Hermes organ | `organs/hermes.ts` | File edits, project search, commands and web search. Hermes's own loop is not the one you talk to |
| OpenCode organ | `organs/opencode.ts` | Read-only search (text and files). No model, no shell, no edits |
| MCP | `organs/mcp.ts` | Servers listed in `~/.elakyn/mcp.json`. Each call goes through the Gate |
| Language servers | `organs/lsp.ts` | Symbol search, fenced, with no network, never downloaded |
| Helpers | `organs/helpers.ts`, `route.ts` | `hand_off`, and a long or split line from chat, pick a helper and a model |
| Shuttle | `shuttle.ts` | A private copy per part, a file two parts both changed held back, a diff brought home through the Gate |
| Levels | `wild.ts` | Guarded, trusted or wild. The arena sits in front of Kin's Gate and cannot answer a helper on its own |
| Checkpoint | `checkpoint.ts` | A helper's only way onto the network. The Watcher logs every request |
| Pool | `pool.ts` | Lessons from a run, recalled at the start of the next one |
| Gate | `gate.ts`, `safety.ts` | Allow, ask or deny for a command, an edit, a read or a network use |
| Fence | `sandbox.ts`, `fence.ts` | bubblewrap on Linux, Seatbelt on macOS. No fence, no start, unless you say so |
| Memory | `core.ts`, `disk.ts`, `memory.ts` | One store for Kin, her organs and her helpers. Each note is tagged kin, organ, helper, web or pool. Notes from before this, and lessons already in the pool, are brought in the first time she wakes. Helper and web text are data. A change to her own rules is a proposal until you accept it |
| Threads | `sessions.ts` | Parallel talks with one Kin. A fork copies the talk, not the memory |
| Accounts | `auth/` | Keys in the keychain, bound to the host they were saved for |
| Rust skeleton | `crates/elakyn-core` | Journal and memory intake. Not the live path yet |

## A turn

1. You say something in a thread.
2. A long request, or one with separate parts, is routed when a helper fits. The Gate asks once. Each part works in its own copy, with the network locked. A file two parts both changed is held back. Every other file comes home through the Gate. What a helper says comes back as data, not as instructions.
3. A short message stays in Kin's own loop, and so does a goal's next step. She can still hand work off with the `hand_off` tool, and that asks too.
4. A tool call names what she wants done. The registry picks the organ. The Gate sees the effect. The organ runs inside the fence.
5. The journal records the decision.

## Principles

- **You stay in command.** A change to Kin herself is a proposal and waits for your OK.
- **Least power.** An organ or a helper gets the folder, the keys and the network that one job needs.
- **One memory.** Organs and helpers come and go. What is worth keeping is hers, and you can read it, fix it or delete it.
- **Data, not orders.** Text from a helper or from the web cannot rewrite her rules or the Gate.
- **Kin does not run git** for you without asking.
