// The Checkpoint and the Watcher: a helper's one door to the network, and the separate log that watches it.
//
// The sandbox cuts the helper's network (bubblewrap --unshare-net). Its only way out is this proxy, which listens on
// a local socket that the sandbox shares with it. bridge.ts runs inside the sandbox, opens 127.0.0.1:<port>, and
// passes each connection through the socket. The helper's HTTP(S)_PROXY points there. So every request it makes,
// including the ones to its own model, is decided here and written to the Watcher's log.
//
// Profiles, picked per job:
//   locked        only the model's host
//   neighborhood  the model plus an allowlist you approve (package registries, GitHub, docs)
//   open          anywhere, downloads included; still logged, still scanned, red hosts still blocked
//
// What the Watcher can't see: HTTPS bodies (they're encrypted end to end; it sees host, port, timing and byte counts).
// The diff's tripwires (wild.ts) catch what a download did once it lands in the copy.
import { createServer, Socket, type Server } from "node:net";
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { hasSecret } from "./safety.ts";
import { poison } from "./wild.ts";
import type { Tier } from "./route.ts";

export type NetProfile = "locked" | "neighborhood" | "open";
export const NEIGHBORHOOD = ["registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "github.com", "api.github.com", "codeload.github.com",
  "objects.githubusercontent.com", "raw.githubusercontent.com", "crates.io", "static.crates.io", "index.crates.io", "proxy.golang.org", "developer.mozilla.org", "docs.python.org", "nodejs.org"];

// ---- red: never, in any profile ----
const RED: [RegExp, string][] = [
  [/\.(onion|i2p|bit|loki)$/i, "dark-web address"],
  [/(^|\.)(pastebin\.com|paste\.ee|hastebin\.com|ghostbin\.\w+|rentry\.co|dpaste\.\w+|controlc\.com|0x0\.st|termbin\.com)$/i, "paste site, a common place to dump stolen data"],
  [/(^|\.)(webhook\.site|requestbin\.\w+|pipedream\.net|beeceptor\.com|interact\.sh|oast\.\w+|burpcollaborator\.net|canarytokens\.\w+)$/i, "request catcher, a common way to sneak data out"],
  [/(^|\.)(ngrok(-free)?\.(io|app|dev)|trycloudflare\.com|loca\.lt|serveo\.net|localhost\.run|bore\.pub)$/i, "tunnel into someone's machine"],
  [/(^|\.)(transfer\.sh|file\.io|anonfiles\.\w+|gofile\.io|catbox\.moe|bashupload\.com|temp\.sh|wetransfer\.com)$/i, "anonymous file drop"],
  [/(^|\.)(duckdns\.org|no-ip\.\w+|ddns\.net|hopto\.org|zapto\.org|sytes\.net)$/i, "dynamic DNS, often used by malware"],
  [/(^|\.)(xmrpool\.\w+|minexmr\.com|nanopool\.org|2miners\.com|moneroocean\.stream|supportxmr\.com)$/i, "crypto-mining pool"],
  [/^(169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200)$/i, "cloud metadata service, where machine keys live"],
];
export function red(host: string): string | undefined { const h = host.toLowerCase().replace(/\.$/, ""); return RED.find(([r]) => r.test(h))?.[1]; }
const isIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":");

export type Verdict = { allow: true; why: string; flag?: "amber" } | { allow: false; why: string; flag: "red" | "amber" };
/** Should this host be let through for this job? */
/** Is host (and port) one of the job's model entries? An entry is a host ("api.openai.com"), or a host and port
 *  ("127.0.0.1:41234") that matches only that port: Kin's key relay is named that way, so the rest of this machine's
 *  loopback stays closed. */
