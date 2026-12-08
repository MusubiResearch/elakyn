// One deep scan, all at once, read-only: local brains, keys in your environment (names only, never values), the
// agents installed here, the MCP servers each one already has configured (names only), and the fence.
// Nothing is started, written or sent anywhere; the wizard shows the whole picture and you choose what Kin controls.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os"; import { join } from "node:path";
import { Accounts, detectSandbox, findHermesPython } from "../../../kin/src/index.ts";
import { AGENTS, findAgents } from "./agents.ts";

export interface ScanAgent { id: string; name: string; installed: boolean; version?: string; drives?: string; mcp: string[] }
export interface Scan { local: { id: string; models: string[] }[]; envKeys: { provider: string; variable: string }[]; agents: ScanAgent[]; fence: string }

const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const keysOf = (o: unknown) => (o && typeof o === "object" ? Object.keys(o as object) : []);
/** MCP server names an agent already has, read from its own config. Names only: commands, env and tokens are never read out. */
export function mcpServers(id: string, home = homedir()): string[] {
  try {
    if (id === "opencode") { for (const f of [".config/opencode/opencode.json", ".config/opencode/opencode.jsonc"]) { const t = read(join(home, f)); if (t) return keysOf(JSON.parse(t.replace(/^\s*\/\/.*$/gm, "")).mcp); } }
    if (id === "claude") return keysOf(JSON.parse(read(join(home, ".claude.json")) || "{}").mcpServers);
    if (id === "codex") return [...read(join(home, ".codex/config.toml")).matchAll(/^\[mcp_servers\.("?)([^\]"]+)\1\]/gm)].map(m => m[2]);
    if (id === "hermes") { const y = read(join(home, ".hermes/config.yaml")), m = y.match(/^mcp_servers:\s*\n((?:[ \t]+.*\n?)*)/m);
      return m ? [...m[1].matchAll(/^[ \t]{2}([A-Za-z0-9_.-]+):/gm)].map(x => x[1]) : []; }
  } catch {}
  return [];
}

export async function deepScan(a: Accounts, o: { cwd?: string; home?: string; env?: NodeJS.ProcessEnv } = {}): Promise<Scan> {
  const env = o.env ?? process.env, cwd = o.cwd ?? process.cwd();
  const local = (await a.probeLocal().catch(() => [] as string[])).map(id => ({ id, models: [] as string[] }));
  for (const l of local) l.models = (await a.models(l.id).catch(() => [] as string[])).map(m => m.slice(l.id.length + 1));
  const envKeys = a.providers().filter(p => !p.local).flatMap(p => p.env.filter(v => env[v]?.trim()).slice(0, 1).map(v => ({ provider: p.id, variable: v })));
  const found = findAgents(cwd, env), hermesPy = (() => { try { return findHermesPython(cwd, env); } catch { return undefined; } })();
  const agents = found.map(f => { const d = AGENTS.find(x => x.id === f.id)!;
    const installed = !!f.path || (f.id === "hermes" && !!hermesPy);
    return { id: f.id, name: f.name, installed, version: f.version ?? (installed ? "installed" : undefined), drives: d.drives, mcp: installed ? mcpServers(f.id, o.home) : [] }; });
  const s = detectSandbox(true);
  return { local, envKeys, agents, fence: s.backend === "none" ? `none (${s.detail.replace(/\s*\(.*\)$/, "")})` : s.backend === "bwrap" ? "bubblewrap" : "Seatbelt" };
}

/** What Kin may control: default on for an installed agent she drives today, off for the rest. You change it in the wizard. */
export const defaultControl = (s: Scan) => Object.fromEntries(s.agents.filter(x => x.installed).map(x => [x.id, !!x.drives]));
export const hasHome = (h = homedir()) => existsSync(h);
