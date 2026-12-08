// DiskCore: DevCore that remembers across restarts. Journal is append-only JSONL;
// memory and trust are snapshots written atomically. A tampered journal refuses to load.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os"; import { join } from "node:path";
import { DevCore, type Entry, type Item, type Verdict } from "./core.ts";
import { remember } from "./memory.ts";
import { Pool } from "./pool.ts";

export const defaultHome = () => process.env.ELAKYN_HOME ?? join(homedir(), ".elakyn");
// Owner-only: transcripts, memory and the journal are private to your account (0700 folder, 0600 files).
export const atomicWrite = (path: string, data: unknown) => { writeFileSync(path + ".tmp", JSON.stringify(data, null, 2), { mode: 0o600 }); renameSync(path + ".tmp", path); };
export const privateDir = (dir: string) => { mkdirSync(dir, { recursive: true, mode: 0o700 }); try { chmodSync(dir, 0o700); } catch {} };
const readJson = <T>(path: string, fallback: T): T => existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : fallback;

export class DiskCore extends DevCore {
  private dir: string;
  constructor(workspace: string, dir = defaultHome()) {
    super(workspace, dir); this.dir = dir; privateDir(dir);
    const jf = join(dir, "journal.jsonl");
    if (existsSync(jf)) this.entries = readFileSync(jf, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l) as Entry);
    if (!this.verifyJournal()) throw new Error(`Elakyn journal at ${jf} was altered. Refusing to wake until it is restored.`);
    this.items = readJson<Item[]>(join(dir, "memory.json"), []);
    this.trusted = readJson<string[]>(join(dir, "trust.json"), []);
    this.bringForward();
  }
  /** Notes from before one memory have no source, and pool lessons lived in their own file. Bring both into this store once. */
  private bringForward() {
    let stamped = false;
    for (const i of this.items) if (i.tag && !i.tag.source) { i.tag.source = "kin"; stamped = true; }
    if (stamped) this.save();
    const file = join(this.dir, "pool.jsonl");
    if (!existsSync(file)) return;
    const seen = new Set(this.items.map(i => i.key));
    for (const l of new Pool(file).active()) {
      const key = `pool:${l.id}`;
      if (seen.has(key) || !l.text?.trim()) continue;
      remember(this, { source: "pool", key, kind: "result", content: l.text, mission: l.job ?? "" });
      seen.add(key);
    }
  }
  override journal(kind: string, body: unknown): Entry {
    const e = super.journal(kind, body); appendFileSync(join(this.dir, "journal.jsonl"), JSON.stringify(e) + "\n", { mode: 0o600 }); return e;
  }
  override intake(i: Omit<Item, "status">): Verdict { const v = super.intake(i); this.save(); return v; }
  override revokeSpool(spool: string) { const n = super.revokeSpool(spool); this.save(); return n; }
  override trustKind(p: string) { super.trustKind(p); atomicWrite(join(this.dir, "trust.json"), this.trusted); }
  override tidy() { const r = super.tidy(); this.save(); return r; }
  override acceptProposal(key: string) { const ok = super.acceptProposal(key); if (ok) this.save(); return ok; }
  private save() { atomicWrite(join(this.dir, "memory.json"), this.items); }
}
