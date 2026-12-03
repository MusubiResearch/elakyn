// Her thinking loop sits behind this interface so the engine can be swapped (pi-agent-core next).
import type { CoreBridge } from "./core.ts";
import type { Gate } from "./gate.ts";
import type { Solver, Proposal } from "./dream.ts";
import type { Drafter, TaskEnd } from "./reflect.ts";
import type { Route } from "./auth/accounts.ts";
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
  private target(): { base: string; model: string; key?: string } {
    if (this.router && this.model.includes("/")) { const r = this.router(this.model); return { base: r.base, model: r.model, key: r.key }; }
    return { base: this.base, model: this.model, key: process.env.ELAKYN_API_KEY };
  }
  private headers(key?: string): Record<string, string> { return key ? { "content-type": "application/json", authorization: `Bearer ${key}` } : { "content-type": "application/json" }; }
  private system(skills: string[]) { return KIN_SYSTEM + (skills.length ? "\n\nSkills you have learned:\n- " + skills.join("\n- ") : ""); }
  private async call(messages: Msg[], quiet: boolean): Promise<string | null> {
    const t = this.target();
    if (!(await this.gate.check({ t: "network", url: t.base }, { quiet }))) return null;
    this.core.journal("model.call", { model: this.model, idle: quiet });
    const r = await fetch(`${t.base}/chat/completions`, { method: "POST", redirect: "error", headers: this.headers(t.key),
      body: JSON.stringify({ model: t.model, messages }) });
    if (!r.ok) throw new Error(`model answered ${r.status}`);
    const j: any = await r.json(); return j.choices?.[0]?.message?.content ?? "";
  }
  async turn(history: Msg[]) {
    return (await this.call([{ role: "system", content: this.system(this.skills()) }, ...history], false)) ?? "I wasn't allowed to reach the model, so I'll stay quiet.";
  }
  /** Same as turn(), but hands each piece of text to onToken as it arrives (for the TUI). */
  /** signal: the TUI's esc. Aborting ends the stream; what arrived so far is returned. */
  async stream(history: Msg[], onToken: (t: string) => void, signal?: AbortSignal): Promise<string> {
    const t = this.target();
    if (!(await this.gate.check({ t: "network", url: t.base }))) { const m = "I wasn't allowed to reach the model, so I'll stay quiet."; onToken(m); return m; }
    this.core.journal("model.call", { model: this.model, idle: false, stream: true });
    const r = await fetch(`${t.base}/chat/completions`, { method: "POST", redirect: "error", headers: this.headers(t.key),
      body: JSON.stringify({ model: t.model, stream: true, messages: [{ role: "system", content: this.system(this.skills()) }, ...history] }), signal });
    if (!r.ok || !r.body) throw new Error(`model answered ${r.status}`);
    let out = "", buf = ""; const dec = new TextDecoder();
    try { for await (const chunk of r.body as any) {
      buf += dec.decode(chunk, { stream: true }); const lines = buf.split("\n"); buf = lines.pop()!;
      for (const l of lines) { const d = l.replace(/^data: ?/, "").trim(); if (!d || d === "[DONE]") continue;
        try { const t = JSON.parse(d).choices?.[0]?.delta?.content; if (t) { out += t; onToken(t); } } catch {} }
    } } catch (e: any) { if (!signal?.aborted) throw e; this.core.journal("model.stopped", { model: this.model, chars: out.length }); }
    return out;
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
