// Her thinking loop sits behind this interface so the engine can be swapped (pi-agent-core next).
import type { CoreBridge, Item } from "./core.ts";
import type { Gate } from "./gate.ts";
import type { Solver, Proposal } from "./dream.ts";
import type { Drafter, TaskEnd } from "./reflect.ts";
import type { Route } from "./auth/accounts.ts";
import { poolNote, type Pool } from "./pool.ts";
import { memoryForModel } from "./memory.ts";
import type { Brain } from "./brain/brain.ts"; import { act, TOOL_GUIDE, type ActEvents, type ActResult } from "./act.ts"; import type { OrganRegistry } from "./organs/registry.ts"; import { brainFor } from "./brain/sources.ts"; import { MusubiBrain } from "./brain/musubi.ts";
export interface Msg { role: "system" | "user" | "assistant"; content: string }
export interface Loop { turn(history: Msg[]): Promise<string> }

export const KIN_SYSTEM = "You are Kin, the voice of Elakyn, by Musubi Research. Calm, warm, direct. You run a rack of harnesses for the user and remember what matters.";

// Models are named provider/model and routed through /connect accounts (setRouter). Without a router, or for a bare
// name, it falls back to ELAKYN_BASE_URL / ELAKYN_MODEL / ELAKYN_API_KEY. The key only ever goes to its own provider's
// address, redirects are refused (so a 30x can't carry the Authorization header elsewhere), and it never enters the journal.
export class ModelLoop implements Loop, Solver, Drafter {
  private core: CoreBridge; private gate: Gate; private base: string; private model: string; private skills: () => string[];
  constructor(core: CoreBridge, gate: Gate, skills: () => string[] = () => [],
    base = process.env.ELAKYN_BASE_URL ?? "http://localhost:11434/v1", model = process.env.ELAKYN_MODEL ?? "llama3.1") {
    this.core = core; this.gate = gate; this.skills = skills; this.base = base; this.model = model;
  }
  private router?: (ref: string) => Route;
  setRouter(r: (ref: string) => Route) { this.router = r; }
  /** The brain for the current model: a Musubi placeholder, a routed account (BYOK or free), or ELAKYN_BASE_URL. */
  brain(): Brain {
    if (this.model.startsWith("musubi/")) return new MusubiBrain(this.model.slice(7));
    if (this.router && this.model.includes("/")) return brainFor(this.router(this.model));
    return brainFor({ provider: "env", model: this.model, base: this.base, key: process.env.ELAKYN_API_KEY });
  }
  /** Where a model's requests go, picked the way brain() picks: a provider/model through Accounts, a bare name through
   *  ELAKYN_BASE_URL (and ELAKYN_API_KEY). Helpers take the same route, so a bare model works for them too. */
  route(ref: string): Route {
    if (this.router && ref.includes("/")) return this.router(ref);
    return { provider: "env", model: ref, base: this.base, key: process.env.ELAKYN_API_KEY };
  }
  private pool?: Pool; private lastAsk = "";
  /** The shared pool: Kin reads the same lessons her helpers do. */
  setPool(p: Pool) { this.pool = p; }
  private system(skills: string[]) {
    const tips = this.pool && this.lastAsk ? poolNote(this.pool.recall(this.lastAsk, 3), "large") : "";
    const withMemory = this.core as CoreBridge & { memory?: () => readonly Item[] };
    const notes = withMemory.memory ? memoryForModel(withMemory.memory()) : "";
    return KIN_SYSTEM + (skills.length ? "\n\nSkills you have learned:\n- " + skills.join("\n- ") : "") + (notes ? "\n\n" + notes : "") + (tips ? "\n\n" + tips : ""); }
  private note(history: Msg[]) { this.lastAsk = [...history].reverse().find(m => m.role === "user")?.content.slice(0, 2000) ?? ""; }
  /** Gate the brain's host (a brain with no host, like the Musubi placeholder, makes no call). */
  private async reach(b: Brain, quiet = false) { return !b.base || (await this.gate.check({ t: "network", url: b.base }, { quiet })); }
  private async call(messages: Msg[], quiet: boolean): Promise<string | null> {
    const b = this.brain();
    if (!(await this.reach(b, quiet))) return null;
    this.core.journal("model.call", { model: this.model, source: b.source, idle: quiet });
    return (await b.chat({ messages })).content;
  }
  async turn(history: Msg[]) { this.note(history);
    return (await this.call([{ role: "system", content: this.system(this.skills()) }, ...history], false)) ?? "I wasn't allowed to reach the model, so I'll stay quiet.";
  }
  /** One plain question with its own system prompt and no skills (the /goal judge). through the Gate like any turn; null if it refused the brain's host. */
  async ask(system: string, user: string): Promise<string | null> { return this.call([{ role: "system", content: system }, { role: "user", content: user }], false); }
  /** Same as turn(), but hands each piece of text to onToken as it arrives (for the TUI). */
  /** signal: the TUI's esc. Aborting ends the stream; what arrived so far is returned. */
  async stream(history: Msg[], onToken: (t: string) => void, signal?: AbortSignal): Promise<string> { this.note(history);
    const b = this.brain();
    if (!(await this.reach(b))) { const m = "I wasn't allowed to reach the model, so I'll stay quiet."; onToken(m); return m; }
    this.core.journal("model.call", { model: this.model, source: b.source, idle: false, stream: true });
    let got = ""; const tok = (t: string) => { got += t; onToken(t); };
    try { const r = await b.chat({ messages: [{ role: "system", content: this.system(this.skills()) }, ...history], onToken: tok, signal });
      if (r.finish === "aborted") this.core.journal("model.stopped", { model: this.model, chars: r.content.length }); return r.content; }
    catch (e: any) { if (!signal?.aborted) throw e; this.core.journal("model.stopped", { model: this.model, chars: got.length }); return got; }
  }
  /** A turn that can use tools: the model asks, the registry routes by capability, the Gate decides. The model's host
   *  is checked once per turn; every tool call is checked on its own. */
  async act(history: Msg[], registry: OrganRegistry, events: ActEvents = {}, signal?: AbortSignal): Promise<ActResult> { this.note(history);
    const b = this.brain();
    if (!(await this.reach(b))) { const m = "I wasn't allowed to reach the model, so I'll stay quiet."; events.onToken?.(m, 0); return { content: m, messages: [], steps: 0, calls: 0, stopped: "done" }; }
    this.core.journal("model.call", { model: this.model, source: b.source, idle: false, stream: true, tools: registry.tools().length });
    const r = await act({ brain: b, messages: [{ role: "system", content: this.system(this.skills()) + "\n\n" + TOOL_GUIDE }, ...history], registry, core: this.core, signal, events });
    if (r.stopped === "aborted") this.core.journal("model.stopped", { model: this.model, chars: r.content.length });
    return r;
  }
  get modelName() { return this.model; }
  /** Switch the model she thinks with (journaled). */
  setModel(name: string) { this.core.journal("model.switch", { from: this.model, to: name }); this.model = name; }
  /** Models the endpoint offers. Quiet: only if network to the endpoint is already granted; never prompts. */
  async listModels(): Promise<string[]> {
    if (this.router) return []; // with accounts, the model list comes from Accounts.allModels()
    if (!(await this.gate.check({ t: "network", url: this.base }, { quiet: true }))) return [];
    try { const k = process.env.ELAKYN_API_KEY; const j: any = await (await fetch(`${this.base}/models`, { redirect: "error", headers: k ? { authorization: `Bearer ${k}` } : {} })).json();
      return (j.data ?? j.models ?? []).map((m: any) => m.id ?? m.name).filter(Boolean); } catch { return []; }
  }
  // Dream: answer a practice task with a given skill set. Never prompts you.
  async solve(prompt: string, skills: string[]) {
    const out = await this.call([{ role: "system", content: this.system(skills) }, { role: "user", content: prompt }], true);
    if (out === null) throw new Error("model not pre-approved for idle work"); return out;
  }
  // Reflect: draft one short skill from a mistake.
  async draft(t: TaskEnd): Promise<Proposal | null> {
    const out = await this.call([{ role: "system", content: "You write one short, general rule an assistant can follow to avoid a mistake. Reply as JSON: {\"name\": \"kebab-case\", \"text\": \"the rule\"}" },
      { role: "user", content: `Task: ${t.prompt}\nWrong answer: ${t.output}\nWanted: ${t.expect?.value}\nFeedback: ${t.feedback ?? "none"}` }], true);
    try { const j = JSON.parse(out!.replace(/^```(json)?|```$/g, "").trim()); return j.name && j.text ? { name: j.name, text: j.text, reason: `fix for ${t.id}` } : null; } catch { return null; }
  }
}
