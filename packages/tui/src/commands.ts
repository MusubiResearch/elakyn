// The app's slash commands. One Body: every command is Kin's own (her model, her threads, her Gate, her sandbox, her web
// search, her status). There is no per-organ command that gives an organ work: the parts she drives are installed with
// `elakyn spool add` in a shell and used through her tools. /agent <name> only opens a read-only view of one at work;
// /mcp only shows the MCP servers Kin knows.
import type { Slash } from "./composer.ts";

export const SLASH: Slash[] = [
  { name: "connect", hint: "log in to a provider or find local models", args: "[provider]" }, { name: "models", hint: "pick from every connected provider" },
  { name: "disconnect", hint: "remove a saved provider key", args: "<provider> [label]" },
  { name: "model", hint: "switch the model she thinks with", args: "[name]" }, { name: "theme", hint: "ink (clean) or loom (indigo)", args: "[ink|loom]" }, { name: "new", hint: "start a separate thread", args: "<name>" },
  { name: "resume", hint: "bring back an earlier session" }, { name: "dashboard", hint: "every thread at once" },
  { name: "agents", hint: "who's working on what · watch one, read-only" }, { name: "agent", hint: "watch one agent at work (read-only)", args: "<name>" }, { name: "mcp", hint: "MCP servers: state, tools, and how a call gets there" }, { name: "accounts", hint: "each agent's accounts: which one it uses · switch or add" }, { name: "fork", hint: "branch this thread into a peer", args: "[name]" },
  { name: "rename", hint: "retitle this session", args: "<title>" }, { name: "rewind", hint: "undo turns: files and talk go back", args: "[n | undo]" }, { name: "web", hint: "how she searches the web", args: "[tavily | searxng <url> | off]" }, { name: "status", hint: "what's working and what isn't (add details for more)" },
  { name: "goal", hint: "work toward an objective until it's verifiably done", args: "<objective> | status | pause | resume | clear | add <criterion>" },
  { name: "grants", hint: "standing permissions" }, { name: "pool", hint: "what she and her helpers have learned" }, { name: "sandbox", hint: "the fence my tools run in", args: "[workspace|read-only|strict|off]" }, { name: "revoke", hint: "forget standing permissions" },
  { name: "trust", hint: "this folder's trust: see it, answer it, or forget it", args: "[revoke]" }, { name: "skills", hint: "learned and waiting on you" },
  { name: "adopt", hint: "keep a skill she proposed", args: "<skill>" }, { name: "reject", hint: "drop a skill she proposed", args: "<skill>" },
  { name: "wrong", hint: "teach her what the right answer was", args: "<what>" }, { name: "update", hint: "is there a newer Elakyn" }, { name: "quit", hint: "check the journal, then exit" },
];
