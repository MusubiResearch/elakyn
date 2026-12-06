// /goal: a standing objective that survives the turn (the Ralph loop, as in Hermes Agent and Grok Build; ideas only,
// independent code). After each of Kin's turns a strict judge reads the goal, its extra criteria and her last reply and
// says done, continue or blocked. On continue she takes the next step by herself, as a plain user-role turn. It ends
// when the judge says done, it is blocked and needs you, it stalls (the same reason three rounds running, as Grok
// pauses), the turn budget runs out (20, as Hermes), or you pause or clear it. Anything else you say while it runs doesn't
// stop it: it joins the goal as a note she takes into account on her next step (and the judge checks it too).
// State lives in ~/.elakyn/goals/<session>.json, so /resume brings a goal back with its talk. A judge that can't be
// reached or answers in a shape we can't read counts as continue: the budget is the backstop (Hermes fails open too).
import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

export type GoalStatus = "active" | "paused" | "done" | "blocked";
export interface GoalState { text: string; criteria: string[]; status: GoalStatus; turns: number; max: number; reasons: string[]; set: string; /** what you said while it ran: she takes it in and keeps going */ notes?: string[]; ended?: string; why?: string }
export interface Verdict { verdict: "done" | "continue" | "blocked"; reason: string }

export const GOAL_MAX_TURNS = 20, GOAL_STALL = 3;
const CONTROL = ["status", "pause", "resume", "clear", "add", "remove", "criteria"] as const;
export type GoalCommand = { op: "set"; text: string; max?: number } | { op: "show" } | { op: (typeof CONTROL)[number]; arg: string };

/** /goal text, /goal status|pause|resume|clear, /goal add <criterion>, /goal remove <N|all>, /goal criteria, /goal -- <text that starts with a control word>, --turns N. */
export function parseGoal(arg: string): GoalCommand {
  let a = arg.trim(); if (!a) return { op: "show" };
  if (a.startsWith("-- ")) return withTurns(a.slice(3));
  const [w, ...rest] = a.split(/\s+/); const word = w.toLowerCase() as (typeof CONTROL)[number];
  if ((CONTROL as readonly string[]).includes(word)) return { op: word, arg: rest.join(" ").trim() };
  return withTurns(a);
}
function withTurns(t: string): GoalCommand {
  const m = t.match(/\s--turns\s+(\d+)\s*$/); const max = m ? Math.max(1, Math.min(200, Number(m[1]))) : undefined;
  return { op: "set", text: (m ? t.slice(0, m.index) : t).trim(), max };
}

export const JUDGE_SYSTEM = [
  "You judge whether an assistant has finished a standing goal. You are strict and conservative.",
  "Answer with one line of JSON and nothing else: {\"verdict\":\"done\"|\"continue\"|\"blocked\",\"reason\":\"<one short sentence>\"}.",
  "done: the last reply shows concrete evidence (a passing test, the output, the file changed) that the goal and every criterion are met. A claim without evidence is not done.",
  "continue: the work is not finished yet, or the last reply missed something, got something wrong, or ignored a requirement or a note. The assistant can fix that itself on its next step, so this is continue, never blocked. Name in the reason the next concrete step.",
  "blocked: ONLY when the assistant cannot take another step without the user: it asked the user a question, it needs a decision, a password, an approval or access only the user can give, or it said it is stuck and needs help. Mistakes and missing work are never blocked.",
  "When unsure between continue and blocked, answer continue.",
].join("\n");

export function judgePrompt(g: GoalState, lastReply: string): string {
  const tail = lastReply.length > 4096 ? "…" + lastReply.slice(-4096) : lastReply; // like Hermes: the last 4 KB
  return `Goal: ${g.text}\n${g.notes?.length ? `The user added while it ran:\n${g.notes.map(n => `- ${n}`).join("\n")}\n` : ""}${g.criteria.length ? `Also required:\n${g.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}\n` : ""}Turn ${g.turns} of ${g.max}.\n\nThe assistant's last reply:\n${tail}`;
}

/** Reads the judge's answer. Anything unreadable is continue (fail open; the budget is the backstop). */
export function readVerdict(raw: string | null | undefined): Verdict {
  const s = String(raw ?? ""); const j = s.match(/\{[\s\S]*?\}/);
  if (j) { try { const o = JSON.parse(j[0]); const v = String(o.verdict ?? "").toLowerCase();
    if (v === "done" || v === "continue" || v === "blocked") return { verdict: v, reason: String(o.reason ?? "").trim().slice(0, 300) || v }; } catch {} }
  const w = s.trim().toLowerCase().match(/^(done|continue|blocked)\b[:\s-]*(.*)$/s);
  if (w) return { verdict: w[1] as Verdict["verdict"], reason: w[2].trim().split("\n")[0].slice(0, 300) || w[1] };
  return { verdict: "continue", reason: "the judge's answer couldn't be read, so I'm carrying on" };
}

