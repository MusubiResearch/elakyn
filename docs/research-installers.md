# How Hermes Agent, OpenCode and Grok Build install themselves

Studied 2026-12-04 from the live scripts: hermes-agent.nousresearch.com/install.sh (1,350 lines), opencode.ai/install (484), x.ai/cli/install.sh (673). Copies of the scripts are in work/installers. We learn from them and don't copy them.

| | Hermes Agent | OpenCode | Grok Build |
|---|---|---|---|
| What lands | git clone + uv-managed Python venv | one prebuilt binary | one prebuilt Rust binary |
| Where | ~/.hermes, launcher in ~/.local/bin | ~/.opencode/bin | ~/.grok/bin (versioned, symlinked) |
| Platform detect | uv target triple, musl | os/arch, Rosetta→arm64, musl, non-AVX2 "baseline" | os/arch, Windows via Git Bash |
| Versions | channels stable (latest tag) / main, persisted | --version X | channels stable/alpha/enterprise, `bash -s 0.1.42` |
| Heavy deps | deferred to `hermes pm install` (node, browsers, rg) | none | none |
| System libs | checks libstdc++ (musl), libatomic, caches sudo via /dev/tty | needs tar/unzip | curl or wget, zstd/gzip |
| Config | makes ~/.hermes skeleton, .env from example, chmod 600 | XDG config | managed config with a deployment key |
| First run | `hermes setup` wizard on /dev/tty, skipped headless | none | browser login on first launch |
| PATH | idempotent lines in zshrc, zprofile, bashrc, profile, bash_profile, fish | rc file per shell, GITHUB_PATH in CI, --no-modify-path | rc file per shell, completions, never clobbers Cursor's `agent` |
| Safety | stage receipts, failure classes, JSON manifest for the desktop app | skips if same version | smoke-tests `--version` before swapping, atomic mv with .old rollback |
| Checksums | only for uv | **none** | **none** |

## What Elakyn takes
1. Ship a single binary (`bun build --compile`) like OpenCode and Grok, not a git clone. Targets: darwin-arm64, darwin-x64, linux-x64, linux-arm64, plus baseline and musl later.
2. Do what none of them do: verify SHA-256 against a signed SHASUMS file on every install (minisign next).
3. Use Grok's swap: download, smoke-test `elakyn --version`, atomic move, keep .old for rollback, versioned dir under ~/.elakyn.
4. Use Hermes's skeleton: ~/.elakyn/{threads,ledger,logs,skills}, config with 0700 dirs and 0600 files, idempotent PATH lines for every shell, `--no-modify-path`.
5. Use Hermes's sudo-once pattern, but only to offer bubblewrap on Linux. Never install it silently.
6. Run `elakyn setup` on /dev/tty after install (skipped headless or with `--non-interactive`): name, provider key into keychain, fence check, agents found.
7. Agent CLIs stay opt-in: `elakyn spool add opencode|claude|grok|hermes` runs that agent's own official installer after Kin asks.
8. Channels stable and next; `elakyn update` and `elakyn doctor`.
