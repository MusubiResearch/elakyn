// Tidy (15 min idle) and Prep (24 hr idle). No model calls; cheap and safe.
import type { CoreBridge, Entry } from "./core.ts"; import type { IdleJob } from "./boot.ts";
import type { Spool } from "./spool.ts"; import type { Gate } from "./gate.ts"; import type { SkillStore } from "./reflect.ts";
type Tidyable = CoreBridge & { tidy(): { superseded: number; quarantined: number; contested: number; live: number }; read(): readonly Entry[] };

export const tidyJob = (): IdleJob => ({
  name: "tidy", tier: "tidy",
  async run(core) {
    const c = core as Tidyable, r = c.tidy();
    // digest of the journal since the last tidy (the journal itself is never edited)
    const all = c.read(), from = [...all].reverse().find(e => e.kind === "tidy.digest")?.seq ?? -1;
    const kinds: Record<string, number> = {}; for (const e of all) if (e.seq > from) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1;
    core.journal("tidy.digest", { since: from + 1, kinds, ...r });
    const flags = [r.superseded && `merged ${r.superseded} old version(s)`, r.quarantined && `${r.quarantined} quarantined`, r.contested && `${r.contested} conflict(s) waiting`].filter(Boolean);
    if (flags.length) return `Tidied memory: ${flags.join(", ")}.`;
  },
});

/** Pre-heats the spools she used most this week, if you already allowed launching them. */
export const prepJob = (spools: Spool[], gate: Gate, skills?: SkillStore): IdleJob => ({
  name: "prep", tier: "prep",
  async run(core) {
    const c = core as Tidyable, week = Date.now() - 7 * 864e5, use: Record<string, number> = {};
    for (const e of c.read()) if (e.kind === "spool.used" && Date.parse(e.at) > week) { const id = (e.body as any).id; use[id] = (use[id] ?? 0) + 1; }
    const top = spools.filter(s => use[s.id]).sort((a, b) => use[b.id] - use[a.id]).slice(0, 2), warmed: string[] = [];
    for (const s of top) if (await gate.check({ t: "exec", cmd: `spool ${s.id}` }, { quiet: true })) { try { await s.start(); warmed.push(s.id); } catch {} }
    const waiting = c.read().filter(e => e.kind === "decision.waiting").length - c.read().filter(e => e.kind === "decision.settled").length;
    const parts = [warmed.length && `warmed up ${warmed.join(" and ")}`, waiting > 0 && `${waiting} decision(s) ready for you`, skills?.pending.length && `${skills.pending.length} skill(s) to review`].filter(Boolean);
    core.journal("prep.done", { warmed, waiting });
    if (parts.length) return `Ready for you: ${parts.join(", ")}.`;
  },
});
