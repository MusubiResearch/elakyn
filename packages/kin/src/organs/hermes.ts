// Hermes Agent (MIT, Nous Research) as an organ: its tools, with its brain left out. Kin starts organs/hermes_host.py
// with the Python that Hermes is installed in, inside her fence, and talks to it over newline-delimited JSON-RPC on
// stdio. The host imports only the tools kept by the audit (docs/research/organ-audit-hermes.md) and never Hermes's
// loop, memory, skills, cron, delegation, browser, vault, kanban, MCP or messaging.
//
// What each tool may do is decided here, on Kin's side, never by Hermes: plan() turns the arguments into effects for
// her Gate. Every terminal command is an exec effect, so the Gate sees all of them, not only the ones Hermes's own
// scanner flags (its hardline blocklist still runs inside the host, as a second line).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreBridge, Effect } from "../core.ts";
import { FenceError, fenceFirst } from "../fence.ts";
import { clean, minimalEnv, resolveBin } from "../safety.ts";
import { detect, harnessState, modeFrom, wrap, type SandboxMode, type Wrapped } from "../sandbox.ts";
import type { CallPlan, Capability, Organ, OrganHealth, OrganTool, ToolOutput } from "./organ.ts";
import type { WebAccess } from "./web.ts";
import { HERMES_HOST_SOURCE } from "./hermes_host.embed.ts";

export const HERMES_HOST = fileURLToPath(new URL("../../organs/hermes_host.py", import.meta.url));
/** The host script to start. From source it's organs/hermes_host.py. A release binary has no .py on disk, so it writes
 *  the copy it carries to its own folder (owner-only, outside ~/.elakyn, which the fence hides) and uses that. The fence
 *  can only read that folder, and the copy is rewritten before each start whenever it differs. */
export function hermesHost(script = HERMES_HOST, dir?: string): string {
  if (existsSync(script)) return script;
  dir ??= harnessState("elakyn-organ-host")[0]; const p = join(dir, "hermes_host.py");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let cur: string | undefined; try { cur = readFileSync(p, "utf8"); } catch {}
  if (cur !== HERMES_HOST_SOURCE) { writeFileSync(p + ".tmp", HERMES_HOST_SOURCE, { mode: 0o600 }); renameSync(p + ".tmp", p); }
  return p;
}

// ---- Kin's side of each kept tool: its capability, and the effects her Gate checks before it runs.
const str = (v: unknown, what: string) => { if (typeof v !== "string" || !v.trim()) throw new Error(`${what} is missing`); return v; };
const abs = (p: string, cwd: string) => resolve(cwd, p.startsWith("~") ? p.replace(/^~/, process.env.HOME ?? "~") : p);
// audit: the verdict for each tool in docs/research/organ-audit-hermes.md (keep as is, or adapt with Kin's rules on top),
// with a short note on what the adaptation is. /status details shows it next to the live tool.
type Spec = { capability: Capability; audit: "keep" | "adapt"; note?: string; plan(a: Record<string, unknown>, cwd: string): CallPlan };
const pathTool = (cap: Capability, t: "read" | "write", key = "path", dflt?: string): Spec => ({ capability: cap, audit: "keep", plan(a, cwd) {
  const p = abs(a[key] === undefined && dflt !== undefined ? dflt : str(a[key], key), cwd); return { args: { ...a, [key]: p }, effects: [{ t, path: p }] }; } });
