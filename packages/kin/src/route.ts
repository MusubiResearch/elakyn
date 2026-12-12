// How Kin directs the models she has. Every model she's connected to (local or cloud, free or paid) gets a profile:
// how big it is, how much it can hold, whether it really uses tools (the tool check), how fast it answered. From that
// she picks a coaching style and who does a job:
//   - small models (under ~8B): one step per reply, exact instructions, the real text quoted back to them, and Kin
//     checks every result before it counts. They never run a helper's long loop on their own.
//   - medium models: a few steps at a time, checked at the end of each.
//   - large models: the whole job, with the goal and the finish line.
// Routing: a quick job goes to OpenCode, a long one to Hermes, a job with separate parts can go to both at once, and
// anything a helper's model can't carry stays with Kin, who coaches her own model through it. Kin is always the mind;
// helpers are hands she lends a model to.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ModelInfo } from "./auth/catalog.ts";
import type { ToolCheck } from "./toolcheck.ts";

export type Tier = "small" | "medium" | "large";
export type Helper = "kin" | "opencode" | "hermes";
export interface ModelProfile {
  ref: string; local: boolean; free: boolean; tier: Tier; context?: number;
  tools: "real" | "faked" | "unknown"; toolMs?: number; checked?: string;
  /** The address the tool check (and the context reading) was made against. A check counts only for this model at this
   *  address: a different base means a different server, maybe a different model behind the same name. */
  base?: string;
}
export const HELPER_NEEDS: Record<Exclude<Helper, "kin">, { context: number; tier: Tier }> = {
  hermes: { context: 64_000, tier: "medium" },   // Hermes refuses models under 64K context
  opencode: { context: 16_000, tier: "medium" },
};
const RANK: Record<Tier, number> = { small: 0, medium: 1, large: 2 };

/** Size from the model's name (qwen3:1.7b, llama3.1-70b, gpt-oss-20b, 8x7b), else from what the catalog says. */
export function tierOf(ref: string, info?: ModelInfo, local = false): Tier {
  const name = ref.toLowerCase(), moe = name.match(/(\d+)x(\d+(?:\.\d+)?)b\b/);
  const b = moe ? Number(moe[1]) * Number(moe[2]) : Number(name.match(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b\b/)?.[1] ?? NaN);
  if (!Number.isNaN(b)) return b < 8 ? "small" : b < 30 ? "medium" : "large";
  if (/\b(mini|nano|tiny|small|lite|flash-lite|haiku)\b/.test(name)) return "medium";
  return local ? "medium" : "large"; // an unnamed hosted model is a frontier one more often than not
}

export function profileOf(ref: string, o: { info?: ModelInfo; local?: boolean; check?: ToolCheck; context?: number } = {}): ModelProfile {
  const local = !!o.local, free = local || /(:free|-free)\b/.test(ref) || (o.info?.cost?.input === 0 && o.info?.cost?.output === 0);
  return { ref, local, free, tier: tierOf(ref, o.info, local), context: o.context ?? o.info?.context,
    tools: o.check ? (o.check.ok ? "real" : o.check.why === "error" ? "unknown" : "faked") : o.info?.tools === false ? "faked" : "unknown",
    toolMs: o.check?.ms, checked: o.check ? new Date().toISOString() : undefined };
}

/** Can this model carry that helper? Says why not, in Kin's words. */
/** Probation: a small model whose tool calls were proven real may still carry a helper when the job has a check
 *  command. Kin coaches it step by step, and its work is kept only if the check passes (a coached qwen3:1.7b passed a
 *  live best-of run on Dec 6, 2026; uncoached, it wrote placeholders). It also gets a smaller context floor (32K). */
