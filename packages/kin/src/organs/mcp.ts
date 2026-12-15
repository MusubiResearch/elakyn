// The MCP bridge (Sprint 4): MCP servers you add become organs. Each one runs over stdio inside Kin's fence (no
// network unless you turn it on for that server), and each of its tools reaches the model through the registry like
// any other: the Gate checks every call (it runs code you didn't write, so it asks unless you said always for it),
// output comes back cleaned and with secrets removed. Kin never passes her keys to a server; a server that needs its
// own key gets it from its env entry in ~/.elakyn/mcp.json, which you write.
//   ~/.elakyn/mcp.json: { "servers": { "name": { "command": "npx", "args": ["-y", "some-mcp"], "network": false, "env": {} } } }
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { CoreBridge, Effect } from "../core.ts";
import { FenceError, fenceFirst } from "../fence.ts";
import { minimalEnv, resolveBin } from "../safety.ts";
import { detect, harnessState, installRoot, modeFrom, wrap, type SandboxMode, type Wrapped } from "../sandbox.ts";
import type { Organ, OrganHealth, OrganTool, ToolOutput } from "./organ.ts";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openCheckpoint, type NetProfile, type Sighting } from "../checkpoint.ts";
import { freeLoopbackPort, pipeCommand } from "./pipes.ts";
const BRIDGE = fileURLToPath(new URL("../bridge.ts", import.meta.url));

/** network: false (default, none); a profile name; or true, which means "open". Any network goes through Kin's
 *  checkpoint: the fence has none, a bridge inside it carries the server's proxy traffic to Kin, red hosts are blocked
 *  and every request is written to the Watcher's log. locked lets through only the hosts in allow. */
export interface McpServerConfig { command: string; args?: string[]; network?: boolean | NetProfile; allow?: string[]; env?: Record<string, string>; tools?: string[] }
export const mcpProfile = (c: McpServerConfig): NetProfile | undefined => c.network === true ? "open" : c.network === "locked" || c.network === "neighborhood" || c.network === "open" ? c.network : undefined;
/** Read ~/.elakyn/mcp.json. A bad file is reported, never half-used. */
export function loadMcpServers(home: string): { servers: Record<string, McpServerConfig>; error?: string } {
  const p = join(home, "mcp.json"); if (!existsSync(p)) return { servers: {} };
  try { const j = JSON.parse(readFileSync(p, "utf8")), out: Record<string, McpServerConfig> = {};
    for (const [k, v] of Object.entries<any>(j?.servers ?? {})) { if (!/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(k) || typeof v?.command !== "string") throw new Error(`server ${k} needs a short name and a command`); out[k] = v; }
    return { servers: out }; } catch (e: any) { return { servers: {}, error: `mcp.json: ${e?.message ?? e}` }; }
}