// The change an edit would make, for the approval card. Only for text files under PREVIEW_MAX; a file that can't be read
// counts as new. Display only: the Gate checks the write effect, and the organ applies the real edit.
const PREVIEW_MAX = 256 * 1024;
const current = (p: string) => { try { const b = readFileSync(p); return b.length > PREVIEW_MAX || b.includes(0) ? undefined : b.toString("utf8"); } catch { return ""; } };
const withPreview = (spec: Spec, after: (a: Record<string, unknown>, before: string) => string | undefined): Spec => ({ ...spec, plan(a, cwd) {
  const plan = spec.plan(a, cwd), path = plan.args.path as string, before = current(path);
  if (before === undefined) return plan;
  const next = after(plan.args, before);
  return next === undefined || next.length > PREVIEW_MAX ? plan : { ...plan, preview: { path, before: clean(before), after: clean(next) } };
} });
export const HERMES_TOOLS: Record<string, Spec> = {
  read_file: pathTool("search", "read"),
  search_files: pathTool("search", "read", "path", "."),
  write_file: withPreview(pathTool("edit", "write"), a => typeof a.content === "string" ? a.content : undefined),
  patch: withPreview(pathTool("edit", "write"), (a, before) => {
    if (typeof a.old_string !== "string" || typeof a.new_string !== "string" || !a.old_string || !before.includes(a.old_string)) return undefined;
    return a.replace_all === true ? before.split(a.old_string).join(a.new_string) : before.replace(a.old_string, () => a.new_string as string); }),
  terminal: { capability: "shell", audit: "adapt", note: "every command asks the Gate; background, pty and notify are removed; timeout capped at 600 s", plan(a, cwd) {
    const cmd = str(a.command, "command"); const effects: Effect[] = [{ t: "exec", cmd }];
    const args: Record<string, unknown> = { command: cmd };
    if (a.workdir !== undefined) { const w = abs(str(a.workdir, "workdir"), cwd); args.workdir = w;
      const r = relative(cwd, w); if (r.startsWith("..") || isAbsolute(r)) effects.push({ t: "read", path: w }); }
    if (typeof a.timeout === "number") args.timeout = Math.max(1, Math.min(600, Math.floor(a.timeout)));
    return { args, effects }; } }, // background, pty, notify, heartbeat and persist_on_release never reach Hermes
  // Web tools run only when Kin has chosen a provider (organs/web.ts): then the plan is WebAccess.plan, which gates the
  // provider's real host and every page. With no provider chosen they refuse, so nothing is ever gated as a placeholder.
  web_search: { capability: "web", audit: "adapt", note: "no network in the fence; I make the request to the provider you chose and add the key", plan() { throw new Error("no web search provider is chosen"); } },
  web_extract: { capability: "web", audit: "adapt", note: "each page asks the Gate; private addresses refused; I fetch it", plan(a) {
    if (!Array.isArray(a.urls) || !a.urls.length) throw new Error("urls is missing");
    for (const u of a.urls) if (!/^https?:\/\//i.test(String(u))) throw new Error(`not a web address: ${String(u).slice(0, 80)}`);
    throw new Error("no web provider is chosen"); } },
  vision_analyze: { capability: "media", audit: "adapt", note: "off: images will go through my own model instead", plan(a, cwd) {
    const u = str(a.image_url, "image_url"); if (/^https?:\/\//i.test(u)) return { args: a, effects: [{ t: "network", url: u }] };
    const p = abs(u.replace(/^file:\/\//, ""), cwd); return { args: { ...a, image_url: p }, effects: [{ t: "read", path: p }] }; } },
};
/** On by default: files and the shell. Web is added when Kin has a provider (options.web); vision stays off. */
export const HERMES_DEFAULT_TOOLS = ["read_file", "search_files", "write_file", "patch", "terminal"];

/** Where Hermes is installed: the Python it runs on and, for Hermes 1.0's installer, the source checkout and the
 *  packages folder that Python needs. Hermes 0.x's `hermes` was a Python script (#! names its venv's python). 1.0's is a
 *  /bin/sh launcher (~/.local/bin/hermes execs ~/.hermes/hermes-agent/.hermes/bin/hermes, which execs a standalone
 *  python3 -I with the checkout on sys.path); its packages live in the environment recorded in
 *  <Hermes home>/installs/<sha256(checkout)[:16]>/facts.json. ELAKYN_HERMES_PYTHON and ELAKYN_HERMES_SRC override.
 *  readable: what the fence must also let that Python read (the packages' environment). */
export interface HermesInstallPaths { python: string; src?: string; site?: string; readable: string[];
  /** 1.0: <Hermes home>/installs/<key>, where Hermes's own launcher keeps its locks and leases. */ state?: string }
export function findHermes(cwd: string, env: NodeJS.ProcessEnv = process.env, command = "hermes"): HermesInstallPaths {
  if (env.ELAKYN_HERMES_PYTHON) return { python: env.ELAKYN_HERMES_PYTHON, src: env.ELAKYN_HERMES_SRC || undefined, readable: [] };
  let bin = resolveBin(command, cwd, env);
  for (let hop = 0; hop < 4; hop++) {
    const text = readFileSync(bin, "utf8").slice(0, 64_000), first = text.split("\n")[0];
    const m = first.match(/^#!\s*(\S+)(?:\s+(\S+))?/); if (!m) break;
    const interp = m[1].endsWith("/env") ? m[2] : m[1]; if (!interp) break;
    if (!/(^|\/)(sh|bash|dash|zsh)$/.test(interp)) return { python: interp, src: env.ELAKYN_HERMES_SRC || undefined, readable: [] };
    // a shell launcher: follow its `exec <absolute path>`
    const ex = text.match(/^\s*exec\s+("?)(\/[^\s"']+)\1/m); if (!ex) break;
    if (/\/python[\d.]*$/.test(ex[2])) {
      const src = env.ELAKYN_HERMES_SRC || text.match(/sys\.path\.insert\(0,\s*(?:'"'"'|["'])(\/[^'"]+?)(?:'"'"'|["'])\)/)?.[1];
      const e = src ? hermesEnvironment(src) : undefined, site = e ? sitePackages(e.venv) : undefined;
      return { python: ex[2], src, site, readable: site && e ? [e.venv] : [], state: e?.state };
    }
    bin = resolveBin(ex[2], cwd, env); // refuses one inside the project
  }
  throw new Error("Hermes is installed, but I can't tell which Python it uses.");
}
/** The environment Hermes 1.0's installer recorded for this checkout (its home is the checkout's parent, ~/.hermes). */
function hermesEnvironment(src: string): { venv: string; state: string } | undefined {
  try { const root = realpathSync(src), state = join(dirname(root), "installs", createHash("sha256").update(root).digest("hex").slice(0, 16));
    const j = JSON.parse(readFileSync(join(state, "facts.json"), "utf8"));
    const v = j?.packages?.venv?.environment; return typeof v === "string" && isAbsolute(v) && existsSync(v) ? { venv: v, state } : undefined; } catch { return undefined; }
}
function sitePackages(venv: string): string | undefined {
  try { for (const lib of ["lib", "lib64"]) { const d = join(venv, lib); if (!existsSync(d)) continue;
    const v = readdirSync(d).find(n => /^python\d/.test(n) && existsSync(join(d, n, "site-packages"))); if (v) return join(d, v, "site-packages"); } } catch {}
  return undefined;
}

/** The Python that Hermes is installed in (see findHermes). */
export function findHermesPython(cwd: string, env: NodeJS.ProcessEnv = process.env): string { return findHermes(cwd, env).python; }

export interface HermesOrganOptions {
  cwd: string; core: CoreBridge;
  /** Python with Hermes importable (its venv). Default: findHermesPython(). */
  python?: string;
  /** A Hermes source checkout to put on sys.path (only when it isn't installed into that Python). */
  hermesSrc?: string;
  /** Hermes 1.0: the site-packages its installer recorded, and the folders that Python must also read (see findHermes). */
  site?: string; readable?: string[];
  tools?: string[];
  sandbox?: { mode?: SandboxMode; network?: boolean; unsafe?: boolean };
  /** The host script (tests). Default organs/hermes_host.py, or the copy a release binary carries. */
  hostScript?: string;
  /** Where the organ keeps its own state (HERMES_HOME). Never the user's ~/.hermes. */
  state?: string;
  startTimeoutMs?: number; callTimeoutMs?: number;
  /** Kin's web access. When given, the organ offers web_search (and web_extract if the provider reads pages); every
   *  request goes through Kin's relay, so the organ still has no network and never sees a key. */
  web?: WebAccess;
}

type Pending = { resolve(v: any): void; reject(e: Error): void; timer?: ReturnType<typeof setTimeout> };

export class HermesOrgan implements Organ {
  readonly id = "hermes";
  fence?: Wrapped; version = "?";
  private o: HermesOrganOptions; private p?: ChildProcessWithoutNullStreams; private buf = ""; private seq = 0; private err = "";
  private waiting = new Map<number, Pending>(); private defs: { name: string; description: string; parameters: Record<string, unknown> }[] = [];
  private missing: Record<string, string> = {}; private fenced = false; private exited?: string;

  constructor(o: HermesOrganOptions) { this.o = { ...o, cwd: isAbsolute(o.cwd) ? o.cwd : resolve(o.cwd) }; }

  async start() {
    if (this.p) return;
    const cwd = this.o.cwd, web = this.o.web;
    const wanted = [...new Set([...(this.o.tools ?? HERMES_DEFAULT_TOOLS), ...(web ? web.tools() : [])])].filter(t => t in HERMES_TOOLS && (!t.startsWith("web_") || web?.tools().includes(t as any)));
    const host = hermesHost(this.o.hostScript);
    const py = this.o.python ?? findHermesPython(cwd);
    // the interpreter must not live in (or be swappable from) the project; keep the venv path itself, since a venv's
    // python is a symlink and running its target would lose the venv
    const pyAbs = isAbsolute(py) ? py : resolveBin(py, cwd); resolveBin(pyAbs, cwd);
    { const r = relative(cwd, resolve(pyAbs)); if (!r.startsWith("..") && !isAbsolute(r)) throw new Error(`Refusing ${pyAbs}: it lives inside this project.`); }
    const sb = this.o.sandbox ?? {}, mode = sb.mode ?? modeFrom(process.env.ELAKYN_SANDBOX), d = detect();
    const verdict = fenceFirst({ spool: "Hermes tools", mode, unsafe: sb.unsafe, backend: d.backend, detail: d.detail });
    if (!verdict.ok) { this.o.core.journal("organ.refused", { organ: this.id, mode, why: verdict.why }); throw new FenceError(verdict); }
    this.fenced = verdict.fenced;
    const state = this.o.state ?? harnessState("elakyn-hermes-organ")[0];
    mkdirSync(state, { recursive: true, mode: 0o700 });
    const venv = dirname(dirname(resolve(pyAbs))), real = dirname(dirname(resolveBin(pyAbs, cwd)));
    const readable = [venv, real, dirname(host), ...(this.o.hermesSrc ? [this.o.hermesSrc] : []), ...(this.o.readable ?? [])];
    // network is off unless asked for: files and the shell need none, and web tools go through Kin's relay (organs/web.ts)
    const f = this.fence = wrap(pyAbs, ["-I", "-B", host], // -I: no PYTHON* variables, no user site, no project folder on sys.path
      { mode, workspace: cwd, network: sb.network ?? false, state: [state], readable });
    this.o.core.journal("organ.sandbox", { organ: this.id, backend: f.backend, mode: f.mode, network: sb.network ?? false, note: f.note });
    const env = minimalEnv({ HERMES_HOME: state, TERMINAL_ENV: "local", TERMINAL_CWD: cwd, ELAKYN_ORGAN_TOOLS: wanted.join(","),
      PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1", ...(web ? { ELAKYN_WEB_PROVIDER: web.provider.id } : {}), ...(this.o.hermesSrc ? { ELAKYN_HERMES_SRC: this.o.hermesSrc } : {}),
      ...(this.o.site ? { ELAKYN_HERMES_SITE: this.o.site } : {}), ...f.env });
    this.p = spawn(f.bin, f.args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    this.exited = undefined;
    this.p.stdout.setEncoding("utf8"); this.p.stdout.on("data", (s: string) => this.read(s));
    this.p.stderr.setEncoding("utf8"); this.p.stderr.on("data", (s: string) => { this.err = (this.err + s).slice(-4000); });
    this.p.on("exit", code => { this.exited = `stopped (exit ${code})`; const e = new Error(`Hermes tools ${this.exited}${this.lastErr()}`);
      for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(e); } this.waiting.clear(); this.p = undefined; });
    this.p.on("error", e => { for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(e); } this.waiting.clear(); });
    this.p.stdin.on("error", () => {});
    const init = await this.rpc("initialize", {}, this.o.startTimeoutMs ?? 90_000);
    this.version = String(init?.version ?? "?");
    this.defs = (init?.tools ?? []).filter((t: any) => t?.name in HERMES_TOOLS && wanted.includes(t.name)); // nothing Kin has no plan for
    this.missing = init?.missing ?? {};
    this.o.core.journal("organ.start", { organ: this.id, version: this.version, tools: this.defs.map(t => t.name), missing: Object.keys(this.missing), web: web?.provider.id ?? null });
  }

  async list_tools(): Promise<OrganTool[]> {
    const web = this.o.web;
    return this.defs.map(d => ({ name: d.name, description: d.description, parameters: d.parameters, ...HERMES_TOOLS[d.name],
      ...(web && d.name.startsWith("web_") ? { plan: (a: Record<string, unknown>) => web.plan(d.name, a) } : {}) }));
  }

  async call_tool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutput> {
    if (!this.defs.some(d => d.name === name)) return { ok: false, text: `no tool named ${name}` };
    const web = this.o.web, isWeb = name === "web_search" || name === "web_extract";
    const nonce = web && isWeb ? web.begin(name, args) : undefined; // the relay answers only during this call
    try {
      const r = await this.rpc("tools/call", { name, arguments: args, ...(nonce ? { relay: nonce } : {}) }, this.o.callTimeoutMs ?? 660_000, signal);
      return { ok: !r?.isError, text: typeof r?.content === "string" ? r.content : JSON.stringify(r?.content ?? "") };
    } finally { if (nonce) web!.end(nonce); }
  }

  async health(): Promise<OrganHealth> {
    if (!this.p) return { ok: false, fenced: this.fenced, why: this.exited ? `Hermes tools ${this.exited}${this.lastErr()}` : "not started", tools: [], missing: this.missing };
    try { const h = await this.rpc("health", {}, 10_000); const tools = (h?.tools ?? []).filter((t: string) => this.defs.some(d => d.name === t));
      return { ok: !!h?.ok && tools.length > 0, fenced: this.fenced, why: tools.length ? `${tools.length} tools ready` : "no tools could load", tools, missing: h?.missing ?? {} };
    } catch (e: any) { return { ok: false, fenced: this.fenced, why: String(e?.message ?? e).slice(0, 300), tools: [], missing: this.missing }; }
  }

  async stop() {
    if (!this.p) return; const p = this.p;
    await this.rpc("shutdown", {}, 3000).catch(() => {}); p.stdin.end();
    await new Promise<void>(r => { if (!this.p) return r(); const t = setTimeout(() => { p.kill("SIGKILL"); r(); }, 3000); p.once("exit", () => { clearTimeout(t); r(); }); });
    this.o.core.journal("organ.stop", { organ: this.id });
  }

  // ---- wire
  private lastErr() { const l = this.err.trim().split("\n").at(-1); return l ? `: ${l.slice(0, 200)}` : ""; }
  private rpc(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<any> {
    if (!this.p) return Promise.reject(new Error(`Hermes tools aren't running${this.exited ? ` (${this.exited})` : ""}`));
    const id = ++this.seq; this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((res, rej) => {
      const w: Pending = { resolve: res, reject: rej };
      // a call that hangs or is cancelled takes the host down with it: no half-finished command keeps running
      const kill = (why: string) => { this.waiting.delete(id); this.p?.kill("SIGKILL"); rej(new Error(why)); };
      w.timer = setTimeout(() => kill(`Hermes tools didn't answer ${method} in ${Math.round(timeoutMs / 1000)}s`), timeoutMs);
      signal?.addEventListener("abort", () => { clearTimeout(w.timer); kill("stopped"); }, { once: true });
      this.waiting.set(id, w);
    });
  }
  /** The only thing a host may ask Kin: to make one web request for a web call she opened. */
  private async answer(m: any) {
    const reply = (body: object) => { try { this.p?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...body }) + "\n"); } catch {} };
    if (m.method !== "relay/fetch" || !this.o.web) return reply({ error: { code: -32601, message: "Kin doesn't answer that" } });
    try { reply({ result: await this.o.web.relay(m.params ?? {}) }); } catch (e: any) { reply({ error: { code: -32000, message: String(e?.message ?? e).slice(0, 200) } }); }
  }
  private read(s: string) {
    this.buf += s; let i;
    if (this.buf.length > 16_000_000) { this.err = "a message over 16 MB"; this.p?.kill("SIGKILL"); this.buf = ""; return; }
    while ((i = this.buf.indexOf("\n")) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (!line) continue;
      let m: any; try { m = JSON.parse(line); } catch { continue; }
      if (typeof m.method === "string") { this.answer(m); continue; } // the host asking Kin something (only relay/fetch)
      const w = m.id !== undefined ? this.waiting.get(m.id) : undefined; if (!w) continue; this.waiting.delete(m.id); clearTimeout(w.timer);
      m.error ? w.reject(new Error(String(m.error.message ?? "error"))) : w.resolve(m.result); }
  }
}
