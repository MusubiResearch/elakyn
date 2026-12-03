# Architecture

Elakyn has one character, **Kin**, and many **spools**. A spool is a full coding agent (OpenCode, Hermes, OpenClaw…) that Kin runs headless and talks to over the [Agent Client Protocol](https://agentclientprotocol.com). Kin owns everything that should outlive a single agent: your memory, your keys, your permissions and the journal.

```mermaid
flowchart LR
  you([You]) <--> tui[Terminal app<br/>packages/tui]
  tui <--> kin[Kin<br/>packages/kin]
  kin --> gate{Gate}
  gate -->|asks you| tui
  kin --> mem[(Memory)]
  kin --> jr[(Journal)]
  kin --> keys[(Keychain)]
  kin -->|ACP| fence
  subgraph fence [OS sandbox]
    oc[OpenCode spool]
    hm[Hermes spool · next]
  end
  oc --> model[(Model provider)]
```

## The parts

| Part | Where | Job |
|---|---|---|
| Loop | `kin/src/loop.ts`, `core.ts` | Kin's turn cycle: read, think, act through the Gate, journal |
| Threads & sessions | `kin/src/sessions.ts` | Parallel threads of one Kin. Sessions save as you talk; fork copies the talk, not the memory |
| Gate | `kin/src/gate.ts`, `safety.ts` | Decides allow, ask or deny for every command, edit, read and network use |
| Trust | `kin/src/trust.ts` | Folder trust: a repo's own config can't run code until you trust it |
| Sandbox | `kin/src/sandbox.ts` | Wraps each spool in bubblewrap (Linux) or Seatbelt (macOS) |
| Spools | `kin/src/spool.ts`, `spools/acp.ts`, `spools/opencode.ts` | Start, speak to and stop agents over ACP; answer their permission asks through the Gate |
| Accounts | `kin/src/auth/` | Provider catalog (models.dev), keychain storage, host-bound keys |
| Boot & idle | `boot.ts`, `dream.ts`, `reflect.ts`, `chores.ts` | Wake summary; idle work that never interrupts, sends or spends |
| Disk | `kin/src/disk.ts` | `~/.elakyn` state, 0700 folders and 0600 files |
| Rust skeleton | `crates/elakyn-core` | Journal, effect broker and memory intake, to replace `DevCore` through napi-rs |

## A turn with a spool

1. You ask Kin something in a thread.
2. Kin picks a spool and starts it inside the sandbox, with a minimal environment and no keys it doesn't need.
3. The spool works. When it wants to run a command or edit a file, it asks over ACP.
4. Kin's Gate answers from your grants, or asks you on an approval card that shows the exact command or diff.
5. Every effect is journaled. What Kin learns goes to memory, tagged with the spool it came from.

## Principles

- **Humans stay in command.** Self-changes are proposals and wait for your OK.
- **Least power.** "Always" grants are offered only for plain commands, scoped to one project.
- **One memory.** Spools come and go, and Kin remembers across all of them.
- **Kin never runs git** for you without asking.
