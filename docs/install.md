# Installing Elakyn

```bash
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash
```

That address serves `scripts/install.sh` from this repository. The installer downloads one prebuilt binary, checks it, and puts it in `~/.elakyn`. It doesn't need Bun, Node or git, and it sends nothing anywhere: its only requests are the two downloads.

## What it does

1. **Picks your build.** It reads your OS and CPU. An arm64 Mac running the shell under Rosetta still gets the arm64 build. Alpine and other musl systems get a `-musl` build. x64 CPUs without AVX2 get a `-baseline` build.
2. **Downloads it** from [GitHub Releases](https://github.com/MusubiResearch/elakyn/releases), along with `SHASUMS256.txt`.
3. **Checks the signature, then the SHA-256.** `SHASUMS256.txt` must be signed by Elakyn's release key (checked with minisign, OpenSSL 3, or the Elakyn you already have), and the download must match its checksum. If either fails, it stops and installs nothing. `ELAKYN_REQUIRE_SIGNATURE=1` refuses to install when nothing here can check the signature.
4. **Runs the new binary's `--version`** before using it. If that fails, it stops and nothing changes.
5. **Installs into `~/.elakyn/versions/<version>/elakyn`** and points `~/.elakyn/bin/elakyn` at it with an atomic rename. The previous link stays as `~/.elakyn/bin/elakyn.old`.
6. **Makes `~/.elakyn`** (`bin`, `versions`, `sessions`, `skills`, `logs`, `cache`) with 0700 folders and 0600 files.
7. **Adds `~/.elakyn/bin` to your PATH:**
   - zsh: `.zshrc` and `.zprofile`
   - bash: `.bashrc` and `.profile`, plus `.bash_profile` and `.bash_login` if you already have them
   - fish: `conf.d/elakyn.fish`
   - GitHub Actions: `$GITHUB_PATH`

   Each line is written once and marked `# added by the elakyn installer`. Running the installer again adds nothing.
8. **Offers bubblewrap on Linux** if it's missing. Kin won't start a spool without a sandbox, so the installer shows the exact install command for your package manager (apt, dnf, yum, pacman, zypper or apk) and asks one y/N question on your terminal. It never installs bubblewrap silently, and with `--non-interactive` it only prints the command.
9. **Runs `elakyn setup`** if there's a terminal: your name, a model provider, a fence check, and the agents it found.

## Options

```bash
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s 0.9.0                 # a pinned version
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --channel next     # the next channel
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --no-modify-path   # leave shell files alone
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --non-interactive  # ask nothing (CI)
curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --from-source      # clone and run with Bun
```

| Option or variable | What it does |
|---|---|
| `[version]`, `ELAKYN_VERSION` | Install this version (`0.9.0` or `v0.9.0`) |
| `--channel stable\|next`, `ELAKYN_CHANNEL` | `stable` is the latest release. `next` is the rolling prerelease tagged `next`. The channel is remembered for `elakyn update` |
| `--no-modify-path` | Don't touch shell files or `GITHUB_PATH` |
| `--non-interactive` | Ask nothing: no bubblewrap offer and no setup. This is automatic when there's no terminal or `CI` is set |
| `--from-source` | The old path: clone into `~/.elakyn/src`, install Bun if it's missing, and run from source |
| `--rollback` | Go back to the version you had before |
| `ELAKYN_HOME` | Install somewhere other than `~/.elakyn` |
| `ELAKYN_RELEASE_URL` | Download releases from somewhere else, laid out like GitHub's (`latest/download/…`, `download/v0.9.0/…`, `download/next/…`). `file://` works |
| `ELAKYN_BASE_URL` | Accepted in place of `ELAKYN_RELEASE_URL` when it's a `file://` path or ends in `/releases`. Elakyn also uses this name for your model endpoint, so any other value is ignored here |
| `ELAKYN_TARGET` | Force a build, such as `linux-x64-baseline` |

The installer needs bash and curl (or wget), plus `tar` and `sha256sum` (or `shasum`, or `openssl`). On Alpine, run `apk add bash curl` first.

## Builds

| Build | For |
|---|---|
| `darwin-arm64` | Apple silicon Macs |
| `darwin-x64`, `darwin-x64-baseline` | Intel Macs (baseline for CPUs without AVX2) |
| `linux-x64`, `linux-x64-baseline` | x64 Linux with glibc |
| `linux-arm64` | arm64 Linux with glibc |
| `linux-x64-musl`, `linux-x64-musl-baseline`, `linux-arm64-musl` | Alpine and other musl systems |

Each file is `elakyn-<build>.tar.gz` and holds `elakyn` plus `THIRD_PARTY/`, the licences of what's built in. Native Windows isn't supported yet. Use WSL2.

## After installing

```bash
elakyn setup                     # run the first-run steps again, any time
elakyn doctor                    # check the install; --json for scripts
elakyn spool add opencode        # install an agent with its own installer (asks first)
elakyn update                    # newest on your channel; --channel next to switch
elakyn update --rollback         # back to the version before
elakyn uninstall                 # remove Elakyn; asks before deleting threads and the ledger
```

`elakyn doctor` checks the version and channel, your PATH, the fence (a sandbox exists, and a real write outside the project is blocked), the keychain, your provider keys, the agents on your PATH, the permissions on `~/.elakyn`, and free disk space. Each check gets ✓, ⚠ or ✗ with a one-line fix. It exits 1 if anything is ✗.

`elakyn spool add <agent>` shows the command each agent's makers publish, and runs it only after you say yes:

| Agent | Command |
|---|---|
| `opencode` | `curl -fsSL https://opencode.ai/install \| bash` |
| `claude` | `npm install -g @anthropic-ai/claude-code` |
| `codex` | `npm install -g @openai/codex` |
| `grok` | `curl -fsSL https://x.ai/cli/install.sh \| bash` |
| `hermes` | `curl -fsSL https://hermes-agent.nousresearch.com/install.sh \| bash` |

OpenCode runs as a spool today. The others can sit alongside Kin, and they join the rack in later releases.

## The fence comes first

A spool doesn't start without bubblewrap (Linux) or Seatbelt (macOS). When there's none, Kin says why and what to do. There are two ways past that, and both are your call:

- `elakyn --unsafe` lets spools start without a sandbox, for that launch only. Strict mode still refuses.
- Turn the sandbox off in your config (`/sandbox off`, `"sandbox": "off"` in `~/.elakyn/tui.json`, or `ELAKYN_SANDBOX=off`). Spools then run with your full access, and the Gate is the only thing in the way.

## Uninstalling

`elakyn uninstall` removes `~/.elakyn/bin`, `~/.elakyn/versions`, the cache, logs and `install.json`, plus the PATH lines the installer wrote, and only those lines. Then it asks before deleting your threads and Kin's ledger (`sessions/`, `journal.jsonl` and `memory.json`). Use `--keep-data` to skip the question and keep them, or `--yes` to delete them. Your settings and saved provider accounts stay in `~/.elakyn` until you delete the folder. Keys in your OS keychain are under the service name `elakyn`.

## Cutting a release (maintainers)

```bash
scripts/build-release.sh                       # all nine builds into dist/, plus dist/SHASUMS256.txt
scripts/build-release.sh linux-x64 linux-arm64 # just these
```

`build-release.sh` runs `bun build --compile` once per build, through `scripts/build-release.ts`. OpenTUI draws with a native library that ships as one npm package per platform. The build embeds the target's own library in the binary (Bun extracts it at run time) and swaps the other platforms' imports for stubs. Packages `bun install` skipped (the musl ones) are fetched from npm and checked against the registry's sha512 before use. Builds that match the build machine are run before they're packed (`--version`, `help`, `doctor --json`).

Upload every `elakyn-*.tar.gz` and `SHASUMS256.txt` to a GitHub release tagged `v<version>`. For the next channel, update the assets on the prerelease tagged `next`. The OpenTUI native library is MIT AND LGPL-2.1-or-later. Its licences ship in `THIRD_PARTY/`, and `OPENTUI_LIB_PATH` lets anyone run Elakyn with their own build of that library.

Not done yet: signing `SHASUMS256.txt` (minisign), and a release workflow in CI.

## Other ways to install

`curl | bash` is the main way in, and the only one that checks the release signature. These pin each download's SHA-256
and update through their own tool, so `elakyn update` points you there instead of adding a second copy:

```sh
brew install musubiresearch/tap/elakyn    # macOS and Linux
paru -S elakyn-bin                        # Arch, Omarchy and friends (any AUR helper)
npm i -g elakyn                           # or: bun add -g elakyn
```

