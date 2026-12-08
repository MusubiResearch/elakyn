// The Shuttle: Kin running several helpers at once without them tripping over each other or over you.
// Ideas taken from Orca (stablyai/orca, MIT): a separate workspace per task, the same job tried on several agents with
// the winner kept, one coordinator splitting the work, and the changes reviewed as one diff. Written fresh for Elakyn;
// no Orca code is used. What differs on purpose: Orca runs agents with their permission checks switched off and gives
// each a git worktree. Kin keeps her Gate on, and she never runs git in your repo, so each helper gets a private
// scratch copy under ~/.elakyn and nothing touches your project until you approve the diff.
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import type { CoreBridge } from "./core.ts";
import type { Gate } from "./gate.ts";
import { route, sizeJob, type Assignment, type ModelProfile } from "./route.ts";

/** Never copied into a scratch, never compared, never written back: VCS, dependencies, build output, secrets. */
export const SKIP = new Set([".git", ".hg", ".svn", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", "target", ".elakyn", ".DS_Store"]);
const SECRET = /^(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*|credentials(\.json)?)$/i;
const skip = (name: string) => SKIP.has(name) || SECRET.test(name);
const MAX_FILE = 2_000_000;

// ---- 1. a private copy per helper ----
export function makeScratch(project: string, root: string, id: string): string {
  const dir = join(root, `${id.replace(/[^\w.-]/g, "_")}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  cpSync(project, dir, { recursive: true, dereference: false, filter: src => src === project || !skip(src.split(sep).at(-1)!) });
  return dir;
}
export function dropScratch(dir: string, root: string) { if (dir.startsWith(root + sep)) rmSync(dir, { recursive: true, force: true }); }

function walk(base: string, dir = base, out = new Map<string, string>()): Map<string, string> {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) { if (skip(n)) continue; const p = join(dir, n), st = lstatSync(p);
    if (st.isSymbolicLink()) continue; // a helper can't smuggle a link out of its copy
    if (st.isDirectory()) walk(base, p, out); else if (st.isFile() && st.size <= MAX_FILE) out.set(relative(base, p).split(sep).join("/"), readFileSync(p, "utf8")); }
  return out;
}

// ---- 2. one diff to review ----
export interface Change { path: string; kind: "added" | "changed" | "deleted"; before?: string; after?: string; diff: string; added: number; removed: number }

/** Line diff (longest common subsequence), as a short unified-style text. Big files fall back to a summary. */
export function lineDiff(a: string, b: string, path = "file"): { text: string; added: number; removed: number } {
  const lines = (t: string) => { if (!t) return []; const l = t.split("\n"); if (l.at(-1) === "") l.pop(); return l; };
  const A = lines(a), B = lines(b);
  if (A.length * B.length > 4_000_000) return { text: `--- ${path}\n+++ ${path}\n(large file: ${A.length} → ${B.length} lines)`, added: B.length, removed: A.length };
  const n = A.length, m = B.length, L: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: string[] = [`--- ${path}`, `+++ ${path}`]; let i = 0, j = 0, added = 0, removed = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { i++; j++; continue; }
    if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { out.push(`+${B[j++]}`); added++; } else { out.push(`-${A[i++]}`); removed++; }
  }
  return { text: out.join("\n"), added, removed };
}

export function diffTrees(project: string, scratch: string): Change[] {
  const a = walk(project), b = walk(scratch), out: Change[] = [];
  for (const [p, after] of b) { const before = a.get(p); if (before === after) continue; const d = lineDiff(before ?? "", after, p);
    out.push({ path: p, kind: before === undefined ? "added" : "changed", before, after, diff: d.text, added: d.added, removed: d.removed }); }
  for (const [p, before] of a) if (!b.has(p)) { const d = lineDiff(before, "", p); out.push({ path: p, kind: "deleted", before, diff: d.text, added: 0, removed: d.removed }); }
  return out.sort((x, y) => x.path.localeCompare(y.path));
}
export function summarize(changes: Change[]): string {
  if (!changes.length) return "No changes.";
  return changes.map(c => `${c.kind} ${c.path} (+${c.added} -${c.removed})`).join("\n");
}

/** Bring a reviewed diff into your project. Each file still goes through the Gate; a file you changed meanwhile is skipped. */
export async function applyChanges(project: string, changes: Change[], gate: Gate, core: CoreBridge): Promise<{ applied: string[]; skipped: { path: string; why: string }[] }> {
  const applied: string[] = [], skipped: { path: string; why: string }[] = [];
  for (const c of changes) {
    const dest = join(project, c.path);
    if (relative(project, dest).startsWith("..")) { skipped.push({ path: c.path, why: "outside the project" }); continue; }
    const now = existsSync(dest) ? readFileSync(dest, "utf8") : undefined;
    if (now !== c.before) { skipped.push({ path: c.path, why: "you changed it while the helper worked" }); continue; }
    if (!(await gate.check({ t: "write", path: dest }))) { skipped.push({ path: c.path, why: "the Gate said no" }); continue; }
    if (c.kind === "deleted") unlinkSync(dest); else { mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, c.after!); }
    applied.push(c.path);
  }
  core.journal("shuttle.apply", { applied, skipped });
  return { applied, skipped };
}

// ---- 3. keep the winner ----
export type Worker = (scratch: string, a: Assignment, signal?: AbortSignal) => Promise<{ output: string }>;
export interface Attempt { a: Assignment; scratch: string; output: string; changes: Change[]; passed?: boolean; check?: string; error?: string }

/** Run the finish-line check (your test command) inside a scratch. The command is asked at the Gate first. */
export async function runCheck(cmd: string, scratch: string, gate: Gate, timeoutMs = 300_000): Promise<{ passed: boolean; out: string }> {
  if (!(await gate.check({ t: "exec", cmd: `${cmd}  (in a helper's scratch copy)` }))) return { passed: false, out: "the Gate said no" };
  const r = spawnSync(cmd, { cwd: scratch, shell: true, encoding: "utf8", timeout: timeoutMs, maxBuffer: 4_000_000 });
  return { passed: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-2000) };
}

/** The same job on several helpers or models at once; the one that passes the check with the smallest diff wins. */
export async function bestOf(o: { project: string; root: string; job: string; tries: Assignment[]; work: Worker; check?: string; gate: Gate; core: CoreBridge; signal?: AbortSignal }): Promise<{ winner?: Attempt; attempts: Attempt[] }> {
  const attempts = await Promise.all(o.tries.map(async a => {
    const scratch = makeScratch(o.project, o.root, `${a.helper}-${a.model}`);
    try { const r = await o.work(scratch, { ...a, job: o.job }, o.signal); return { a, scratch, output: r.output, changes: diffTrees(o.project, scratch) } as Attempt; }
    catch (e: any) { return { a, scratch, output: "", changes: [], error: String(e?.message ?? e).slice(0, 300) } as Attempt; }
  }));
  for (const t of attempts) if (!t.error && t.changes.length) {
    if (o.check) { const r = await runCheck(o.check, t.scratch, o.gate); t.passed = r.passed; t.check = r.out; } else t.passed = true;
  }
  const size = (t: Attempt) => t.changes.reduce((s, c) => s + c.added + c.removed, 0);
  const winner = attempts.filter(t => t.passed).sort((x, y) => size(x) - size(y))[0];
  o.core.journal("shuttle.best-of", { job: o.job.slice(0, 200), check: o.check, tries: attempts.map(t => ({ helper: t.a.helper, model: t.a.model, passed: !!t.passed, error: t.error, files: t.changes.length })),
    winner: winner ? { helper: winner.a.helper, model: winner.a.model } : null });
  return { winner, attempts };
}

/** Which model has won most often (from the journal's best-of entries): what step 5 learns from. */
export function winRate(entries: { kind: string; body: any }[]): Record<string, { tries: number; wins: number }> {
  const out: Record<string, { tries: number; wins: number }> = {};
  for (const e of entries) if (e.kind === "shuttle.best-of") for (const t of e.body.tries ?? []) {
    const k = t.model; out[k] ??= { tries: 0, wins: 0 }; out[k].tries++; if (e.body.winner?.model === k) out[k].wins++; }
  return out;
}

// ---- 4. Kin as coordinator ----
export interface Plan { parts: Assignment[]; conflicts: string[] }
/** Files more than one part changed. Those stay out of the project until the overlap is sorted out. */
export function heldBack(groups: { path: string }[][]): string[] {
  const n = new Map<string, number>();
  for (const g of groups) for (const c of g) n.set(c.path, (n.get(c.path) ?? 0) + 1);
  return [...n].filter(([, k]) => k > 1).map(([p]) => p).sort();
}

/** What the chat loop does with one ask. A goal's own next step stays with Kin. A short line stays with her too.
 *  A long job, or one with separate parts, goes through the Shuttle when a helper can carry it. */
export function chatRoutes(text: string, own: ModelProfile, models: ModelProfile[], have: { hermes?: boolean; opencode?: boolean } = {}): { go: boolean; plan: Assignment[] } {
  const plan = route(text, own, models, have);
  if (text.startsWith("[Goal,")) return { go: false, plan };
  const sized = sizeJob(text);
  return { go: plan.some(a => a.helper !== "kin") && (sized.long || sized.parts.length > 1), plan };
}

/** Kin splits a job into its parts, routes each, runs them at once in separate copies, and finds where two touched one file. */
export async function coordinate(o: { project: string; root: string; job: string; own: ModelProfile; models: ModelProfile[]; have: { hermes?: boolean; opencode?: boolean }; work: Worker; signal?: AbortSignal; core: CoreBridge }): Promise<{ plan: Plan; attempts: Attempt[]; changes: Change[] }> {
  const parts = route(o.job, o.own, o.models, o.have);
  const attempts = await Promise.all(parts.map(async a => {
    const scratch = makeScratch(o.project, o.root, `${a.helper}-part`);
    try { const r = await o.work(scratch, a, o.signal); return { a, scratch, output: r.output, changes: diffTrees(o.project, scratch) } as Attempt; }
    catch (e: any) { return { a, scratch, output: "", changes: [], error: String(e?.message ?? e).slice(0, 300) } as Attempt; }
  }));
  const conflicts = heldBack(attempts.map(t => t.changes));
  const changes = attempts.flatMap(t => t.changes.filter(c => !conflicts.includes(c.path)));
  o.core.journal("shuttle.coordinate", { job: o.job.slice(0, 200), parts: parts.map(p => ({ helper: p.helper, model: p.model, job: p.job.slice(0, 120) })), conflicts, files: changes.length });
  return { plan: { parts, conflicts }, attempts, changes };
}
export { sizeJob };
