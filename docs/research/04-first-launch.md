# First launch: how Kin meets you (design, 2026-12-06)

## What the others do
- **Grok Build:** the first launch is a single sign-in screen (Cursor/SSO, Grok account, API key). Esc continues signed out, with a banner saying /login signs in, and every prompt is refused until you do. Headless use gets `grok login --device-auth` or `XAI_API_KEY`. `grok inspect` lists what it loaded in this folder (instructions, skills, hooks, MCP). Suggested first prompts: "Explain this repo." and "@file walk me through this".
- **Hermes Agent:** `hermes setup` is a wizard for provider, model and tools. Memory is two small capped files, USER.md (1,375 chars) and MEMORY.md (2,200 chars), frozen into the prompt at session start, and a background review writes them after each turn. Personality lives in SOUL.md.
- **Hark:** no wizard. It asks at most two questions and saves what you say silently into a strict profile block (name, preferred name, pronouns, work and so on). It shows one feature per reply, only when it fits what you just did, and drops each item once offered. It never asks a question only to fill the profile.

## Kin today
`elakyn setup` is a separate shell command (name, provider key, fence, what's installed). The app opens on the wordmark with a brief or a hello, so a new user who just types `elakyn` gets no setup at all.

## The design: setup is a conversation, not a wizard
1. **Local first, then your own key (Pablo, 2026-12-06).** There's no free hosted brain. At first launch, Kin probes for local runtimes (`probeLocal`: Ollama, LM Studio, vLLM). If one is running with a model, she uses it, with no key and nothing leaving the machine. If none is found, her brain card offers two ways in: (a) install Ollama and pull a recommended tool-capable model (asks first, shows the size), or (b) /connect your own key (hidden, into the keychain). Until one is chosen, she can still show /status and help with setup, but she makes no model calls.
   Caveat from Hermes's docs: small local models (under about 30B) often claim tool calls they never make. The recommended pick must pass a live tool-call check before Kin marks her hands as ok.
2. **Her first message** (only when `~/.elakyn/user.md` is missing): "I'm Kin. I'll work in this folder with you. What should I call you?" One question.
3. **Three beats, each asked only when a turn needs it,** never all at once:
   - name: the first turn;
   - brain: settled at launch by the local probe, or by the brain card above;
   - fence: the first time a tool is needed and bubblewrap is missing, the Gate's card says so with the install line.
4. **Folder hello.** In a new folder: one line from a read-only look (README, languages, whether git is there) plus an `inspect`-style note of anything that can run on its own (hooks, MCP, .envrc). This reuses `harnessConfigIn`, and the folder trust card follows.
5. **Two starter prompts** shown as chips under her hello: "Explain this folder" and "What can you do here?" The second answers from /status.
6. **Memory like Hermes, rules like Hark.** `~/.elakyn/user.md` is a capped profile (name, how you like answers, languages, standing rules). It's written silently from what you say, never asked for just to fill it, and shown and editable with `/me`.
7. **Feature hints:** at most one per reply, each shown once ever (/status, /trust, /connect, Gate's "always", resume with -c), tracked in `~/.elakyn/hints.json`.
8. **Re-runnable:** `elakyn setup` stays for people who want the wizard, and `/me reset` starts the hello again.

## Tests to write first (no false code)
- With no user.md, the first launch shows the name question; a second launch doesn't.
- A running Ollama with a model is picked up at first launch with no key; with no local runtime and no key, the brain card shows and no model call is made.
- The recommended local model passes a live tool-call check, or the hands row says it can't use tools.
- The bwrap-missing card appears on the first tool call, not at launch.
- Each hint shows at most once across launches.
- user.md never holds a key: the intake secret filter runs on every write.
