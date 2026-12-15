# Security

Elakyn runs other coding agents on your machine, so security bugs matter more here than in most projects.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub's private vulnerability reporting: [Report a vulnerability](https://github.com/MusubiResearch/elakyn/security/advisories/new) (or Security → Report a vulnerability). You can also email **security@musubiresearch.com** with "Elakyn security" in the subject. Include what you found and how to reproduce it. This is maintained by volunteers, so there is no guaranteed response time, but reports are read and taken seriously.

## What's in scope

- Escaping the OS sandbox (`packages/kin/src/sandbox.ts`) or the permission Gate (`gate.ts`, `safety.ts`).
- A spool (OpenCode, Hermes, …) doing something Kin didn't approve.
- Keys leaking: to the screen, the model, session files, the journal, memory, logs or another host.
- A repository's files making Elakyn or a spool run code without folder trust.
- Terminal escape injection through model or tool output.
- The installer or release signing (`scripts/install.sh`, `.github/workflows/release.yml`): anything that gets an unsigned or altered build installed.

## After you report

The report stays private in its GitHub advisory while it's fixed. The fix ships in a new release, and the advisory is published with credit to you unless you'd rather stay anonymous. Elakyn is young: no advisory has been published yet, and only the latest release gets fixes.

## How Elakyn is built to be safe

In short: an OS sandbox around every spool, a Gate that asks before commands and network, grants scoped per project, folder trust for repo config that runs code, keys only in the system keychain and never in argv or chat, and nothing listening beyond this machine's loopback (the key relay and the helper bridges bind `127.0.0.1` or a Unix socket). The full picture is in [docs/security-model.md](docs/security-model.md), and what Elakyn sends over the network is in [docs/privacy.md](docs/privacy.md).
