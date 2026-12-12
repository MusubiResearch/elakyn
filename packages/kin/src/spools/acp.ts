// One adapter for every harness that speaks the Agent Client Protocol (ACP v1: newline-delimited JSON-RPC over stdio).
// OpenCode (`opencode acp`), Hermes (`hermes acp`) and others plug in through this, so a new spool is a preset, not a rewrite.
// Kin stays in charge: every permission the harness asks for goes through her Gate (OpenCode never gets "always";
// Kin keeps her own grants), and everything it changed comes back tagged for the intake scan.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isAbsolute, resolve } from "node:path";
import { sha, type CoreBridge, type Effect, type Item } from "../core.ts";
import { clean, minimalEnv, redactSecrets, resolveBin } from "../safety.ts";
import type { Gate } from "../gate.ts";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { freeLoopbackPort, pipeCommand } from "../organs/pipes.ts";
import { detect, wrap, type SandboxMode, type Wrapped } from "../sandbox.ts";
import { FenceError, fenceFirst } from "../fence.ts";
import type { Brief, Spool, SpoolResult } from "../spool.ts";

export interface AcpOptions {
  id: string; command: string; args?: string[]; cwd: string; env?: Record<string, string>;
  core: CoreBridge; gate?: Pick<Gate, "check">; model?: string;
  /** Called with each event while it runs (for the TUI's tool rows). */
  onEvent?: (e: SpoolEvent) => void;
  /** The OS fence it runs in. Omitted means "workspace". State/readable are the harness's own folders. */
  sandbox?: { mode?: SandboxMode; network?: boolean; state?: string[]; readable?: string[]; /** --unsafe: run even when no OS sandbox exists */ unsafe?: boolean;
    /** Kin's checkpoint (checkpoint.ts): the sandbox drops the network and the helper reaches out only through this socket. */
    checkpoint?: { socket: string; port?: number } };
}
export type SpoolEvent = { t: "text"; text: string } | { t: "tool"; id: string; title: string; kind?: string; status?: string }
  | { t: "plan"; entries: { content: string; status: string }[] } | { t: "usage"; used: number; size: number; cost?: number }
  | { t: "title"; title: string } | { t: "retry"; attempt: number; message: string }
  | { t: "sandbox"; backend: string; mode: string; note?: string };

type Pending = { resolve(v: any): void; reject(e: Error): void };

export class AcpSpool implements Spool {
  id: string; version = "?"; sessionId?: string; models: string[] = []; fence?: Wrapped;
  /** The loopback port this helper's checkpoint bridge listens on (its own, picked when it starts). */ bridgePort?: number; private portLease?: { release(): void };
  private o: AcpOptions; private p?: ChildProcessWithoutNullStreams; private buf = ""; private seq = 0;
  private waiting = new Map<number, Pending>(); private queue: SpoolEvent[] = []; private wake?: () => void;
  private brief_?: Brief; private out = ""; private touched = new Map<string, string>(); private stop?: string; private err = "";

  constructor(o: AcpOptions) { this.o = { ...o, cwd: isAbsolute(o.cwd) ? o.cwd : resolve(o.cwd) }; this.id = o.id; }

