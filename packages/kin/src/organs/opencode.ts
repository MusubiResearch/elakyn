// The OpenCode organ (Sprint 4). OpenCode's `opencode serve` runs headless inside Kin's fence with no network and no
// model: Kin uses only its loop-free code tools (ripgrep text search, file search, and LSP symbol search) over its
// HTTP API, reached through a Unix-socket relay (relay.ts). OpenCode's own agent loop, sessions, model calls, shell
// and edits are never used: Kin is the only mind, and edits and commands stay with the tools her Gate already plans.
// OpenCode is MIT-licensed (github.com/anomalyco/opencode).
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync } from "node:fs";
import { request } from "node:http";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreBridge } from "../core.ts";
import { FenceError, fenceFirst } from "../fence.ts";
import { minimalEnv, resolveBin } from "../safety.ts";
import { detect, harnessState, installRoot, modeFrom, wrap, type SandboxMode, type Wrapped } from "../sandbox.ts";
import type { Organ, OrganHealth, OrganTool, ToolOutput } from "./organ.ts";
import { pipeCommand } from "./pipes.ts";

const RELAY = fileURLToPath(new URL("./relay.ts", import.meta.url));
const str = (v: unknown, k: string) => { if (typeof v !== "string" || !v.trim()) throw new Error(`${k} is required`); return v.trim().slice(0, 500); };
type Def = { path: string; query: (a: Record<string, unknown>) => Record<string, string>; description: string; parameters: Record<string, unknown>; render: (j: any, cwd: string) => string };
const rel = (p: string, cwd: string) => { const r = relative(cwd, p.replace(/^file:\/\//, "")); return r && !r.startsWith("..") ? r : p; };

/** The tools Kin takes from OpenCode: read-only, loop-free, each one a single HTTP call. */
export const OPENCODE_TOOLS: Record<string, Def> = {
  grep: { path: "/find", query: a => ({ pattern: str(a.pattern, "pattern") }),
    description: "Search the project's files for text or a regular expression (ripgrep). Returns file, line and the matching text.",
    parameters: { type: "object", required: ["pattern"], properties: { pattern: { type: "string", description: "Text or regex to find" } } },
    render: (j, cwd) => (Array.isArray(j) ? j : []).slice(0, 200).map((m: any) => `${rel(m.path?.text ?? "", cwd)}:${m.line_number ?? "?"}: ${String(m.lines?.text ?? "").trimEnd()}`).join("\n") || "no matches" },
  find_files: { path: "/find/file", query: a => ({ query: str(a.query, "query"), limit: String(Math.min(200, Math.max(1, Number(a.limit) || 50))) }),
    description: "Find files in the project by name (fuzzy). Returns paths.",
    parameters: { type: "object", required: ["query"], properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 200 } } },
    render: j => (Array.isArray(j) ? j : []).join("\n") || "no files" },
};

export interface OpenCodeOrganOptions { cwd: string; core: CoreBridge; bin?: string; sandbox?: { mode?: SandboxMode; unsafe?: boolean }; startTimeoutMs?: number; callTimeoutMs?: number; node?: string }

export class OpenCodeOrgan implements Organ {
  readonly id = "opencode"; fence?: Wrapped; version = "?";
  private o: OpenCodeOrganOptions; private p?: ChildProcess; private sock = ""; private fenced = false; private exited?: string;
  constructor(o: OpenCodeOrganOptions) { this.o = { ...o, cwd: isAbsolute(o.cwd) ? o.cwd : resolve(o.cwd) }; }

  async start() {
    if (this.p) return;
    const cwd = this.o.cwd, bin = resolveBin(this.o.bin ?? process.env.ELAKYN_OPENCODE ?? "opencode", cwd);
    const sb = this.o.sandbox ?? {}, mode = sb.mode ?? modeFrom(process.env.ELAKYN_SANDBOX), d = detect();
    const verdict = fenceFirst({ spool: "OpenCode tools", mode, unsafe: sb.unsafe, backend: d.backend, detail: d.detail });
    if (!verdict.ok) { this.o.core.journal("organ.refused", { organ: this.id, mode, why: verdict.why }); throw new FenceError(verdict); }
    this.fenced = verdict.fenced;
    const state = harnessState("elakyn-opencode-organ")[0]; mkdirSync(state, { recursive: true, mode: 0o700 });
    const run = mkdtempSync(join(state, "run-")); this.sock = join(run, "oc.sock");
    const node = this.o.node ?? process.execPath, port = String(20000 + Math.floor(Math.random() * 20000));
    // its own config, data and cache under Kin's state folder (never the user's ~/.config/opencode); no plugins (--pure)
    const xdg = { XDG_CONFIG_HOME: join(state, "config"), XDG_DATA_HOME: join(state, "data"), XDG_CACHE_HOME: join(state, "cache"), XDG_STATE_HOME: join(state, "state") };
    const relay = pipeCommand("relay", RELAY, [this.sock, port, "--", bin, "serve", "--pure", "--hostname", "127.0.0.1", "--port", port], node);
    let readable: string[] = []; try { readable = [installRoot(bin), ...relay.readable]; } catch { readable = relay.readable; }
    const f = this.fence = wrap(relay.bin, relay.args,
      { mode, workspace: cwd, network: false, state: [state], readable });
    this.o.core.journal("organ.sandbox", { organ: this.id, backend: f.backend, mode: f.mode, network: false, note: f.note });
    const env = minimalEnv({ ...xdg, OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1", ...f.env });
    this.exited = undefined;
    this.p = spawn(f.bin, f.args, { cwd, env, stdio: ["pipe", "ignore", "pipe"] });
    let err = ""; this.p.stderr?.setEncoding("utf8"); this.p.stderr?.on("data", (s: string) => { err = (err + s).slice(-2000); });
    this.p.on("exit", code => { this.exited = `stopped (exit ${code})${err ? ": " + err.trim().split("\n").at(-1) : ""}`; this.p = undefined; });
    const until = Date.now() + (this.o.startTimeoutMs ?? 60_000);
    for (;;) {
      if (this.exited) throw new Error(`OpenCode tools ${this.exited}`);
      try { const h = await this.get("/global/health", {}, 2000); if (h?.healthy) { this.version = String(h.version ?? "?"); break; } } catch {}
      if (Date.now() > until) { await this.stop(); throw new Error("OpenCode tools didn't start in time"); }
      await new Promise(r => setTimeout(r, 400));
    }
    this.o.core.journal("organ.start", { organ: this.id, version: this.version, tools: Object.keys(OPENCODE_TOOLS) });
  }

  private get(path: string, q: Record<string, string>, ms = this.o.callTimeoutMs ?? 30_000, signal?: AbortSignal): Promise<any> {
    const qs = new URLSearchParams({ directory: this.o.cwd, ...q }).toString();
    return new Promise((res, rej) => {
      if (!existsSync(this.sock)) return rej(new Error("not listening yet"));
      const r = request({ socketPath: this.sock, path: `${path}?${qs}`, method: "GET", headers: { Host: "localhost", Accept: "application/json" }, timeout: ms, signal }, s => {
        let b = ""; s.setEncoding("utf8"); s.on("data", d => { b += d; if (b.length > 2_000_000) r.destroy(new Error("answer too large")); });
        s.on("end", () => { if ((s.statusCode ?? 500) >= 400) return rej(new Error(`HTTP ${s.statusCode}: ${b.slice(0, 200)}`)); try { res(JSON.parse(b)); } catch { rej(new Error("not JSON")); } }); });
      r.on("timeout", () => r.destroy(new Error("timed out"))); r.on("error", rej); r.end();
    });
  }

  async list_tools(): Promise<OrganTool[]> {
    return Object.entries(OPENCODE_TOOLS).map(([name, d]) => ({ name, description: d.description, parameters: d.parameters, capability: "search" as const, audit: "adapt" as const,
      note: "read-only, one HTTP call to `opencode serve` in the fence; OpenCode's agent, model, shell and edits are never used",
      plan: (a: Record<string, unknown>, cwd: string) => { d.query(a); return { args: a, effects: [{ t: "read" as const, path: cwd }] }; } }));
  }

  async call_tool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutput> {
    const d = OPENCODE_TOOLS[name]; if (!d) return { ok: false, text: `no tool named ${name}` };
    if (!this.p) throw new Error(`OpenCode tools ${this.exited ?? "aren't running"}`);
    try { return { ok: true, text: d.render(await this.get(d.path, d.query(args), undefined, signal), this.o.cwd) }; }
    catch (e: any) { if (!this.p) throw e; return { ok: false, text: String(e?.message ?? e) }; }
  }

  async health(): Promise<OrganHealth> {
    if (!this.p) return { ok: false, fenced: this.fenced, why: `OpenCode tools ${this.exited ?? "not started"}`, tools: [] };
    try { const h = await this.get("/global/health", {}, 5000); return { ok: !!h?.healthy, fenced: this.fenced, why: `OpenCode ${this.version}`, tools: Object.keys(OPENCODE_TOOLS) }; }
    catch (e: any) { return { ok: false, fenced: this.fenced, why: `OpenCode tools not answering: ${e?.message ?? e}`, tools: [] }; }
  }

  async stop() { const p = this.p; if (!p) return; this.p = undefined; p.kill("SIGTERM"); await new Promise(r => { const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch {} r(0); }, 3000); p.once("exit", () => { clearTimeout(t); r(0); }); }); }
}
