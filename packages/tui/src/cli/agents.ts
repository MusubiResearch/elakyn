// The agent CLIs Kin can work alongside, and each one's own official installer. Kin never installs one by itself:
// `elakyn spool add <agent>` shows the command and runs it only after you say yes.
import { spawnSync } from "node:child_process";
import { resolveBin } from "../../../kin/src/safety.ts";

export interface Agent { id: string; name: string; bin: string; install: string; from: string; needs?: string; spool: boolean
  /** What Kin drives of it as her own tools today (shown in setup and doctor --details only). Unset: she doesn't yet. */
  drives?: string; license?: string }
export const AGENTS: Agent[] = [
  { id: "opencode", name: "OpenCode", bin: "opencode", install: "curl -fsSL https://opencode.ai/install | bash", from: "https://opencode.ai/install", spool: true, license: "MIT", drives: "code search (text, files and symbols)" },
  { id: "claude", name: "Claude Code", bin: "claude", install: "npm install -g @anthropic-ai/claude-code", from: "https://www.npmjs.com/package/@anthropic-ai/claude-code", needs: "npm", spool: false },
  { id: "codex", name: "Codex CLI", bin: "codex", install: "npm install -g @openai/codex", from: "https://www.npmjs.com/package/@openai/codex", needs: "npm", spool: false },
  { id: "grok", name: "Grok Build", bin: "grok", install: "curl -fsSL https://x.ai/cli/install.sh | bash", from: "https://x.ai/cli/install.sh", spool: false },
  { id: "hermes", name: "Hermes Agent", bin: "hermes", install: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash", from: "https://hermes-agent.nousresearch.com/install.sh", spool: false, license: "MIT", drives: "file editing, project search, commands and web search" },
];
export const agent = (id: string) => AGENTS.find(a => a.id === id.toLowerCase() || a.bin === id.toLowerCase());

export interface Found { id: string; name: string; path?: string; version?: string; note?: string }
/** Which agents are on PATH, and their versions. A binary inside the current project is refused (it could be swapped). */
export function findAgents(cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): Found[] {
  return AGENTS.map(a => {
    let path: string;
    try { path = resolveBin(a.bin, cwd, env); }
    catch (e: any) { return { id: a.id, name: a.name, note: String(e.message).startsWith("Refusing") ? e.message : undefined }; }
    const r = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 8000, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    const text = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    const version = text.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/)?.[0];
    return { id: a.id, name: a.name, path, version: version ?? (r.status === 0 ? "installed" : undefined), note: r.status === 0 ? undefined : "didn't answer --version" };
  });
}