export const PROBATION_CONTEXT = 32_768;
export function fits(p: ModelProfile, h: Exclude<Helper, "kin">, o: { checked?: boolean } = {}): { ok: boolean; why?: string; probation?: boolean } {
  const need = HELPER_NEEDS[h];
  if (p.tools === "faked") return { ok: false, why: `${p.ref} fakes tool calls` };
  const probation = RANK[p.tier] < RANK[need.tier] && !!o.checked && p.tools === "real";
  if (RANK[p.tier] < RANK[need.tier] && !probation) return { ok: false, why: o.checked ? `${p.ref} is too small to run ${h}, and its tool calls aren't proven yet` : `${p.ref} is too small to run ${h} on its own without a check to prove the work` };
  const floor = probation ? PROBATION_CONTEXT : need.context;
  if (p.context !== undefined && p.context < floor) return { ok: false, why: `${p.ref} holds ${p.context.toLocaleString("en-US")} tokens and ${h} needs ${floor.toLocaleString("en-US")}` };
  return probation ? { ok: true, probation: true } : { ok: true };
}

/** What kind of job this is. Long: several steps, a whole feature, a goal. Split: separate parts joined by "and also". */
export function sizeJob(text: string): { long: boolean; parts: string[] } {
  const t = text.trim(), parts = t.split(/\s*(?:;|\band also\b|\bthen separately\b|\bmeanwhile\b)\s*/i).filter(s => s.length > 3);
  const long = t.length > 280 || /\b(refactor|migrate|build (a|the)|implement|set up|across (the|all)|every file|end[- ]to[- ]end|research|investigate|until)\b/i.test(t)
    || (t.match(/\b(then|after that|next)\b/gi) ?? []).length >= 2;
  return { long, parts: parts.length > 1 ? parts : [t] };
}

export interface Assignment { helper: Helper; model: string; job: string; coach: Tier; why: string }

/** Kin decides who does what, on which model. `own` is her own model; `models` is everything she can lend. */
export function route(text: string, own: ModelProfile, models: ModelProfile[], have: { hermes?: boolean; opencode?: boolean } = {}, o: { checked?: boolean } = {}): Assignment[] {
  const { long, parts } = sizeJob(text);
  const pool = [own, ...models.filter(m => m.ref !== own.ref)];
  const best = (h: Exclude<Helper, "kin">) => pool.filter(m => fits(m, h, o).ok)
    .sort((a, b) => RANK[b.tier] - RANK[a.tier] || Number(b.free) - Number(a.free) || Number(b.local) - Number(a.local) || (a.toolMs ?? 9e9) - (b.toolMs ?? 9e9))[0];
  const one = (job: string, isLong: boolean): Assignment => {
    const want: Exclude<Helper, "kin"> = isLong ? "hermes" : "opencode";
    const order: Exclude<Helper, "kin">[] = isLong ? ["hermes", "opencode"] : ["opencode", "hermes"];
    for (const h of order) { if (!have[h]) continue; const m = best(h);
      if (m) { const pr = fits(m, h, o).probation ? " (on probation: a small model, kept only if the check passes)" : "";
        return { helper: h, model: m.ref, job, coach: m.tier, why: (h === want ? `${isLong ? "a long job" : "a quick job"}, on ${m.ref}` : `${want} can't take it, so ${h}, on ${m.ref}`) + pr }; } }
    const why = have[want] ? fits(own, want, o).why ?? `no model fits ${want}` : `${want} isn't installed`;
    return { helper: "kin", model: own.ref, job, coach: own.tier, why: `I'll do it myself, coaching ${own.ref} step by step (${why})` };
  };
  if (parts.length > 1) return parts.slice(0, 4).map(p => one(p, sizeJob(p).long));
  return [one(text.trim(), long)];
}

/** How Kin talks to a model of this size. Added to the system prompt for that model's turns. */
export function coaching(t: Tier): string {
  if (t === "small") return [
    "Work in tiny steps: call one tool at a time. After each result, go straight on to the next step, and keep going until every step of the job is done. Don't stop to offer options.",
    "When you write a file, write the real content. Copy text exactly as the tool returned it; never write placeholders like \"YOUR CONTENT HERE\" or a description of the text.",
    "If you are unsure, say so in one sentence instead of guessing. Kin checks every result.",
  ].join(" ");
  if (t === "medium") return "Work a few steps at a time and check each result before the next. Write real content, never placeholders. Say plainly when something failed.";
  return "Take the whole job: plan it, do it, and check the finish line yourself before you report. Say plainly what you didn't do.";
}
export const STEP_LIMIT: Record<Tier, number> = { small: 24, medium: 16, large: 12 }; // small models take more, smaller steps