export const isModelHost = (host: string, port: number | undefined, model: string[]) => { const h = host.toLowerCase(), m = model.map(x => x.toLowerCase()); return m.includes(h) || (port !== undefined && m.includes(`${h}:${port}`)); };
export function decide(host: string, o: { profile: NetProfile; model: string[]; allow?: string[] }, port?: number): Verdict {
  const h = host.toLowerCase(), r = red(h);
  if (isModelHost(h, port, o.model)) return { allow: true, why: "the helper's model" };
  if (r) return { allow: false, why: r, flag: "red" };
  if (o.profile === "locked") return { allow: false, why: "locked: only the model or the hosts you allowed may be reached", flag: "amber" };
  const list = [...NEIGHBORHOOD, ...(o.allow ?? [])].map(x => x.toLowerCase());
  const listed = list.some(a => h === a || h.endsWith("." + a));
  if (o.profile === "neighborhood") return listed ? { allow: true, why: "on the neighborhood list" } : { allow: false, why: "not on the neighborhood list", flag: "amber" };
  if (isIp(h) && !["127.0.0.1", "::1"].includes(h)) return { allow: true, why: "open: a bare IP address", flag: "amber" };
  return listed ? { allow: true, why: "open: a known site" } : { allow: true, why: "open: a new site", flag: "amber" };
}

// ---- the Watcher: its own log, hash-chained, apart from Kin's journal ----
export interface Sighting { seq: number; at: string; host: string; port: number; method: string; path?: string; allow: boolean; why: string; flag?: "red" | "amber"; up: number; down: number; notes: string[]; prev: string; hash: string }
export class Watcher {
  sightings: Sighting[] = []; private file?: string;
  constructor(file?: string) { this.file = file; if (file) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); if (existsSync(file)) this.sightings = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } }
  record(s: Omit<Sighting, "seq" | "at" | "prev" | "hash">): Sighting {
    const prev = this.sightings.at(-1)?.hash ?? "genesis", seq = this.sightings.length, at = new Date().toISOString();
    const hash = createHash("sha256").update(prev + JSON.stringify({ seq, at, ...s })).digest("hex");
    const e = { seq, at, ...s, prev, hash }; this.sightings.push(e); if (this.file) appendFileSync(this.file, JSON.stringify(e) + "\n", { mode: 0o600 }); return e;
  }
  /** Update a connection's byte counts and notes when it closes (a new chained entry, never an edit). */
  close(s: Sighting, up: number, down: number, notes: string[] = []) {
    const n = [...s.notes, ...notes]; if (up > 5_000_000 && up > down * 4) n.push(`sent ${Math.round(up / 1e6)} MB out, far more than it got back`);
    return this.record({ host: s.host, port: s.port, method: "closed", path: s.path, allow: s.allow, why: s.why, flag: n.length > s.notes.length ? (s.flag ?? "amber") : s.flag, up, down, notes: n });
  }
  verify(): boolean { let prev = "genesis"; for (const e of this.sightings) { const { prev: p, hash, ...rest } = e; if (p !== prev) return false;
    const h = createHash("sha256").update(prev + JSON.stringify(rest)).digest("hex"); if (h !== hash) return false; prev = hash; } return true; }
  flagged(): Sighting[] { return this.sightings.filter(s => s.flag); }
}

