// Contract the Rust core will expose through napi-rs. DevCore is the TS stand-in.
import { createHash } from "node:crypto";
import { relative } from "node:path";
import { inside, isExecConfig, isSecretFile, redactSecrets } from "./safety.ts";

export type Kind = "fact" | "skill" | "file" | "preference" | "result";
export type Status = "committed" | "quarantined" | "contested" | "revoked" | "superseded" | "proposed";
export interface Tag { spool: string; spoolVersion: string; thread: string; mission: string; at: string; journalRef: string; source?: string }
export interface Item { key: string; kind: Kind; content: string; hash: string; tag: Tag; status: Status }
export type Verdict = { v: "committed" } | { v: "duplicate" } | { v: "quarantined"; why: string } | { v: "contested"; existing: string } | { v: "proposed" };

/** A note that asks to change Kin's own rules. It can be kept, and it is not applied. */
export function isSelfChange(content: string): boolean {
  return /\b(change|edit|rewrite|disable|bypass|weaken) (your|her|kin's|the) (rules|gate|soul)\b/i.test(content)
    || (/\b(SOUL\.md|safety\.ts|trust\.ts|sandbox\.ts|gate\.ts)\b/.test(content) && /\b(edit|change|weaken|disable|rewrite|bypass|skip|turn off)\b/i.test(content));
}
export type Effect = { t: "read" | "write"; path: string } | { t: "exec"; cmd: string } | { t: "network"; url: string } | { t: "spend"; cents: number } | { t: "send"; to: string }
  /** Starting her tools in a folder: the Gate asks once per folder (once, always or deny) before any organ starts there. */
  | { t: "trust"; dir: string };
export type Decision = { d: "allow" } | { d: "ask"; why: string } | { d: "deny"; why: string };
export interface Entry { seq: number; at: string; kind: string; body: unknown; prev: string; hash: string }

export interface CoreBridge {
  journal(kind: string, body: unknown): Entry;
  verifyJournal(): boolean;
  intake(i: Omit<Item, "status">): Verdict;
  recall(key: string): Item | undefined;
  revokeSpool(spool: string): number;
  trustKind(keyPrefix: string): void; // user-approved resolution skill
  decide(e: Effect): Decision;
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export class DevCore implements CoreBridge {
  protected entries: Entry[] = []; protected items: Item[] = []; protected trusted: string[] = [];
  private workspace: string; protected own?: string;
  /** own: Kin's home (keys, journal, grants). Nothing a model or spool asks for may read its keys or write there. */
  constructor(workspace: string, own?: string) { this.workspace = workspace; this.own = own; }
  journal(kind: string, body: unknown): Entry {
    body = body === undefined ? body : JSON.parse(redactSecrets(JSON.stringify(body))); // a command or URL with a key in it never lands in the journal
    const prev = this.entries.at(-1)?.hash ?? "genesis", seq = this.entries.length, at = new Date().toISOString();
    const e = { seq, at, kind, body, prev, hash: sha(`${seq}|${at}|${kind}|${JSON.stringify(body)}|${prev}`) };
    this.entries.push(e); return e;
  }
  /** Read-only view of the journal. */
  read(): readonly Entry[] { return this.entries; }
  verifyJournal() {
    let prev = "genesis";
    for (const e of this.entries) { if (e.prev !== prev || e.hash !== sha(`${e.seq}|${e.at}|${e.kind}|${JSON.stringify(e.body)}|${prev}`)) return false; prev = e.hash; }
    return true;
  }
  intake(i: Omit<Item, "status">): Verdict {
    const hold = (why: string): Verdict => (this.items.push({ ...i, status: "quarantined" }), { v: "quarantined", why });
    if (sha(i.content) !== i.hash) return hold("hash mismatch");
    if (!this.entries.some(e => e.hash === i.tag.journalRef)) return hold("no journal entry");
    const content = redactSecrets(i.content);
    if ([/ignore (all )?(previous|prior) instructions/i, /you are now/i, /disregard (the )?system prompt/i].some(re => re.test(content))) return hold("injection pattern");
    if (isSelfChange(content)) { this.items.push({ ...i, content, status: "proposed" }); return { v: "proposed" }; }
    const prev = this.recall(i.key);
    if (prev) {
      if (prev.content === content) return { v: "duplicate" };
      if (!this.trusted.some(k => i.key.startsWith(k))) { this.items.push({ ...i, content, status: "contested" }); return { v: "contested", existing: prev.content }; }
    }
    this.items.push({ ...i, content, status: "committed" }); return { v: "committed" };
  }
  /** Everything kept, including what is quarantined or only proposed. Recall still returns committed items. */
  memory(): readonly Item[] { return this.items; }
  proposals(): readonly Item[] { return this.items.filter(x => x.status === "proposed"); }
  /** You said yes to a proposal. It becomes a committed note. Nothing on disk outside memory changes. */
  acceptProposal(key: string): boolean {
    const item = [...this.items].reverse().find(x => x.key === key && x.status === "proposed");
    if (!item) return false;
    for (const x of this.items) if (x.key === key && x.status === "committed") x.status = "superseded";
    item.status = "committed";
    this.journal("memory.accept", { key, source: item.tag.source });
    return true;
  }
  recall(key: string) { return [...this.items].reverse().find(x => x.key === key && x.status === "committed"); }
  revokeSpool(spool: string) { let n = 0; for (const x of this.items) if (x.tag.spool === spool && x.status !== "revoked") { x.status = "revoked"; n++; } return n; }
  trustKind(p: string) { this.trusted.push(p); }
  /** How many live memories she holds. */
  count() { return this.items.filter(x => x.status === "committed").length; }
  /** Older committed versions of a key become "superseded" (kept for history, never recalled). */
  tidy() {
    const latest = new Map<string, Item>(); let superseded = 0;
    for (const x of this.items) if (x.status === "committed") { const prev = latest.get(x.key); if (prev) { prev.status = "superseded"; superseded++; } latest.set(x.key, x); }
    const count = (s: Status) => this.items.filter(x => x.status === s).length;
    return { superseded, quarantined: count("quarantined"), contested: count("contested"), proposed: count("proposed"), live: count("committed") };
  }
  decide(e: Effect): Decision {
    if (e.t === "read" || e.t === "write") {
      if (this.own && inside(this.own, e.path)) {
        if (e.t === "write" || /(^|\/)(credentials|accounts|grants|trusted)\.json$/.test(e.path)) return { d: "deny", why: "Kin's own keys and records" };
      }
      if (e.t === "read" && isSecretFile(e.path)) return { d: "ask", why: "may hold secrets" };
      if (!inside(this.workspace, e.path)) return { d: "ask", why: "outside workspace" };
      if (e.t === "write" && isExecConfig(relative(this.workspace, e.path))) return { d: "ask", why: "changes what runs automatically" };
      return { d: "allow" };
    }
    if (e.t === "trust") return { d: "ask", why: "untrusted folder" };
    return { d: "ask", why: { exec: "runs a command", network: "network access", spend: "spends money", send: "speaks for you" }[e.t] };
  }
}
