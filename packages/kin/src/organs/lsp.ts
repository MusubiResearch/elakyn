// Symbol search through a real language server. OpenCode's /find/symbol only answers once its own agent has started a
// language server, which Kin never uses, so Kin runs the server herself: the one this project needs, found on your PATH
// or in the project (never downloaded), inside the fence with no network, over stdio. One tool: find_symbol, a read.
//   TypeScript/JavaScript: the project's own TypeScript 7 (`tsc --lsp --stdio`), else typescript-language-server
//   Python: pyright-langserver   Go: gopls   Rust: rust-analyzer
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import type { CoreBridge } from "../core.ts";
import { FenceError, fenceFirst } from "../fence.ts";
import { minimalEnv, resolveBin } from "../safety.ts";
import { detect, harnessState, installRoot, modeFrom, wrap, type SandboxMode, type Wrapped } from "../sandbox.ts";
import type { Organ, OrganHealth, OrganTool, ToolOutput } from "./organ.ts";

export interface LspServer { id: string; bin: string; args: string[]; exts: string[]; lang: string }
export const LSP_SERVERS: LspServer[] = [
  { id: "typescript", bin: "typescript-language-server", args: ["--stdio"], exts: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts"], lang: "typescript" },
  { id: "python", bin: "pyright-langserver", args: ["--stdio"], exts: [".py"], lang: "python" },
  { id: "go", bin: "gopls", args: [], exts: [".go"], lang: "go" },
  { id: "rust", bin: "rust-analyzer", args: [], exts: [".rs"], lang: "rust" },
];
const SKIP = new Set(["node_modules", ".git", "dist", "build", "target", ".venv", "venv", "__pycache__"]);
/** A few of the project's files with one of these extensions (opened so the server loads the project). */
export function sampleFiles(dir: string, exts: string[], max = 3, depth = 4): string[] {
  const out: string[] = []; const walk = (d: string, n: number) => { if (n < 0 || out.length >= max) return;
    let es; try { es = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { if (out.length >= max) return; if (e.isFile() && exts.includes(extname(e.name))) out.push(join(d, e.name)); }
    for (const e of es) if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith(".")) walk(join(d, e.name), n - 1); };
  walk(dir, depth); return out;
}
/** TypeScript 7 has no tsserver.js, so typescript-language-server can't use it; its own tsc speaks LSP. The project's own TypeScript 7, if any. */
export function tsNative(cwd: string): string | undefined {
  try { const v = String(JSON.parse(readFileSync(join(cwd, "node_modules", "typescript", "package.json"), "utf8")).version);
    const bin = join(cwd, "node_modules", ".bin", "tsc"); return Number(v.split(".")[0]) >= 7 && existsSync(bin) ? bin : undefined; } catch { return undefined; }
}
/** The servers this project wants and this machine has, best first. */
export function lspFor(cwd: string, env = process.env): { server: LspServer; bin: string; files: string[] }[] {
  const out: { server: LspServer; bin: string; files: string[] }[] = [];
  for (const s of LSP_SERVERS) { const files = sampleFiles(cwd, s.exts); if (!files.length) continue;
    if (s.id === "typescript") { const ts7 = tsNative(cwd); if (ts7) { out.push({ server: { ...s, bin: ts7, args: ["--lsp", "--stdio"] }, bin: ts7, files }); continue; } }
    try { out.push({ server: s, bin: resolveBin(s.bin, cwd, env), files }); } catch {} }
  return out;
}
const KIND: Record<number, string> = { 5: "class", 6: "method", 7: "property", 8: "field", 9: "constructor", 10: "enum", 11: "interface", 12: "function", 13: "variable", 14: "constant", 23: "struct", 26: "type" };

type Pending = { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };
export class LspOrgan implements Organ {
  readonly id: string; fence?: Wrapped; version = "?";
  private o: { cwd: string; core: CoreBridge; server: LspServer; bin: string; files: string[]; sandbox?: { mode?: SandboxMode; unsafe?: boolean }; extraReadable?: string[] };
  private p?: ChildProcessWithoutNullStreams; private buf = Buffer.alloc(0); private seq = 0; private waiting = new Map<number, Pending>(); private fenced = false; private exited?: string;
  constructor(o: LspOrgan["o"]) { this.o = { ...o, cwd: isAbsolute(o.cwd) ? o.cwd : resolve(o.cwd) }; this.id = `lsp:${o.server.id}`; }
  async start() {
    if (this.p) return;
    const { cwd, server, bin } = this.o, sb = this.o.sandbox ?? {}, mode = sb.mode ?? modeFrom(process.env.ELAKYN_SANDBOX), d = detect();
    const verdict = fenceFirst({ spool: `the ${server.id} language server`, mode, unsafe: sb.unsafe, backend: d.backend, detail: d.detail });
    if (!verdict.ok) { this.o.core.journal("organ.refused", { organ: this.id, mode, why: verdict.why }); throw new FenceError(verdict); }
    this.fenced = verdict.fenced;
    const state = harnessState(`elakyn-lsp-${server.id}`)[0]; mkdirSync(state, { recursive: true, mode: 0o700 });
    const readable: string[] = [...(this.o.extraReadable ?? [])]; try { readable.push(installRoot(bin)); } catch {}
    const f = this.fence = wrap(bin, server.args, { mode, workspace: cwd, network: false, state: [state], readable });
    this.o.core.journal("organ.sandbox", { organ: this.id, backend: f.backend, mode: f.mode, network: false, note: f.note });
    this.exited = undefined; let err = "";
    this.p = spawn(f.bin, f.args, { cwd, env: minimalEnv({ HOME: state, XDG_CACHE_HOME: join(state, "cache"), ...f.env }), stdio: ["pipe", "pipe", "pipe"] });
    this.p.stdout.on("data", (b: Buffer) => this.read(b)); this.p.stderr.on("data", (b: Buffer) => { err = (err + b.toString()).slice(-1500); }); this.p.stdin.on("error", () => {});
    this.p.on("exit", code => { this.exited = `stopped (exit ${code})${err.trim() ? ": " + err.trim().split("\n").at(-1)!.slice(0, 200) : ""}`;
      for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error(this.exited)); } this.waiting.clear(); this.p = undefined; });
    const root = pathToFileURL(cwd).href;
    // processId null: inside the fence Kin's pid isn't visible, and a server that watches its parent would quit
    const init = await this.rpc("initialize", { processId: null, rootUri: root, workspaceFolders: [{ uri: root, name: "project" }],
      capabilities: { workspace: { symbol: { dynamicRegistration: false } }, textDocument: { synchronization: {} } }, initializationOptions: {} }, 60_000);
    this.version = String(init?.serverInfo?.version ?? "?");
    this.notify("initialized", {});
    for (const file of this.o.files) { let text = ""; try { text = readFileSync(file, "utf8").slice(0, 500_000); } catch { continue; }
      this.notify("textDocument/didOpen", { textDocument: { uri: pathToFileURL(file).href, languageId: server.lang, version: 1, text } }); }
    this.o.core.journal("organ.start", { organ: this.id, version: this.version, tools: ["find_symbol"] });
  }
  private write(m: unknown) { const s = JSON.stringify(m); this.p?.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`); }
  private notify(method: string, params: unknown) { this.write({ jsonrpc: "2.0", method, params }); }
  private rpc(method: string, params: unknown, ms = 30_000): Promise<any> {
    if (!this.p) return Promise.reject(new Error(this.exited ?? "not running"));
    const id = ++this.seq; return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`${method} took too long`)); }, ms);
      this.waiting.set(id, { resolve, reject, timer }); this.write({ jsonrpc: "2.0", id, method, params }); });
  }
  private read(b: Buffer) {
    this.buf = Buffer.concat([this.buf, b]); if (this.buf.length > 20_000_000) { this.p?.kill(); return; }
    for (;;) { const h = this.buf.indexOf("\r\n\r\n"); if (h < 0) return;
      const m = /Content-Length:\s*(\d+)/i.exec(this.buf.subarray(0, h).toString()); if (!m) { this.buf = this.buf.subarray(h + 4); continue; }
      const n = Number(m[1]); if (this.buf.length < h + 4 + n) return;
      const body = this.buf.subarray(h + 4, h + 4 + n).toString(); this.buf = this.buf.subarray(h + 4 + n);
      let j: any; try { j = JSON.parse(body); } catch { continue; }
      // the server's own requests (registerCapability, configuration, progress): answer so it doesn't wait on us
      if (j.id !== undefined && j.method) { this.write({ jsonrpc: "2.0", id: j.id, result: j.method === "workspace/configuration" ? (j.params?.items ?? []).map(() => null) : null }); continue; }
      const w = typeof j.id === "number" ? this.waiting.get(j.id) : undefined; if (!w) continue;
      clearTimeout(w.timer); this.waiting.delete(j.id); j.error ? w.reject(new Error(String(j.error.message))) : w.resolve(j.result); }
  }
  async list_tools(): Promise<OrganTool[]> {
    return [{ name: "find_symbol", capability: "search", audit: "adapt", note: `${this.o.server.bin} fenced with no network; read-only workspace/symbol`,
      description: "Find functions, classes, types and other symbols by name with the project's language server. Returns kind, name and file:line.",
      parameters: { type: "object", required: ["query"], properties: { query: { type: "string", description: "The symbol name or part of it" } } },
      plan: (a, cwd) => { if (typeof a.query !== "string" || !a.query.trim()) throw new Error("query is required"); return { args: { query: a.query.trim().slice(0, 200) }, effects: [{ t: "read", path: cwd }] }; } }];
  }
  async call_tool(_n: string, a: Record<string, unknown>): Promise<ToolOutput> {
    let r: any[] = [];
    for (let i = 0; i < 4; i++) { r = (await this.rpc("workspace/symbol", { query: String(a.query) })) ?? []; if (r.length || i === 3) break; await new Promise(x => setTimeout(x, 1500)); } // still loading
    const cwd = this.o.cwd, lines = r.slice(0, 100).map((s: any) => { const loc = s.location ?? {}, uri = String(loc.uri ?? ""); let p = uri; try { p = relative(cwd, fileURLToPath(uri)); } catch {}
      return `${KIND[s.kind] ?? "symbol"} ${s.name}${s.containerName ? ` (in ${s.containerName})` : ""} ${p}:${(loc.range?.start?.line ?? 0) + 1}`; });
    return { ok: true, text: lines.join("\n") || "no symbols match" };
  }
  async health(): Promise<OrganHealth> { return this.p ? { ok: true, fenced: this.fenced, why: `${this.o.server.id} ${this.version}`, tools: ["find_symbol"] } : { ok: false, fenced: this.fenced, why: `${this.o.server.id} language server ${this.exited ?? "not started"}`, tools: [] }; }
  async stop() { const p = this.p; if (!p) return; try { await this.rpc("shutdown", null, 3000); this.notify("exit", null); } catch {} this.p = undefined; setTimeout(() => { try { p.kill(); } catch {} }, 500); }
}
