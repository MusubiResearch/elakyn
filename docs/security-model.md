# Security model

Elakyn runs other agents on your computer. Assume any spool, model or repository can be hostile, and fence it.

## Layers

1. **OS sandbox.** Each spool runs in bubblewrap on Linux or Seatbelt on macOS.
   - `workspace` (default): write the project and temp, read the rest.
   - `read-only`: write nothing but temp.
   - `strict`: refuses to start with no sandbox.
   - `off`: asks you first.

   **Fence first:** a spool won't start where there's no sandbox. Kin says why and how to get one. You can let it start anyway, either for one launch with `elakyn --unsafe` or by turning the sandbox off in your config. `strict` never runs unfenced. `elakyn doctor` runs a real escape test.

   In every mode, `~/.elakyn`, SSH and cloud key folders are hidden, and `.git/config`, `.git/hooks` and `.git/info` are read-only.
2. **The Gate.** Commands, edits outside the project, config that can run code, secret-looking files and network use are asked first. Paths are checked after resolving symlinks.
3. **Grants.** "Always" is offered only for a plain command with no chaining, pipes or substitutions, and only for one project. You can see and revoke grants with `/grants` and `/revoke`.
4. **Folder trust.** Kin's tools don't start in a folder until her Gate has asked you once: Allow once (this launch), Always (kept in Kin's own `~/.elakyn/trusted.json`) or Deny (no tools, and no agent process starts). Trust is fingerprinted against the files that make tools run code on their own, so a changed config asks again. `/trust revoke` or `elakyn trust --revoke` forgets it.
5. **Keys.** Keys go into the system keychain through a hidden field. They never go in argv, chat, the journal, memory or a spool's environment unless that spool needs them. They're bound to their provider's host and redacted from anything written down.
6. **Output.** Terminal escape sequences from models and tools are stripped before they reach your screen.
7. **Journal.** Every effect is written to a hash-chained journal you can verify. A refused spool start is journaled too.
8. **Install.** The installer checks every download against `SHASUMS256.txt` and refuses on a mismatch. It runs the new binary before switching to it, and it never installs bubblewrap or an agent without asking.

## Not done yet

- Signed checksums (minisign) for releases
- A Landlock fallback for Linux without bubblewrap
- A per-host network allowlist, so a spool reaches only its model provider
- Windows (AppContainer)
- Seatbelt tested on real Macs
- Signed releases

Found a hole? See [SECURITY.md](../SECURITY.md).
