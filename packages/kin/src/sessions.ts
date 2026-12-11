// Sessions: every thread is saved as it happens, so you can come back to it.
// Studied (docs + Apache-2.0 source, ideas only): Grok Build (~/.grok/sessions keyed by workspace, --resume/-c,
// /fork, /rename, sessions list|search|delete, export), OpenCode and Claude Code (per-project history, resume picker).
// Elakyn's twist: a session is a *thread* of one Kin. Her memory is shared across all of them; a session holds
// only the conversation, and forking copies the talk, never her memory.
//
// Layout: ~/.elakyn/sessions/<workspace-key>/<id>.jsonl, one JSON object per line, append-only:
//   {"k":"meta", id, cwd, thread, title, created, parent?}   first line
//   {"k":"msg", role, content, at}                            each turn
//   {"k":"title", title, at, auto?}                           renames (last one wins); auto: taken from the first turn
//   {"k":"cut", turns, at}                                    /rewind: keep only the first `turns` user turns
//   {"k":"uncut", at}                                         /rewind undo: bring back what the last cut dropped
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path"; import { createHash, randomUUID } from "node:crypto";
import { defaultHome } from "./disk.ts"; import type { Msg } from "./loop.ts";

export interface SessionMeta { id: string; cwd: string; thread: string; title: string; created: number; parent?: string }
export interface SessionInfo extends SessionMeta { updated: number; turns: number; preview: string }
export interface Session extends SessionInfo { messages: Msg[] }

const keyOf = (cwd: string) => { const abs = resolve(cwd); const base = abs.split(/[\\/]/).filter(Boolean).pop() ?? "root";
  return `${base.replace(/[^\w.-]/g, "_").slice(0, 40)}-${createHash("sha1").update(abs).digest("hex").slice(0, 8)}`; };
export const titleFrom = (said: string) => { const s = said.replace(/@\S+/g, "").replace(/\s+/g, " ").trim(); return s.length > 48 ? s.slice(0, 47).trimEnd() + "…" : s || "untitled"; };

export class SessionStore {
  readonly dir: string; private cwd: string;
  constructor(cwd = process.cwd(), home = defaultHome()) { this.cwd = resolve(cwd); this.dir = join(home, "sessions", keyOf(cwd)); mkdirSync(this.dir, { recursive: true, mode: 0o700 }); try { chmodSync(join(home, "sessions"), 0o700); chmodSync(this.dir, 0o700); } catch {} }
  private file(id: string) { return join(this.dir, `${id}.jsonl`); }
  private write(id: string, o: object) { appendFileSync(this.file(id), JSON.stringify(o) + "\n", { mode: 0o600 }); }

  create(thread: string, title = "", parent?: string): string {
    const id = randomUUID(); this.write(id, { k: "meta", id, cwd: this.cwd, thread, title, created: tick(), ...(parent ? { parent } : {}) }); return id;
  }
  append(id: string, m: Msg) {
    if (!this.has(id)) return; this.write(id, { k: "msg", role: m.role, content: m.content, at: tick() });
    const s = this.info(id); if (s && s.title === "untitled" && m.role === "user") this.write(id, { k: "title", title: titleFrom(m.content), auto: true, at: tick() });
  }
  rename(id: string, title: string) { this.write(id, { k: "title", title, at: tick() }); }
  has(id: string) { return existsSync(this.file(id)); }
  /** Accepts a full id or any unique prefix of one (like git). */
  resolveId(idOrPrefix: string): string | undefined { if (this.has(idOrPrefix)) return idOrPrefix; const m = this.ids().filter(i => i.startsWith(idOrPrefix)); return m.length === 1 ? m[0] : undefined; }
  private ids() { return readdirSync(this.dir).filter(f => f.endsWith(".jsonl")).map(f => f.slice(0, -6)); }

