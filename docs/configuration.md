# Configuration

## Slash commands

| Command | What it does |
|---|---|
| `/connect [provider]` | Add a model provider. The key goes in a hidden field, then into your keychain. `/connect custom <id> <url> [models]` adds any OpenAI-compatible endpoint |
| `/models`, `/model` | Pick a model |
| `/disconnect <provider> [label]` | Remove a saved key |
| `/sandbox [workspace\|read-only\|strict\|off]` | Show or change the fence. Turning it off asks first |
| `/new`, `/fork`, `/rename`, `/resume`, `/dashboard` | Threads and sessions |
| `/agents`, `/agent <name>` | Pick an agent to watch, or open one by name (`/agent hermes`, `/agent opencode`, `/agent github` for an MCP server). The view is read-only |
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

## Agents

The sidebar's **agents** section lists every agent Kin drives: Hermes Agent, OpenCode, each MCP server in `~/.elakyn/mcp.json`, and any language server she started. They appear once her tools have started (on first use).

| Mark | Means |
|---|---|
| spinner, then what and where (`run npm test`, `in main`) | Working: it is running one of Kin's steps right now |
| `●` | Idle: up, nothing running |
| `○` with `down` | It was started and isn't answering |
| `○` with `not installed` | Kin looked for it and didn't find it (`elakyn spool add <agent>` installs one) |
| `·` with `off` | Tools are off for this launch |

The state comes from the steps themselves (each one starts after the Gate allows it and ends when the agent answers), and from the same checks `/status` runs.

| Key | What it does |
|---|---|
| click, then click again (or double-click) | Open that agent's view |
| `/agents` or ctrl+p → Agents | Pick one from a list, then `enter` |
| `↑` `↓`, `pgup` `pgdn` | Scroll the view |
| `esc` (or `q`) | Back to Kin |
| `ctrl+\` | Leave the view for the dashboard |

The view shows each step this launch: what ran, in which thread, how long it took, its fence and journal number, and what it printed (cleaned, secrets removed). Output appears when the agent answers, since agents reply once per step. You only watch: nothing you type reaches the agent, and every permission still goes through Kin's Gate. A Gate question closes the view so you can answer it. The dashboard also names the agent running a working thread's step.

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