export const continuation = (g: GoalState, reason: string, fresh: string[] = []) =>
  `[Goal, turn ${g.turns + 1} of ${g.max}] Keep working toward the goal: ${g.text}${g.criteria.length ? `\nAlso required: ${g.criteria.join("; ")}` : ""}${fresh.length ? `\nI added while you worked (take it into account, then keep going):\n${fresh.map(n => `- ${n}`).join("\n")}` : ""}\nWhere it stands: ${reason}\nTake the next concrete step. When it's done, show the evidence (the test output, the result). If you need me, say exactly what.`;

export class Goals {
  private dir: string; constructor(dir: string) { this.dir = dir; }
  private file(session: string) { return join(this.dir, `${session.replace(/[^A-Za-z0-9_-]/g, "_")}.json`); }
  get(session: string): GoalState | undefined { try { return JSON.parse(readFileSync(this.file(session), "utf8")); } catch { return undefined; } }
  save(session: string, g: GoalState) { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); const f = this.file(session), t = `${f}.${process.pid}.tmp`;
    writeFileSync(t, JSON.stringify(g, null, 2) + "\n", { mode: 0o600 }); renameSync(t, f); return g; }
  set(session: string, text: string, max = GOAL_MAX_TURNS): GoalState {
    if (!text.trim()) throw new Error("A goal needs words: /goal <what done looks like>");
    return this.save(session, { text: text.trim(), criteria: [], status: "active", turns: 0, max, reasons: [], set: new Date().toISOString() }); }
  /** You said something while the goal ran: kept with the goal, so the next step and the judge take it in. */
  note(session: string, text: string) { const g = this.get(session); if (!g || g.status !== "active") return false; this.save(session, { ...g, notes: [...(g.notes ?? []), text.trim()].slice(-20) }); return true; }
  clear(session: string) { rmSync(this.file(session), { force: true }); }
  /** Apply a verdict after a turn. Returns what to do next: continue (with the prompt), or stop (with why). */
  step(session: string, v: Verdict): { next: "continue"; prompt: string; g: GoalState } | { next: "stop"; g: GoalState } {
    const g = this.get(session); if (!g || g.status !== "active") return { next: "stop", g: g! };
    g.turns++; g.reasons = [...g.reasons, v.reason].slice(-GOAL_STALL);
    const end = (status: GoalStatus, why: string) => { g.status = status; g.why = why; if (status === "done") g.ended = new Date().toISOString(); this.save(session, g); return { next: "stop" as const, g }; };
    if (v.verdict === "done") return end("done", v.reason);
    if (v.verdict === "blocked") return end("blocked", v.reason);
    if (g.turns >= g.max) return end("paused", `used all ${g.max} turns`);
    if (g.reasons.length >= GOAL_STALL && new Set(g.reasons.map(r => r.toLowerCase())).size === 1) return end("paused", `stuck on the same thing ${GOAL_STALL} rounds running: ${v.reason}`);
    this.save(session, g); return { next: "continue", prompt: continuation(g, v.reason), g };
  }
}

/** What the loop reports as it goes, so the terminal app (or a test) can show it. */
export type GoalEvent =
  | { kind: "checking" }
  | { kind: "judged"; verdict: Verdict; g: GoalState }
  | { kind: "continue"; reason: string; g: GoalState; notes: string[] }
  | { kind: "stop"; g: GoalState };
/** The goal loop itself, shared by the terminal app and the live test so both exercise the same code: take a turn, ask
 *  the judge, apply the verdict, fold in anything you said meanwhile, and go again until it stops. Returns the goal as
 *  it ended (undefined when it was cleared, paused or stopped from outside). */
export async function driveGoal(o: {
  goals: Goals; session: string; first: string;
  turn: (said: string) => Promise<string | undefined>;
  judge: (system: string, user: string) => Promise<string | null>;
  preempted: () => boolean; takeNotes: () => string[]; on?: (e: GoalEvent) => void;
}): Promise<GoalState | undefined> {
  let said = o.first;
  for (;;) {
    const reply = await o.turn(said);
    if (o.preempted() || reply === undefined) return undefined;
    const g = o.goals.get(o.session); if (!g || g.status !== "active") return undefined;
    o.on?.({ kind: "checking" });
    const v = readVerdict(await o.judge(JUDGE_SYSTEM, judgePrompt({ ...g, turns: g.turns + 1 }, reply)).catch(() => null));
    if (o.preempted()) return undefined;
    const r = o.goals.step(o.session, v); o.on?.({ kind: "judged", verdict: v, g: r.g });
    if (r.next === "stop") { o.on?.({ kind: "stop", g: r.g }); return r.g; }
    const fresh = o.takeNotes(); o.on?.({ kind: "continue", reason: v.reason, g: r.g, notes: fresh });
    said = fresh.length ? continuation(r.g, v.reason, fresh) : r.prompt;
  }
}

export function describeGoal(g: GoalState | undefined): string {
  if (!g) return "No goal. Set one with /goal <objective>, and say what done looks like (for example: until the tests pass).";
  const head = { active: "Working on", paused: "Paused", done: "Done", blocked: "Needs you" }[g.status];
  return `${head}: ${g.text}\n${g.turns}/${g.max} turns${g.why ? ` · ${g.why}` : ""}${g.criteria.length ? `\nAlso required:\n${g.criteria.map((c, i) => `  ${i + 1}. ${c}`).join("\n")}` : ""}`;
}
