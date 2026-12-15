# What Elakyn sends

Elakyn has no telemetry. There's no analytics, crash reporting or usage counting in the code, and nothing is sent to Musubi Research. There's no Elakyn account, server or paid tier: you bring your own model and your own keys.

What does leave your machine, and when:

| What | Where it goes | When | What's in it | Turn it off |
|---|---|---|---|---|
| Your turns | The model provider you picked (Anthropic, OpenAI, OpenRouter, a custom URL…) | Every turn | Your messages, the files and tool output Kin puts in context, your key in a header | Use a local model (Ollama and other local runtimes stay on this machine) |
| Model list and key check | That provider's `<base>/models` | When you pick a model or add a key | Your key in a header | Don't use those commands |
| Local runtime probe | Loopback and private-network addresses only | When you connect a provider | Nothing; no key | — |
| Provider catalog | `https://models.dev/api.json` | At most once a day. In the app the Gate asks first; `elakyn auth` and setup fetch it because you ran them | A plain GET | Deny it at the Gate |
| Update check | `https://api.github.com/repos/MusubiResearch/elakyn/releases/latest` | At most once a day at startup, and only if the Gate already allows that host (it never asks for this) | A plain GET with `user-agent: elakyn` | `ELAKYN_NO_UPDATE_CHECK=1` |
| Updates | GitHub Releases | Only when you run `/update` or `elakyn update` | Downloads the release and its signed checksums | Don't run it |
| Web search | Tavily (`api.tavily.com`) or your own SearXNG | Only after you turn it on with `/web` | Your search queries and the pages to extract; your Tavily key if you saved one | `/web off` |
| Helpers and MCP servers | Their model and whatever their network profile allows | When you hand them a job | Whatever the helper sends | Network use is asked at the Gate; with a network profile the fence has no network of its own and every connection goes through Kin's checkpoint and the Watcher's log ([security model](security-model.md#the-checkpoint-and-the-watcher)) |

Keys only ever go to the host they were saved for. Agents Kin runs (Hermes Agent, OpenCode) have their own settings and policies. Kin runs OpenCode with no network, and Hermes Agent's network use during a job is fenced as above.

Everything else stays in `~/.elakyn`: sessions, the journal, memory, grants and the pool. See [configuration.md](configuration.md) for the files.

If you find Elakyn sending something this page doesn't list, that's a bug: please report it (privately, per [SECURITY.md](../SECURITY.md), if it leaks anything sensitive).
