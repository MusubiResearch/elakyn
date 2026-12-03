// Boot and idle: what she does when she wakes, and how she keeps growing while nobody is talking.
import type { CoreBridge, Entry } from "./core.ts";

export interface WakeReport { ok: boolean; gapHours: number; unfinished: string[]; pending: number; brief: string[] }
export interface IdleJob { name: string; tier: Tier; run(core: CoreBridge, budget: Budget): Promise<string | void> }
export type Tier = "tidy" | "reflect" | "dream" | "prep";
export const TIER_AFTER_HOURS: Record<Tier, number> = { tidy: 0.25, reflect: 1, dream: 6, prep: 24 };
export interface Budget { cents: number; modelCalls: number } // idle work can't spend past this

/** Every start, and every time someone returns after a gap. */
export function wake(core: CoreBridge & { entries?: Entry[] }, entries: Entry[], now = Date.now()): WakeReport {
  const brief: string[] = [];
  // 1. integrity: refuse to continue on a broken journal
  if (!core.verifyJournal()) return { ok: false, gapHours: 0, unfinished: [], pending: 0, brief: ["My journal was altered. I won't act until it's restored."] };
  // 2. how long was she alone
  const last = [...entries].reverse().find(e => e.kind === "user.said");
  const gapHours = last ? (now - Date.parse(last.at)) / 3.6e6 : Infinity;
  // 3. work that started but never finished (crash, shutdown)
  const ended = new Set(entries.filter(e => e.kind === "task.end").map(e => (e.body as any).id));
  const unfinished = entries.filter(e => e.kind === "task.start" && !ended.has((e.body as any).id)).map(e => (e.body as any).id as string);
  if (unfinished.length) brief.push(`${unfinished.length} task(s) were interrupted; I'll resume or roll them back.`);
  // 4. what she did and what waits on you
  const idle = entries.filter(e => e.kind === "idle.done" && (!last || e.seq > last.seq));
  for (const e of idle) brief.push((e.body as any).note);
  const pending = entries.filter(e => e.kind === "decision.waiting" && !entries.some(x => x.kind === "decision.settled" && (x.body as any).id === (e.body as any).id)).length;
  if (pending) brief.push(`${pending} thing(s) need your call.`);
  core.journal("wake", { gapHours: Number.isFinite(gapHours) ? +gapHours.toFixed(2) : null, unfinished, pending });
  return { ok: true, gapHours, unfinished, pending, brief };
}

/** Runs each tier once per idle stretch, in order, inside a budget. Changes to herself are proposals only. */
export class Idle {
  private jobs: IdleJob[] = []; private done = new Set<Tier>();
  private core: CoreBridge; private budget: Budget;
  constructor(core: CoreBridge, budget: Budget = { cents: 0, modelCalls: 20 }) { this.core = core; this.budget = budget; }
  add(j: IdleJob) { this.jobs.push(j); return this; }
  reset() { this.done.clear(); } // someone talked to her
  async tick(idleHours: number): Promise<string[]> {
    const notes: string[] = [];
    for (const tier of Object.keys(TIER_AFTER_HOURS) as Tier[]) {
      if (idleHours < TIER_AFTER_HOURS[tier] || this.done.has(tier)) continue;
      this.done.add(tier);
      for (const j of this.jobs.filter(j => j.tier === tier)) {
        try { const note = await j.run(this.core, this.budget); if (note) { notes.push(note); this.core.journal("idle.done", { job: j.name, tier, note }); } }
        catch (err) { this.core.journal("idle.failed", { job: j.name, tier, err: String(err) }); }
      }
    }
    return notes;
  }
}