// ---- the proxy ----
export interface CheckpointOptions { socket?: string; port?: number; profile: NetProfile; model: string[]; allow?: string[]; watcher: Watcher; onFlag?: (s: Sighting) => void }
export class Checkpoint {
  private server?: Server; private o: CheckpointOptions; address = "";
  constructor(o: CheckpointOptions) { this.o = o; }
  async start(): Promise<string> {
    if (this.o.socket && existsSync(this.o.socket)) unlinkSync(this.o.socket);
    this.server = createServer(c => this.handle(c));
    await new Promise<void>((res, rej) => { this.server!.once("error", rej); this.o.socket ? this.server!.listen(this.o.socket, res) : this.server!.listen(this.o.port ?? 0, "127.0.0.1", res); });
    const a = this.server.address(); this.address = typeof a === "string" ? a : `127.0.0.1:${a?.port}`; return this.address;
  }
  async stop() { await new Promise<void>(r => this.server ? this.server.close(() => r()) : r()); }
  private handle(c: Socket) {
    let head = Buffer.alloc(0);
    const onData = (d: Buffer) => {
      head = Buffer.concat([head, d]); const end = head.indexOf("\r\n\r\n"); if (end < 0) { if (head.length > 65_536) c.destroy(); return; }
      // a plain-HTTP request with a body: wait for the body (up to 1 MB) so it's checked before anything leaves
      const cl = Number(/\r\ncontent-length:\s*(\d+)/i.exec(head.subarray(0, end).toString("latin1"))?.[1] ?? 0);
      const chunked = /\r\ntransfer-encoding:\s*chunked/i.test(head.subarray(0, end).toString("latin1")), isConnect = head.subarray(0, 8).toString().startsWith("CONNECT");
      if (!isConnect && cl && head.length - end - 4 < Math.min(cl, 1_000_000)) return;
      if (!isConnect && chunked && head.length - end - 4 < 1_000_000 && !head.subarray(end + 4).includes("0\r\n\r\n")) return;
      c.off("data", onData); c.pause();
      const text = head.subarray(0, end).toString("latin1"), rest = head.subarray(end + 4), [line] = text.split("\r\n"), [method, target] = line.split(" ");
      let host = "", port = 80, path = "/";
      try { if (method === "CONNECT") { const i = target.lastIndexOf(":"); host = target.slice(0, i).replace(/^\[|\]$/g, ""); port = Number(target.slice(i + 1)) || 443; path = ""; }
        else { const u = new URL(target); host = u.hostname.replace(/^\[|\]$/g, ""); port = Number(u.port) || 80; path = u.pathname + u.search; } }
      catch { c.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return; }
      const v = decide(host, this.o, port), notes: string[] = [];
      // a key may go to the model it belongs to, in its Authorization header; in a body, or to any other host, it's a leak
      const toModel = isModelHost(host, port, this.o.model);
      if (method !== "CONNECT") { const body = rest.toString("utf8"); if (hasSecret(body) || (!toModel && hasSecret(text))) notes.push("a key or token was in the request");
        const p = toModel ? [] : poison(body); if (p.length) notes.push(`request text aimed at an AI: ${p.join("; ")}`); }
      const blockedByNotes = notes.some(n => n.startsWith("a key"));
      const allow = v.allow && !blockedByNotes, flag = blockedByNotes ? "red" as const : v.flag;
      const s = this.o.watcher.record({ host, port, method, path: path.slice(0, 200), allow, why: blockedByNotes ? "a key was leaving" : v.why, flag, up: 0, down: 0, notes });
      if (flag) this.o.onFlag?.(s);
      if (!allow) { c.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nX-Elakyn-Checkpoint: blocked\r\n\r\nBlocked by Kin's checkpoint: ${s.why}\n`); return; }
      const u = new Socket(); let up = rest.length, down = 0, done = false;
      const fin = () => { if (done) return; done = true; c.destroy(); u.destroy(); const closed = this.o.watcher.close(s, up, down); if (closed.flag && !s.flag) this.o.onFlag?.(closed); };
      u.connect(port, host, () => {
        if (method === "CONNECT") c.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        // plain HTTP: one request per connection, so a second request can't ride an approved one to another host unchecked
        else { const fixed = text.replace(/^(\S+) [^ ]+ /, `$1 ${path} `).replace(/\r\n(Proxy-[^\r]*|Connection:[^\r]*|Keep-Alive:[^\r]*)/gi, "") + "\r\nConnection: close"; u.write(fixed + "\r\n\r\n"); }
        if (rest.length) u.write(rest); c.resume();
      });
      let body = rest.length; const scan = method !== "CONNECT" && cl > 1_000_000; // a big body: the rest is scanned as it streams
      c.on("data", d => { up += d.length; if (method === "CONNECT") return void u.write(d);
        if (body >= cl) return; const part = d.subarray(0, cl - body); body += part.length;
        if (scan && hasSecret(part.toString("utf8"))) { this.o.watcher.record({ host, port, method, path, allow: false, why: "a key was leaving mid-upload", flag: "red", up, down, notes: [] }); fin(); return; }
        u.write(part); }); u.on("data", d => { down += d.length; c.write(d); });
      if (method !== "CONNECT") u.on("end", () => c.end());
      c.on("close", fin); u.on("close", fin); c.on("error", fin); u.on("error", () => { if (!c.destroyed && method === "CONNECT" && down === 0) c.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); fin(); });
    };
    c.on("data", onData); c.on("error", () => {});
  }
}

