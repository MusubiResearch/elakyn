// Reflect: turns her past mistakes into practice tasks and drafts skills to fix them.
// Practice set, proposals and adopted skills live on disk and feed the Dream job.
import { existsSync, readFileSync } from "node:fs"; import { join } from "node:path";
import type { CoreBridge, Entry } from "./core.ts"; import type { IdleJob } from "./boot.ts";
import type { Case, DreamSource, Proposal } from "./dream.ts"; import { atomicWrite } from "./disk.ts";

export type Check = { kind: "equals" | "includes" | "regex"; value: string };
export interface StoredCase { id: string; prompt: string; check: Check; from: string }
export interface TaskEnd { id: string; prompt: string; output: string; ok: boolean; expect?: Check; feedback?: string }
export interface Drafter { draft(failure: TaskEnd): Promise<Proposal | null> } // model writes a skill; one call each

export const toCase = (s: StoredCase): Case => ({ id: s.id, prompt: s.prompt, check: o =>
  s.check.kind === "equals" ? o.trim() === s.check.value.trim() : s.check.kind === "includes" ? o.toLowerCase().includes(s.check.value.toLowerCase()) : new RegExp(s.check.value, "i").test(o) });

export class SkillStore implements DreamSource {
  private dir: string; practice: StoredCase[]; pending: Proposal[]; active: Proposal[]; seen: string[];
  constructor(dir: string) {
    this.dir = dir; const r = <T>(f: string, d: T): T => existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : d;
    this.practice = r("practice.json", []); this.pending = r("proposals.json", []); this.active = r("skills.json", []); this.seen = r("reflected.json", []);
  }
  save() { const w = (f: string, d: unknown) => atomicWrite(join(this.dir, f), d);
    w("practice.json", this.practice); w("proposals.json", this.pending); w("skills.json", this.active); w("reflected.json", this.seen); }
  cases() { return this.practice.map(toCase); }
  proposals() { return this.pending; }
  activeSkills() { return this.active.map(s => s.text); }
  adopt(name: string) { const p = this.pending.find(x => x.name === name); if (!p) return false;
    this.active.push(p); this.pending = this.pending.filter(x => x !== p); this.save(); return true; }
  reject(name: string) { const n = this.pending.length; this.pending = this.pending.filter(x => x.name !== name); this.save(); return n !== this.pending.length; }
}

export async function reflect(core: CoreBridge & { read(): readonly Entry[] }, store: SkillStore, drafter: Drafter, maxDrafts: number) {
  const fails = core.read().filter(e => e.kind === "task.end").map(e => e.body as TaskEnd)
    .filter(t => !t.ok && t.expect && !store.seen.includes(t.id));
  let drafted = 0;
  for (const t of fails) {
    store.seen.push(t.id);
    if (!store.practice.some(p => p.prompt === t.prompt)) store.practice.push({ id: `case-${t.id}`, prompt: t.prompt, check: t.expect!, from: t.id });
    if (drafted >= maxDrafts) continue;
    const p = await drafter.draft(t); drafted++;
    if (p && !store.pending.some(x => x.name === p.name) && !store.active.some(x => x.name === p.name)) store.pending.push(p);
  }
  store.save(); core.journal("reflect.done", { failures: fails.length, drafted, practice: store.practice.length });
  return { failures: fails.length, drafted };
}

export const reflectJob = (store: SkillStore, drafter: Drafter): IdleJob => ({
  name: "reflect", tier: "reflect",
  async run(core, budget) {
    const r = await reflect(core as any, store, drafter, Math.min(5, budget.modelCalls));
    if (r.failures) return `Looked at ${r.failures} thing(s) I got wrong, made them practice tasks, and drafted ${r.drafted} skill(s).`;
  },
});