/** Kin's check on a helper's (or her own model's) write: text that stands in for the real thing. */
export function looksPlaceholder(text: string): boolean {
  return /\b(your (content|text) here|exact text from|content of [\w./-]+\.\w+|insert (text|content)|lorem ipsum|todo: fill|placeholder)\b/i.test(text) || /^#+\s*your\b/i.test(text.trim());
}

// ---- the profiles she keeps (~/.elakyn/models.json) ----
export function loadProfiles(path: string): Record<string, ModelProfile> { try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}; } catch { return {}; } }
export function saveProfile(path: string, p: ModelProfile) {
  const all = loadProfiles(path); all[p.ref] = p; mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 }); return all;
}

/** Setup's tool check, kept where hand_off and the helper choice read it (~/.elakyn/models.json), stamped with the
 *  address it was made against. The model's earned record (wild.ts) is kept. */
export function recordToolCheck(path: string, ref: string, base: string, check: ToolCheck, o: { info?: ModelInfo; local?: boolean; context?: number } = {}): ModelProfile {
  const old = loadProfiles(path)[ref] as (ModelProfile & { record?: unknown }) | undefined;
  const p = { ...profileOf(ref, { ...o, check }), base: normBase(base), ...(old?.record ? { record: old.record } : {}) };
  saveProfile(path, p); return p;
}
const normBase = (b: string) => b.trim().replace(/\/+$/, "").toLowerCase();
/** A saved profile as it holds now, at this address. A check made against another address (the model or the base URL
 *  changed since), or one with no address on it, no longer counts: its tool verdict goes back to unknown (and a context
 *  measured on that other server is dropped), so a stale pass can't qualify a model. A fail with no address stays. */
export function currentProfile(p: ModelProfile | undefined, base: string): ModelProfile | undefined {
  if (!p) return undefined;
  if (p.base !== undefined && normBase(p.base) === normBase(base)) return p;
  const { toolMs: _t, checked: _c, base: _b, ...rest } = p;
  // no address: an older profile (or one wild.ts made from a guess); its context came from the catalog, so it stays
  if (p.base === undefined) return p.tools !== "real" ? p : { ...rest, tools: "unknown" };
  return { ...rest, tools: "unknown", context: undefined }; // measured on another server: nothing it measured holds here
}
/** Every saved profile, each as it holds at the address it routes to now. */
export function currentProfiles(path: string, baseOf: (ref: string) => string): ModelProfile[] {
  return Object.values(loadProfiles(path)).flatMap(p => { let b: string; try { b = baseOf(p.ref); } catch { return []; } const c = currentProfile(p, b); return c ? [c] : []; });
}

/** Kin's own model as a profile: what setup saved for it, if it still holds at the address it routes to now, else a
 *  fresh guess from its name (tools unknown). */
export function ownProfile(path: string, ref: string, baseOf: (ref: string) => string): ModelProfile {
  let b: string | undefined; try { b = baseOf(ref); } catch {}
  return (b !== undefined ? currentProfile(loadProfiles(path)[ref], b) : undefined) ?? profileOf(ref, { local: /^(ollama|lmstudio|llamacpp)\//.test(ref) });
}

/** After a helper's job: the files it said it changed that hold stand-in text instead of the real thing. */
export function suspectFiles(paths: string[], read: (p: string) => string | undefined): string[] {
  return paths.filter(p => { const t = read(p); return t !== undefined && looksPlaceholder(t); });
}

/** The brief Kin hands a helper: the job, her coaching for its model's size, and (for small models) the real text of
 *  the files the job names, so the model copies instead of inventing. */
export function helperBrief(tier: Tier, files: Record<string, string> = {}): string {
  const quoted = tier === "small" ? Object.entries(files).map(([p, t]) => `Here is ${p} exactly, between the lines:\n---\n${t.slice(0, 4000)}\n---`) : [];
  return [coaching(tier), ...quoted].join("\n\n");
}