  load(id: string): Session | undefined {
    if (!this.has(id)) return; let meta: SessionMeta | undefined; let messages: Msg[] = []; let title = "", updated = 0, auto = false; const dropped: Msg[][] = [];
    for (const line of readFileSync(this.file(id), "utf8").split("\n")) { if (!line) continue; let o: any; try { o = JSON.parse(line); } catch { continue; } // a torn last line never loses the rest
      if (o.k === "meta") { meta = o; title = o.title; auto = !o.title; updated = o.created; }
      else if (o.k === "msg") { messages.push({ role: o.role, content: o.content }); updated = o.at; }
      else if (o.k === "title") { title = o.title; auto = !!o.auto; }
      else if (o.k === "cut") { const at = userTurnStart(messages, o.turns); dropped.push(messages.slice(at)); messages = messages.slice(0, at); updated = o.at; }
      else if (o.k === "uncut") { messages = [...messages, ...(dropped.pop() ?? [])]; updated = o.at; } }
    // a title taken from the first thing you said follows the talk: after /rewind it is the first turn that's left
    // (or untitled when none is), and /rewind undo brings the old one back. A /rename stays as you set it.
    if (auto) { const first = messages.find(m => m.role === "user"); title = first ? titleFrom(first.content) : ""; }
    if (!meta) return; const lastUser = [...messages].reverse().find(m => m.role === "assistant") ?? messages[messages.length - 1];
    return { ...meta, title: title || "untitled", updated, turns: messages.filter(m => m.role === "user").length, preview: (lastUser?.content ?? "").replace(/\s+/g, " ").slice(0, 160), messages };
  }
  info(id: string): SessionInfo | undefined { const s = this.load(id); if (!s) return; const { messages, ...rest } = s; return rest; }
  /** Newest first. Empty sessions (opened, never spoken in) are left out. */
  list(limit = 50): SessionInfo[] { return this.ids().map(i => this.info(i)).filter((s): s is SessionInfo => !!s && s.turns > 0).sort((a, b) => b.updated - a.updated).slice(0, limit); }
  latest() { return this.list(1)[0]; }
  search(q: string) { const n = q.toLowerCase(); return this.ids().map(i => this.load(i)).filter((s): s is Session => !!s && s.turns > 0 &&
    (s.title.toLowerCase().includes(n) || s.messages.some(m => m.role === "user" && m.content.toLowerCase().includes(n)))).map(({ messages, ...r }) => r).sort((a, b) => b.updated - a.updated); }
  /** A peer that starts from a copy of the talk (optionally only the first `turns` user turns). */
  fork(id: string, thread: string, turns?: number): string | undefined {
    const s = this.load(id); if (!s) return; const nid = this.create(thread, `${s.title} (fork)`, id); let u = 0;
    for (const m of s.messages) { if (m.role === "user" && turns !== undefined && ++u > turns) break; this.write(nid, { k: "msg", role: m.role, content: m.content, at: tick() }); }
    return nid;
  }
  /** /rewind: keep only the first `turns` user turns of the talk (the file stays append-only; uncut() brings it back). */
  cut(id: string, turns: number) { if (this.has(id)) this.write(id, { k: "cut", turns, at: tick() }); }
  uncut(id: string) { if (this.has(id)) this.write(id, { k: "uncut", at: tick() }); }
  remove(id: string) { if (this.has(id)) rmSync(this.file(id)); }
  export(id: string): string | undefined {
    const s = this.load(id); if (!s) return;
    return [`# ${s.title}`, "", `_${new Date(s.created).toISOString()} · ${s.cwd} · thread ${s.thread}_`, "",
      ...s.messages.flatMap(m => [m.role === "user" ? "## You" : "## Kin", "", m.content, ""])].join("\n");
  }
}
/** Where the user turn number `turns` (0-based) starts; the whole length when there are fewer turns. */
export function userTurnStart(messages: Msg[], turns: number): number {
  let u = 0; for (let i = 0; i < messages.length; i++) if (messages[i].role === "user" && u++ === turns) return i; return messages.length;
}
// strictly increasing timestamps, so "newest first" never ties when two writes land in the same millisecond
let lastTick = 0; const tick = () => (lastTick = Math.max(Date.now(), lastTick + 1));
export const ago = (ms: number, now = Date.now()) => { const s = Math.max(0, (now - ms) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : s < 86400 * 30 ? `${Math.floor(s / 86400)}d` : new Date(ms).toISOString().slice(0, 10); };