type Pending = { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };
export class McpOrgan implements Organ {
  readonly id: string; fence?: Wrapped; version = "?";
  private p?: ChildProcessWithoutNullStreams; private buf = ""; private seq = 0; private waiting = new Map<number, Pending>();
  private defs: { name: string; description: string; inputSchema: Record<string, unknown> }[] = []; private fenced = false; private exited?: string;
  readonly server: string; private cfg: McpServerConfig; private o: { cwd: string; core: CoreBridge; sandbox?: { mode?: SandboxMode; unsafe?: boolean }; timeoutMs?: number; home?: string };
  private cp?: Awaited<ReturnType<typeof openCheckpoint>>; private portLease?: { release(): void };
  /** The loopback port this server's checkpoint bridge listens on (its own, picked when it starts). */ bridgePort?: number;
  /** What the checkpoint stopped or flagged for this server since it started (red and amber sightings). */
  get flags(): Sighting[] { return this.cp?.watcher.sightings.filter(s => s.flag) ?? []; }
  constructor(server: string, cfg: McpServerConfig, o: McpOrgan["o"]) {
    this.server = server; this.cfg = cfg; this.id = `mcp:${server}`; this.o = { ...o, cwd: isAbsolute(o.cwd) ? o.cwd : resolve(o.cwd) };
  }
  async start() {
    if (this.p) return;
    const cwd = this.o.cwd, bin = resolveBin(this.cfg.command, cwd), sb = this.o.sandbox ?? {}, mode = sb.mode ?? modeFrom(process.env.ELAKYN_SANDBOX), d = detect();
    const verdict = fenceFirst({ spool: `the ${this.server} MCP server`, mode, unsafe: sb.unsafe, backend: d.backend, detail: d.detail });
    if (!verdict.ok) { this.o.core.journal("organ.refused", { organ: this.id, mode, why: verdict.why }); throw new FenceError(verdict); }
    this.fenced = verdict.fenced;
    const state = harnessState(`elakyn-mcp-${this.server}`)[0]; mkdirSync(state, { recursive: true, mode: 0o700 });
    let readable: string[] = []; try { readable = [installRoot(bin)]; } catch {}
    const profile = mcpProfile(this.cfg);
    if (profile) { const allow = (this.cfg.allow ?? []).filter(h => /^[a-z0-9.-]{1,253}$/i.test(h));
      this.cp = await openCheckpoint({ home: this.o.home ?? state, job: `mcp-${this.server}`, profile, model: profile === "locked" ? allow : [], allow,
        onFlag: s => this.o.core.journal("organ.flag", { organ: this.id, host: s.host, flag: s.flag, why: s.why, allowed: s.allow }) }); }
    // its own loopback port, picked by the OS: two servers (or a server and a helper) never clash on macOS's shared loopback
    this.portLease?.release(); this.portLease = this.cp ? await freeLoopbackPort() : undefined; const port = this.portLease?.port; this.bridgePort = port;
    const pipe = this.cp ? pipeCommand("bridge", BRIDGE, [this.cp.socket, String(port), "--", bin, ...(this.cfg.args ?? [])]) : undefined;
    const [runBin, runArgs] = pipe ? [pipe.bin, pipe.args] : [bin, this.cfg.args ?? []];
    const f = this.fence = wrap(runBin, runArgs, { mode, workspace: cwd, network: false, loopback: port, state: [state, ...(this.cp ? [dirname(this.cp.socket)] : [])],
      readable: [...readable, ...(pipe?.readable ?? [])] });
    this.o.core.journal("organ.sandbox", { organ: this.id, backend: f.backend, mode: f.mode, network: profile ? `checkpoint (${profile})` : false, note: f.note });
    this.exited = undefined;
    this.p = spawn(f.bin, f.args, { cwd, env: minimalEnv({ HOME: state, ...(this.cfg.env ?? {}), ...f.env }), stdio: ["pipe", "pipe", "pipe"] });
    this.p.stdout.setEncoding("utf8"); this.p.stdout.on("data", (s: string) => this.read(s)); this.p.stderr.on("data", () => {});
    this.p.stdin.on("error", () => {});
    this.p.on("exit", code => { this.exited = `stopped (exit ${code})`; this.portLease?.release(); this.portLease = undefined; for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error(`${this.server} ${this.exited}`)); } this.waiting.clear(); this.p = undefined; });
    const init = await this.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "elakyn-kin", version: "1" } }, 30_000);
    this.version = String(init?.serverInfo?.version ?? "?"); this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const list = await this.rpc("tools/list", {}); const allow = this.cfg.tools;
    this.defs = (list?.tools ?? []).filter((t: any) => typeof t?.name === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(t.name) && (!allow || allow.includes(t.name)))
      .map((t: any) => ({ name: t.name, description: String(t.description ?? "").slice(0, 1000), inputSchema: t.inputSchema ?? { type: "object" } }));
    this.o.core.journal("organ.start", { organ: this.id, version: this.version, tools: this.defs.map(t => t.name) });
  }
  private send(m: unknown) { this.p?.stdin.write(JSON.stringify(m) + "\n"); }
  private rpc(method: string, params: unknown, ms = this.o.timeoutMs ?? 120_000): Promise<any> {
    if (!this.p) return Promise.reject(new Error(`${this.server} ${this.exited ?? "isn't running"}`));
    const id = ++this.seq;
    return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`${this.server} took too long`)); }, ms);
      this.waiting.set(id, { resolve, reject, timer }); this.send({ jsonrpc: "2.0", id, method, params }); });
  }
  private read(s: string) {
    this.buf += s; if (this.buf.length > 4_000_000) { this.p?.kill(); return; }
    let i; while ((i = this.buf.indexOf("\n")) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (!line) continue;
      let m: any; try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== undefined && m.method) { this.send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Kin doesn't answer server requests" } }); continue; } // no sampling, no roots
      const w = typeof m.id === "number" ? this.waiting.get(m.id) : undefined; if (!w) continue;
      clearTimeout(w.timer); this.waiting.delete(m.id); m.error ? w.reject(new Error(String(m.error.message ?? "error"))) : w.resolve(m.result); }
  }
  async list_tools(): Promise<OrganTool[]> {
    return this.defs.map(d => ({ name: `${this.server}_${d.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), description: `[${this.server}] ${d.description}`, parameters: d.inputSchema,
      capability: "other" as const, audit: "adapt" as const, note: `MCP server ${this.server}, fenced${mcpProfile(this.cfg) ? `, network through my checkpoint (${mcpProfile(this.cfg)})` : ", no network"}; every call asks the Gate`,
      plan: (a: Record<string, unknown>) => { const effects: Effect[] = [{ t: "exec", cmd: `MCP ${this.server}: ${d.name} ${JSON.stringify(a).slice(0, 200)}` }];
        if (mcpProfile(this.cfg)) effects.push({ t: "network", url: `mcp://${this.server}` }); return { args: { ...a, __tool: d.name }, effects }; } }));
  }
  async call_tool(_name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutput> {
    const { __tool, ...rest } = args; const tool = String(__tool);
    if (!this.defs.some(d => d.name === tool)) return { ok: false, text: `no tool named ${tool}` };
    const reqId = this.seq + 1, onAbort = () => this.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: reqId } }); signal?.addEventListener("abort", onAbort, { once: true });
    const seen = this.cp?.watcher.sightings.length ?? 0;
    try { const r = await this.rpc("tools/call", { name: tool, arguments: rest });
      let text = (r?.content ?? []).map((c: any) => c?.type === "text" ? String(c.text) : `[${c?.type ?? "item"} left out]`).join("\n");
      text = text || JSON.stringify(r?.structuredContent ?? {}).slice(0, 20_000);
      const stopped = (this.cp?.watcher.sightings.slice(seen) ?? []).filter(x => !x.allow);
      if (stopped.length) text += `\n\n[Kin's checkpoint stopped ${stopped.map(x => `${x.host} (${x.why})`).slice(0, 5).join("; ")}]`;
      return { ok: !r?.isError, text }; }
    finally { signal?.removeEventListener("abort", onAbort); }
  }
  async health(): Promise<OrganHealth> {
    if (!this.p) return { ok: false, fenced: this.fenced, why: `${this.server} ${this.exited ?? "not started"}`, tools: [] };
    return { ok: true, fenced: this.fenced, why: `MCP ${this.server} ${this.version}`, tools: this.defs.map(d => d.name) };
  }
  async stop() { const p = this.p, cp = this.cp; this.cp = undefined; if (p) { this.p = undefined; p.stdin.end(); p.kill("SIGTERM"); } await cp?.close(); }
}
