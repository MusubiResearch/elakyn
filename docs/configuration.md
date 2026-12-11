# Configuration

## Slash commands

| Command | What it does |
|---|---|
| `/connect [provider]` | Add a model provider. The key goes in a hidden field, then into your keychain. `/connect custom <id> <url> [models]` adds any OpenAI-compatible endpoint |
| `/models`, `/model` | Pick a model |
| `/disconnect <provider> [label]` | Remove a saved key |
| `/sandbox [workspace\|read-only\|strict\|off]` | Show or change the fence. Turning it off asks first |
| `/new`, `/fork`, `/rename`, `/resume`, `/dashboard` | Threads and sessions |
| `/rewind`, `/rewind <n>`, `/rewind undo` | List turns, put files and talk back to before turn n, undo that |
| `/grants`, `/revoke` | See and take back standing permissions |
| `/trust [revoke]` | This folder's trust: see it, be asked again, or forget it (also `elakyn trust --revoke [dir]` in a shell) |
| `/status [details]` | What's working, what Kin is built on (each open-source part, read live), and with details the tools behind each ability |
| `/web [tavily\|searxng <url>\|off]` | How Kin searches the web |
| `/skills`, `/adopt`, `/reject`, `/wrong` | Kin's proposals and corrections |
| `/theme` | `ink` (default) or `loom` |
| `/quit` | Leave |

## Dashboard keys

| Key | What it does |
|---|---|
| `ctrl+\` | Open or close the dashboard |
| `↑` `↓` | Select a thread |
| `enter` | Open it, or send what you typed |
| `/text` | Search threads by name, title or last reply |
| `ctrl+t` | Pin or unpin (saved per folder) |
| `o` `a` `d` | Allow once, always or deny a thread that's waiting on you |
| `esc` | Clear the box, then close |

## CLI

```sh
elakyn auth login | list | switch | logout
elakyn models
elakyn setup [--non-interactive] [--name <you>]
elakyn doctor [--json] [--no-escape-test]
elakyn spool list | add <opencode|claude|codex|grok|hermes>
elakyn update [--channel stable|next] [version] [--rollback]
elakyn uninstall [--keep-data | --yes]
elakyn --unsafe          # this launch only: spools may start where there's no OS sandbox
```

See [install.md](install.md) for the installer and these commands.

Keys are never accepted as arguments, so they never land in your shell history.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ELAKYN_HOME` | `~/.elakyn` | Where Kin keeps her state |
| `ELAKYN_BASE_URL`, `ELAKYN_MODEL`, `ELAKYN_API_KEY` | local Ollama | A model without `/connect` |
| `ELAKYN_MODELS` | | Seeds the model list, comma separated |
| `ELAKYN_OPENCODE`, `ELAKYN_OPENCODE_MODEL` | `opencode` on PATH | The OpenCode binary and its model |
| `ELAKYN_SANDBOX` | `workspace` | `workspace`, `read-only`, `strict` or `off`. Spools won't start unfenced unless this (or `/sandbox`) is `off`, or you launch with `--unsafe` |
| `ELAKYN_SANDBOX_BACKEND` | auto | Force `bwrap`, `seatbelt` or `none` |
| `ELAKYN_NETWORK` | on | `off` cuts spools off the network (Linux) |
| `ELAKYN_KEYRING` | system | `file` stores keys in a 0600 file instead |
| `ELAKYN_THEME` | `ink` | `ink` or `loom` |
| `ELAKYN_RELEASE_URL` | GitHub Releases | Where the installer and `elakyn update` download from |
| `ELAKYN_MOTION` | on | `off` stops every animation |

A saved account beats an environment variable.

## Files in `~/.elakyn`

The folder is 0700, and each file is 0600.

| File | Holds |
|---|---|
| `accounts.json` | Which providers you've connected (no keys) |
| `credentials.json` | Keys, only when `ELAKYN_KEYRING=file` |
| `grants.json`, `trusted.json`, `trusted-at.json`, `trust.json` | Permissions, folders trusted with Always (and when), memory-merge trust |
| `journal.jsonl` | Every effect, hash-chained |
| `memory.json` | What Kin remembers |
| `sessions/<folder>/<id>.jsonl` | Your threads |
| `cache/models.json` | The models.dev catalog |
| `tui.json` | Theme, sandbox mode, your name and when setup last ran |
| `install.json` | The installed version, channel and build |
| `bin/elakyn`, `bin/elakyn.old` | Links to the current and previous version |
| `versions/<version>/elakyn` | The installed binaries |