  // ---- the five calls ----
  async start() {
    if (this.p) return;
    // absolute binary that can't live inside the project; a minimal environment plus only the keys Kin hands over
    const bin = resolveBin(this.o.command, this.o.cwd);
    // then the kernel fence around it and everything it starts (throws for strict mode on a machine with no sandbox)
    const sb = this.o.sandbox ?? {};
    // fence-first: no sandbox (or sandbox off) means no start, unless you said so (--unsafe, or "off" in your config)
    const d = detect(), verdict = fenceFirst({ spool: this.id, mode: sb.mode ?? "workspace", unsafe: sb.unsafe, backend: d.backend, detail: d.detail });
    if (!verdict.ok) { this.o.core.journal("spool.refused", { spool: this.id, mode: sb.mode ?? "workspace", why: verdict.why }); throw new FenceError(verdict); }
    // with a checkpoint: no network in the sandbox; bridge.ts inside it carries the helper's proxy to Kin's socket
    // its own loopback port, picked by the OS, so two helpers at once never clash (Seatbelt shares the host's loopback)
    const cp = sb.checkpoint, bridge = fileURLToPath(new URL("../bridge.ts", import.meta.url));
    const lease = cp && !cp.port ? await freeLoopbackPort() : undefined, port = cp ? (cp.port ?? lease!.port) : undefined;
    this.portLease?.release(); this.portLease = lease; this.bridgePort = port;
    const pipe = cp ? pipeCommand("bridge", bridge, [cp.socket, String(port), "--", bin, ...(this.o.args ?? ["acp"])]) : undefined;
    const [runBin, runArgs] = pipe ? [pipe.bin, pipe.args] : [bin, this.o.args ?? ["acp"]];
    const f = this.fence = wrap(runBin, runArgs, { mode: sb.mode ?? "workspace", workspace: this.o.cwd, network: cp ? false : sb.network, loopback: port,
      state: [...(sb.state ?? []), ...(cp ? [dirname(cp.socket)] : [])], readable: [...(sb.readable ?? []), ...(pipe ? [...pipe.readable, dirname(bin)] : [])] });
    this.o.core.journal("spool.sandbox", { spool: this.id, backend: f.backend, mode: f.mode, network: sb.checkpoint ? "checkpoint" : sb.network !== false, note: f.note });
    this.emit({ t: "sandbox", backend: f.backend, mode: f.mode, note: f.note });
    this.p = spawn(f.bin, f.args, { cwd: this.o.cwd, env: minimalEnv({ ...this.o.env, ...f.env }), stdio: ["pipe", "pipe", "pipe"] });
    this.p.stdout.setEncoding("utf8"); this.p.stdout.on("data", (d: string) => this.read(d));
    this.p.stderr.setEncoding("utf8"); this.p.stderr.on("data", (d: string) => { this.err = (this.err + d).slice(-4000); });
    this.p.on("exit", code => { const e = new Error(`${this.id} exited (${code})${this.err ? ": " + this.err.trim().split("\n").at(-1) : ""}`);
      for (const w of this.waiting.values()) w.reject(e); this.waiting.clear(); this.p = undefined; this.sessionId = undefined; this.portLease?.release(); this.portLease = undefined; this.push(); });
    this.p.stdin.on("error", () => {}); // a harness that dies mid-write must not crash Kin
    this.p.on("error", e => { for (const w of this.waiting.values()) w.reject(e); this.waiting.clear(); });
    const init = await this.call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "elakyn", title: "Elakyn", version: "0.13.0" } });
    this.version = init?.agentInfo?.version ?? "?";
    const s = await this.call("session/new", { cwd: this.o.cwd, mcpServers: [] });
    this.sessionId = s.sessionId;
    this.models = (s.configOptions ?? []).find((c: any) => c.id === "model")?.options?.map((x: any) => x.value) ?? [];
    if (this.o.model) await this.call("session/set_config_option", { sessionId: this.sessionId, configId: "model", value: this.o.model });
    this.o.core.journal("spool.start", { spool: this.id, version: this.version, session: this.sessionId, model: this.o.model ?? "default" });
  }

  async brief(b: Brief) { this.brief_ = b; this.out = ""; this.touched.clear(); this.stop = undefined; }

  async *run(): AsyncIterable<string> {
    if (!this.sessionId) await this.start();
    const b = this.brief_; if (!b) throw new Error("brief() first");
    this.o.core.journal("spool.run", { spool: this.id, thread: b.thread, mission: b.mission, goal: b.goal });
    const prompt = [
      ...(b.context ? [{ type: "text", text: `Context from Kin (Elakyn), for this task only:\n${b.context}`, annotations: { audience: ["assistant"] } }] : []),
      { type: "text", text: b.goal },
    ];
    let done = false, failed: Error | undefined;
    this.call("session/prompt", { sessionId: this.sessionId, prompt })
      .then(r => { this.stop = r?.stopReason ?? "end_turn"; if (r?.usage) this.emit({ t: "usage", used: r.usage.totalTokens ?? 0, size: 0 }); })
      .catch(e => { failed = e; }).finally(() => { done = true; this.push(); });
    for (;;) {
      while (this.queue.length) { const e = this.queue.shift()!; if (e.t === "text") yield e.text; }
      if (done) break;
      await new Promise<void>(r => (this.wake = r));
    }
    while (this.queue.length) { const e = this.queue.shift()!; if (e.t === "text") yield e.text; }
    if (failed) { this.o.core.journal("spool.error", { spool: this.id, error: String(failed.message) }); throw failed; }
  }

  async harvest(): Promise<SpoolResult> {
    const b = this.brief_!; const j = this.o.core.journal("spool.harvest", { spool: this.id, stop: this.stop, files: [...this.touched.keys()], chars: this.out.length });
    const tag = { spool: this.id, spoolVersion: this.version, thread: b.thread, mission: b.mission, at: new Date().toISOString(), journalRef: j.hash };
    const writes: Omit<Item, "status">[] = [...this.touched].map(([path, what]) => { const content = `${this.id} ${what} ${path} for "${b.goal.slice(0, 120)}"`;
      return { key: `file:${path}`, kind: "file", content, hash: sha(content), tag }; });
    const result = redactSecrets(this.out.trim()).slice(0, 20_000);
    if (result) writes.push({ key: `result:${b.mission}:${b.thread}`, kind: "result", content: result, hash: sha(result), tag });
    return { output: this.out, writes };
  }

  async sleep() {
    if (!this.p) return;
    if (this.sessionId) await this.call("session/close", { sessionId: this.sessionId }).catch(() => {});
    this.p.stdin.end(); this.o.core.journal("spool.sleep", { spool: this.id });
  }
  /** Stop the current prompt (esc in the TUI). */
  async cancel() { if (this.sessionId) this.notify("session/cancel", { sessionId: this.sessionId }); }

  // ---- wire ----
  private call(method: string, params: unknown): Promise<any> {
    if (!this.p) return Promise.reject(new Error(`${this.id} is not running`));
    const id = ++this.seq; this.p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((res, rej) => this.waiting.set(id, { resolve: res, reject: rej }));
  }
  private notify(method: string, params: unknown) { this.p?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); }
  private reply(id: number | string, result: unknown) { this.p?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); }
  private fail(id: number | string, message: string) { this.p?.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message } }) + "\n"); }
  private read(d: string) {
    this.buf += d; let i;
    if (this.buf.length > 16_000_000) { this.err = "a message over 16 MB"; this.p?.kill(); this.buf = ""; return; } // a runaway harness can't eat memory
    while ((i = this.buf.indexOf("\n")) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (!line) continue;
      let m: any; try { m = JSON.parse(line); } catch { continue; }
      if (m.id !== undefined && !m.method) { const w = this.waiting.get(m.id); if (!w) continue; this.waiting.delete(m.id);
        m.error ? w.reject(Object.assign(new Error(rpcMessage(m.error)), { data: m.error.data, code: m.error.code })) : w.resolve(m.result); }
      else if (m.method === "session/update") this.update(m.params?.update ?? {});
      else if (m.method === "session/request_permission") this.permission(m.id, m.params).catch(() => this.reply(m.id, { outcome: { outcome: "cancelled" } }));
      else if (m.id !== undefined) this.fail(m.id, `elakyn does not offer ${m.method}`); }
  }
  private emit(e: SpoolEvent) { this.o.onEvent?.(e); }
  private push(e?: SpoolEvent) { if (e) this.queue.push(e); const w = this.wake; this.wake = undefined; w?.(); }
  private update(u: any) {
    const child = u._meta?.["opencode/child-session"];
    switch (u.sessionUpdate) {
      case "agent_message_chunk": if (child) return; { const text = u.content?.type === "text" ? clean(String(u.content.text)) : ""; if (!text) return;
        this.out += text; const e = { t: "text", text } as const; this.emit(e); this.push(e); return; }
      case "tool_call": case "tool_call_update": {
        const e: SpoolEvent = { t: "tool", id: String(u.toolCallId), title: clean(String(u.title ?? "")).slice(0, 300), kind: u.kind, status: u.status }; this.emit(e);
        if ((u.kind === "edit" || u.kind === "delete" || u.kind === "move") && u.status !== "failed")
          for (const l of u.locations ?? []) if (l.path) this.touched.set(l.path, u.kind === "edit" ? "changed" : u.kind === "delete" ? "deleted" : "moved");
        return; }
      case "plan": this.emit({ t: "plan", entries: (u.entries ?? []).slice(0, 50).map((x: any) => ({ content: clean(String(x.content ?? "")).slice(0, 300), status: String(x.status) })) }); return;
      case "usage_update": this.emit({ t: "usage", used: u.used, size: u.size, cost: u.cost?.amount }); return;
      case "session_info_update": { if (u.title) this.emit({ t: "title", title: clean(String(u.title)).slice(0, 120) });
        const r = u._meta?.["opencode/retry"]; if (r) this.emit({ t: "retry", attempt: r.attempt, message: r.error?.message ?? "" }); return; }
    }
  }
  /** The harness wants to do something: Kin's Gate decides, and only "once" is ever passed back. */
  private async permission(id: number | string, p: any) {
    const tc = p.toolCall ?? {}, opts: any[] = p.options ?? [];
    const pick = (kind: string) => opts.find(o => o.kind === kind)?.optionId;
    const title = clean(String(tc.title ?? "")).slice(0, 300), raw = tc.rawInput ?? {};
    const path = tc.locations?.[0]?.path ?? raw.filePath ?? raw.path;
    // Known kinds map to Kin's effects. Anything unknown, or an edit with no path, becomes a command-shaped ask:
    // it can never be silently allowed (an unmapped kind used to look like a write inside the workspace).
    const effect: Effect = tc.kind === "execute" ? { t: "exec", cmd: String(raw.command ?? title) }
      : tc.kind === "fetch" ? { t: "network", url: String(raw.url ?? "https://unknown.invalid") }
      : (tc.kind === "read" || tc.kind === "search") && path ? { t: "read", path: String(path) }
      : (tc.kind === "edit" || tc.kind === "delete" || tc.kind === "move") && path ? { t: "write", path: String(path) }
      : { t: "exec", cmd: `${this.id}: ${tc.kind ?? "action"} ${title}`.trim() };
    const ok = this.o.gate ? await this.o.gate.check(effect) : false;
    this.o.core.journal("spool.permission", { spool: this.id, title, effect, ok });
    const optionId = ok ? pick("allow_once") : pick("reject_once");
    this.reply(id, optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
  }
}

/** A JSON-RPC error as one line. A harness's uncaught exception arrives as the bare "Internal error" with the reason in
 *  data.details (the ACP SDK's shape): keep that reason, so "Hermes needs a 64K context" doesn't read as "Internal error". */
export function rpcMessage(e: { message?: unknown; data?: unknown }): string {
  const msg = typeof e?.message === "string" && e.message.trim() ? e.message.trim() : "error", d: any = e?.data;
  const why = typeof d === "string" ? d : typeof d?.details === "string" ? d.details : typeof d?.message === "string" ? d.message : "";
  const clean = why.replace(/\s+/g, " ").trim().slice(0, 600);
  return clean && !msg.includes(clean) ? `${msg}: ${clean}` : msg;
}
