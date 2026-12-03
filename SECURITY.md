# Security

Elakyn runs other coding agents on your machine, so security bugs matter more here than in most projects.

## Reporting a vulnerability

Please don't open a public issue. Email **vektraindustries@proton.me** with "Elakyn security" in the subject, what you found, and how to reproduce it. You'll get a reply within 3 days. Once the repository is public, GitHub's private vulnerability reporting (Security → Report a vulnerability) works too.

## What's in scope

- Escaping the OS sandbox (`packages/kin/src/sandbox.ts`) or the permission Gate (`gate.ts`, `safety.ts`).
- A spool (OpenCode, Hermes, …) doing something Kin didn't approve.
- Keys leaking: to the screen, the model, session files, the journal, memory, logs or another host.
- A repository's files making Elakyn or a spool run code without folder trust.
- Terminal escape injection through model or tool output.

## How Elakyn is built to be safe

See `02_design/12_security.md` in the design package. In short: an OS sandbox around every spool, a Gate that asks before commands and network, grants scoped per project, folder trust for repo config that runs code, keys only in the system keychain and never in argv or chat, and no listening ports.