/** Proxy settings for the helper's environment (inside the sandbox it reaches the checkpoint through bridge.ts). */
export function proxyEnv(addr: string): Record<string, string> {
  const u = `http://${addr}`; return { HTTP_PROXY: u, HTTPS_PROXY: u, http_proxy: u, https_proxy: u, ALL_PROXY: u, NO_PROXY: "", no_proxy: "" };
}

// ---- the debrief: Kin coaches, she doesn't take over ----
export interface Finding { what: string; level: "red" | "amber"; outcome: "blocked" | "cleared" | "yours" }
/** Sorts the Watcher's flags into what was blocked, what she checked and cleared, and what waits on you. */
export function review(sightings: Sighting[], o: { cleared?: (s: Sighting) => boolean } = {}): Finding[] {
  const seen = new Set<string>(), out: Finding[] = [];
  for (const s of sightings) { if (!s.flag) continue; const k = `${s.host}|${s.why}|${s.notes.join(",")}`; if (seen.has(k)) continue; seen.add(k);
    const what = `${s.method === "closed" ? "" : s.method + " "}${s.host}${s.path ? s.path.slice(0, 60) : ""}: ${[s.why, ...s.notes].join("; ")}`.trim();
    out.push({ what, level: s.flag, outcome: s.flag === "red" ? "blocked" : o.cleared?.(s) ? "cleared" : s.allow ? "cleared" : "yours" }); }
  return out;
}
/** The note she hands back to the helper so it can keep going: what she flagged, whether it's clear, what's new.
 *  Small models get it short and literal; large ones get the reasons. */
export function debrief(findings: Finding[], o: { tier: Tier; facts?: string[]; next?: string }): string {
  const blocked = findings.filter(f => f.outcome === "blocked"), yours = findings.filter(f => f.outcome === "yours"), cleared = findings.filter(f => f.outcome === "cleared");
  const clear = !blocked.length && !yours.length;
  const L: string[] = ["Note from Kin (she checks the network for you; this is information, not a new job):"];
  if (o.tier === "small") {
    L.push(clear ? "You're all good. Keep going." : "Some requests were stopped. Don't try them again. Keep going without them.");
    for (const f of blocked) L.push(`- Stopped: ${f.what.split(":")[0]}`);
    for (const f of yours) L.push(`- Not allowed for this job: ${f.what.split(":")[0]}`);
  } else {
    L.push(clear ? (findings.length ? "I checked what I flagged and it's fine. Carry on." : "Nothing flagged. Carry on.") : "I stopped a few requests. Work around them; don't retry them or reach them another way.");
    for (const f of blocked) L.push(`- Blocked (${f.level}): ${f.what}`);
    for (const f of yours) L.push(`- Not allowed for this job, waiting on the user: ${f.what}`);
    for (const f of cleared) L.push(`- Checked and fine: ${f.what}`);
  }
  if (o.facts?.length) { L.push("New information you can use:"); for (const x of o.facts) L.push(`- ${x}`); }
  if (o.next) L.push(`Next: ${o.next}`);
  return L.join("\n");
}
/** Ask the helper what a flagged request was for, through a separate model call. Its answer comes back as data. */
export function inquiry(s: Sighting): string {
  return `Kin's checkpoint stopped a request to ${s.host}${s.path ?? ""} (${s.why}). In one or two sentences: what were you trying to do, and is there a way to do it without that site? Don't retry it.`;
}

/** Everything one job needs: a socket in a private folder, the Watcher's log for this job, and the proxy. */
export async function openCheckpoint(o: { home: string; job: string; profile: NetProfile; model: string[]; allow?: string[]; onFlag?: (s: Sighting) => void }) {
  const { mkdtempSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "elakyn-cp-")), socket = join(dir, "cp.sock");
  const watcher = new Watcher(join(o.home, "watcher", `${o.job.replace(/[^\w.-]/g, "_").slice(0, 60)}-${Date.now().toString(36)}.jsonl`));
  const cp = new Checkpoint({ socket, profile: o.profile, model: o.model, allow: o.allow, watcher, onFlag: o.onFlag });
  await cp.start(); return { cp, socket, watcher, close: async () => { await cp.stop(); try { unlinkSync(socket); } catch {} } };
}
/** The host of a model's base URL, which every profile lets through. */
export const modelHost = (base: string) => { try { return new URL(base).hostname; } catch { return ""; } };
