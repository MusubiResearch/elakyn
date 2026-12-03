// The Dream job: while you're away, she practises old tasks with skills she drafted,
// and keeps only the ones that make her better. Winners wait for your OK; nothing goes live alone.
import type { CoreBridge } from "./core.ts";
import type { Budget, IdleJob } from "./boot.ts";

export interface Case { id: string; prompt: string; check(output: string): boolean } // deterministic grader
export interface Proposal { name: string; text: string; reason: string }
export interface Solver { solve(prompt: string, skills: string[]): Promise<string> }   // her loop, run in the sandbox
export interface DreamSource { cases(): Case[]; proposals(): Proposal[]; activeSkills(): string[] }
export interface Trial { skill: string; baseline: number; withSkill: number; regressions: string[]; verdict: "keep" | "drop" | "unfinished" }

export async function dream(core: CoreBridge, src: DreamSource, solver: Solver, budget: Budget): Promise<Trial[]> {
  const active = src.activeSkills(), cases = src.cases(), trials: Trial[] = [];
  let calls = 0; const can = () => calls < budget.modelCalls;
  const score = async (skills: string[]) => {
    const passed = new Set<string>();
    for (const c of cases) { if (!can()) return null; calls++; try { if (c.check(await solver.solve(c.prompt, skills))) passed.add(c.id); } catch {} }
    return passed;
  };
  const base = await score(active);
  if (!base) { core.journal("dream.skipped", { why: "budget too small for a baseline" }); return trials; }
  for (const p of src.proposals()) {
    const withIt = await score([...active, p.text]);
    if (!withIt) { trials.push({ skill: p.name, baseline: base.size, withSkill: 0, regressions: [], verdict: "unfinished" }); break; }
    const regressions = [...base].filter(id => !withIt.has(id));
    const keep = withIt.size > base.size && regressions.length === 0; // must help and must not break anything
    const t: Trial = { skill: p.name, baseline: base.size, withSkill: withIt.size, regressions, verdict: keep ? "keep" : "drop" };
    trials.push(t); core.journal("dream.trial", { ...t, reason: p.reason, of: cases.length });
    if (keep) core.journal("decision.waiting", { id: `skill:${p.name}`, ask: `Adopt skill "${p.name}"? It passed ${withIt.size}/${cases.length} practice tasks vs ${base.size} without it.` });
  }
  core.journal("dream.used", { modelCalls: calls });
  return trials;
}

export const dreamJob = (src: DreamSource, solver: Solver): IdleJob => ({
  name: "dream", tier: "dream",
  async run(core, budget) {
    const t = await dream(core, src, solver, budget);
    if (!t.length) return;
    const kept = t.filter(x => x.verdict === "keep").length;
    return `Practised ${src.cases().length} old tasks with ${t.length} new skill(s); ${kept} made me better and wait for your OK.`;
  },
});
