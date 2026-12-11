# Configuration

## Slash commands

| Command | What it does |
|---|---|
| `/connect [provider]` | Add a model provider. The key goes in a hidden field, then into your keychain. `/connect custom <id> <url> [models]` adds any OpenAI-compatible endpoint |
| `/models`, `/model` | Pick a model |
| `/disconnect <provider> [label]` | Remove a saved key |
| `/sandbox [workspace\|read-only\|strict\|off]` | Show or change the fence. Turning it off asks first |
| `/new`, `/fork`, `/rename`, `/resume`, `/dashboard` | Threads and sessions |
| `/agents`, `/agent <name>` | Pick an agent to watch, or open one by name (`/agent hermes`, `/agent opencode`). The view is read-only |
| `/mcp` | The MCP servers Kin knows: state, tools, and how a call gets there. Read-only |
| `/accounts` | Each agent's accounts: which one it uses, switch (`enter`) or add one (`a`). See [Accounts](#accounts) |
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

The sidebar's **agents** section lists the coding agents Kin drives: Hermes Agent, OpenCode, and the Hermes helpers behind a hand-off. MCP servers and language servers aren't agents, so they aren't listed here (`/mcp` shows the MCP servers). Agents appear once her tools have started (on first use).

| Mark | Means |
|---|---|
| spinner, then one short line (`run npm test`, or `run ls · main` when the thread fits) | Working: it is running one of Kin's steps right now. The line is cut to the sidebar with `…` |
| `●` | Idle: up, nothing running (no second line) |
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

## MCP servers

`/mcp` (or ctrl+p → MCP servers) opens a read-only popup of every MCP server in `~/.elakyn/mcp.json`:

- its state: `up`, `down` (with why and one line on the fix), `not started` (they start with Kin's tools, on first use) or `off`
- how many tools it serves; `enter` lists them with the server's own one-line description
- the route a call takes, for example `via Kin · fenced (bwrap) · no network · through the Gate`
- `calling <tool>` while one of its calls is running

The route is what the code does. Kin's own MCP client starts each server over stdio inside her fence, with no network unless its entry names a checkpoint profile (then `network via Kin's checkpoint (locked)`, and every request goes through her checkpoint). Every call goes through the registry, which asks the Gate first, and the output comes back cleaned with secrets removed. No MCP server reaches Kin through Hermes Agent or OpenCode: she starts Hermes Agent's tools without its MCP support, uses only OpenCode's code search, and starts helpers with no MCP servers. If Hermes Agent's or OpenCode's own config lists MCP servers, `/mcp` names them (names only) and says Kin doesn't use them.

The popup never shows a server's arguments or env, only the command's name. MCP steps still show as rows in the chat as before.

| Key | What it does |
|---|---|
| `↑` `↓` | Pick a server |
| `enter` (or `→`) | Show or hide its tools |
| `esc` (or `q`) | Close |

## Accounts

Every agent Kin works with can have several accounts, and you pick which one it uses: Kin's brain, Hermes Agent, OpenCode, and any agent you add later with `elakyn spool add`. (The idea is Orca's "AI Provider Accounts".) An account is an API key for one provider from the catalog, such as OpenCode Zen, OpenRouter, Anthropic or OpenAI. Each agent also has **System default**:

| Agent | System default | How a key reaches it |
|---|---|---|
| Kin's brain | your `/connect` logins and environment keys | Kin calls the provider herself. The key never leaves her process |
| Hermes Agent (the helpers behind a hand-off) | Kin's login for the helper's model provider | Through Kin's key relay: Hermes gets a local address and a placeholder key |
| OpenCode (when it runs as an agent) | OpenCode's own login (`opencode auth login`) | A named account goes through Kin's key relay: OpenCode's config points that provider at a local address with a placeholder key. With System default, Kin adds nothing |
| Claude Code, Codex CLI, Grok Build | their own login | Kin doesn't drive them yet. Accounts you add are kept for later, and no key is handed to them |

An agent uses its active account whenever it talks to that account's provider. For any other provider it uses System default. Switching takes effect on the agent's next request. Nothing restarts.

Hermes Agent's tools (edit, search, shell, web) and OpenCode's code search use no model, so their accounts only matter for the Hermes helpers and for OpenCode running as an agent. The sidebar shows an agent's active account dimly, next to its name, when it fits.

```sh
elakyn accounts                                   # every agent, its accounts (last four characters + host), the active one marked
elakyn accounts add <agent> [provider] [--name n] # the key is typed hidden or piped in, never an argument
elakyn accounts use <agent> <account|system>      # switch; "system" goes back to System default
elakyn accounts remove <agent> <account>          # deletes the key from the keychain too
```

In the app, `/accounts` (or ctrl+p → Accounts) opens the same list. `↑` `↓` pick a row, `enter` makes it active, `a` adds an account for that agent (the key goes in a hidden field) and `esc` closes. Keys are only ever shown as their last four characters, with the host they're bound to.

`elakyn spool add <agent>` offers to add an account once the agent is installed.

## CLI

```sh
elakyn auth login | list | switch | logout
elakyn models
elakyn accounts [add <agent> [provider] | use <agent> <account|system> | remove <agent> <account>]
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
| `agent-accounts.json` | Each agent's accounts: name, provider, the host its key is bound to, which one is active (no keys) |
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
