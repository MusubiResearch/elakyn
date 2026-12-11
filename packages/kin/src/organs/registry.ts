// The organ registry: where Kin keeps her organs, finds a tool by capability, and the only door to call_tool.
// The door always runs the Gate first: Kin (not the organ) turns the arguments into effects, the Gate allows or asks
// for each one, and only then does the organ run, inside its fence. Output comes back with terminal escapes and
// secrets removed. A missing or broken organ is reported by health() and its tools drop out; nothing else breaks.
import type { CoreBridge, Entry } from "../core.ts";
import type { Gate } from "../gate.ts";
import { clean, redactSecrets } from "../safety.ts";
import { CAPABILITIES, type Capability, type Organ, type OrganHealth, type OrganTool } from "./organ.ts";

/** What Kin's loop (and the user, through her) sees: tools by name and capability, with no organ named. */
export interface ToolView { name: string; description: string; parameters: Record<string, unknown>; capability: Capability }
/** entry: the journal entry this call left (organ.call when a part ran it; organ.denied or organ.refused otherwise). The
 *  terminal app reads a step's provenance from it, so what the user sees is what the journal recorded. */
export interface CallResult { ok: boolean; text: string; capability?: Capability; denied?: boolean; unavailable?: boolean; entry?: Entry }
/** One tool as it stands, with the part behind it: for the details view only, never for the model. */
export interface ToolDetail { organ: string; name: string; capability: Capability; audit?: "keep" | "adapt"; note?: string }

/** A step as it happens, for the terminal app's agent view: which organ ran which tool, from the moment it starts (after
 *  the Gate said yes) to the moment it ends. tag is whatever the caller passed to call() (act passes its ToolStep), so a
 *  watcher can tell which turn a step belongs to. text is the organ's output, cleaned and with secrets removed, exactly as
 *  call() returns it. Watching is read-only: nothing a watcher does reaches the organ or the Gate. */
export type OrganStep =
  | { kind: "start"; id: number; organ: string; tool: string; capability: Capability; args: Record<string, unknown>; tag?: unknown; at: number }
  | { kind: "end"; id: number; organ: string; tool: string; capability: Capability; ok: boolean; ms: number; text: string; entry?: Entry; tag?: unknown; broke?: boolean };
/** One organ as the agent list shows it: up (its tools are live) or down, why, and its fence. */
export interface OrganPart { id: string; up: boolean; why: string; fenced: boolean; fence?: { backend: string; mode: string }; tools: string[] }

interface Slot { organ: Organ; rank: Partial<Record<Capability, number>>; order: number; up: boolean; health: OrganHealth; tools: OrganTool[];
  /** it came up once this launch (so the folder was trusted and its fence held): only such an organ is restarted */ wasUp: boolean; restarts: number }
const down = (why: string): OrganHealth => ({ ok: false, fenced: false, why, tools: [] });
const MAX_OUT = 100_000;
/** How many times one organ is restarted in a launch after it stops. After that it stays down until /status or a relaunch. */
export const MAX_RESTARTS = 3;

export class OrganRegistry {
  private slots: Slot[] = []; private watchers = new Set<(e: OrganStep) => void>(); private stepSeq = 0; private core: CoreBridge; private gate: Gate; private cwd: string; private askTrust: boolean;
  /** askTrust (default true): the Gate's folder-trust question comes before any organ starts. Only unit tests of other
   *  behaviour turn it off. */
  constructor(o: { core: CoreBridge; gate: Gate; cwd: string; askTrust?: boolean }) { this.core = o.core; this.gate = o.gate; this.cwd = o.cwd; this.askTrust = o.askTrust ?? true; }

  /** rank: how much to prefer this organ for a capability (higher first; ties keep the order added). */
  add(organ: Organ, rank: Partial<Record<Capability, number>> = {}) {
    if (this.slots.some(s => s.organ.id === organ.id)) throw new Error(`an organ called ${organ.id} is already here`);
    this.slots.push({ organ, rank, order: this.slots.length, up: false, health: down("not started"), tools: [], wasUp: false, restarts: 0 });
  }

  /** Start every organ. One that fails stays down, with the reason in health(); the rest carry on. First, the Gate asks
   *  whether this folder is trusted (once per launch, or never again after "always"). A "no" starts nothing at all: no
   *  organ process, no state folder; every organ stays down with that reason. quiet: don't ask (doctor), just check. */
  async start(o: { quiet?: boolean } = {}) {
    if (this.askTrust && !(await this.gate.check({ t: "trust", dir: this.cwd }, { quiet: o.quiet }))) {
      const why = o.quiet ? "this folder isn't trusted yet" : "folder not trusted: you said no, so my tools didn't start";
      for (const s of this.slots) { s.up = false; s.tools = []; s.health = down(why); }
      this.core.journal("organ.untrusted", { dir: this.cwd, organs: this.slots.map(s => s.organ.id), asked: !o.quiet }); return;
    }
    await Promise.all(this.slots.map(s => this.bring(s)));
  }
  /** Hear every step as it starts and ends (see OrganStep). Returns a function that stops listening. A watcher that
   *  throws is ignored: watching never changes what runs. */
  watch(fn: (e: OrganStep) => void): () => void { this.watchers.add(fn); return () => { this.watchers.delete(fn); }; }
  private emit(e: OrganStep) { for (const w of this.watchers) { try { w(e); } catch {} } }
  /** Every organ here, up or not, in the order added: for the agent list. */
  parts(): OrganPart[] {
    return this.slots.map(s => ({ id: s.organ.id, up: s.up, why: s.health.why, fenced: s.health.fenced, fence: s.organ.fence, tools: s.tools.map(t => t.name) }));
  }
  /** Is an organ with this id here (running or not)? */
  has(id: string) { return this.slots.some(s => s.organ.id === id); }
  /** One organ as it stands now (after health()): up or not, its last health answer, its fence, its version, and the
   *  capabilities it is routed for. For /status's "Built on" only. */
  part(id: string): { up: boolean; health: OrganHealth; fence?: { backend: string; mode: string }; version?: string; caps: Capability[] } | undefined {
    const s = this.slots.find(x => x.organ.id === id); if (!s) return undefined;
    return { up: s.up, health: s.health, fence: s.organ.fence, version: s.organ.version, caps: CAPABILITIES.filter(c => this.route(c).includes(s.organ)) };
  }
  /** Every live tool with the part behind it and its audit verdict. For /status details only; the model never sees it. */
  detail(): ToolDetail[] {
    return this.slots.filter(s => s.up).flatMap(s => s.tools.map(t => ({ organ: s.organ.id, name: t.name, capability: t.capability, audit: t.audit, note: t.note })));
  }
  private async bring(s: Slot) {
    try {
      await s.organ.start(); s.tools = await s.organ.list_tools(); s.health = await s.organ.health();
      s.up = s.health.ok; if (!s.up) s.tools = []; else s.wasUp = true;
    } catch (e: any) { s.up = false; s.tools = []; s.health = down(String(e?.message ?? e).split("\n")[0].slice(0, 300)); }
    this.core.journal(s.up ? "organ.up" : "organ.down", { organ: s.organ.id, tools: s.tools.map(t => t.name), fenced: s.health.fenced, why: s.health.why });
  }
  /** An organ that was up and then stopped (it crashed, or broke mid-call) is started again, at most MAX_RESTARTS times
   *  a launch. Same fence, same tools, no new trust question: the folder was already trusted when it first came up. */
  private async revive(s: Slot): Promise<boolean> {
    if (s.up || !s.wasUp || s.restarts >= MAX_RESTARTS) return s.up;
    s.restarts++; this.core.journal("organ.restart", { organ: s.organ.id, attempt: s.restarts, why: s.health.why });
    try { await s.organ.stop(); } catch {}
    await this.bring(s); return s.up;
  }
  async stop() { await Promise.all(this.slots.map(async s => { try { await s.organ.stop(); } catch {} s.up = false; s.tools = []; s.wasUp = false; })); }

  /** Re-ask every live organ how it is; one that stopped answering goes down and its tools drop out. */
  async health(): Promise<Record<string, OrganHealth>> {
    const out: Record<string, OrganHealth> = {};
    for (const s of this.slots) {
      if (s.up) { try { s.health = await s.organ.health(); } catch (e: any) { s.health = down(String(e?.message ?? e).slice(0, 300)); }
        if (!s.health.ok) { s.up = false; s.tools = []; this.core.journal("organ.down", { organ: s.organ.id, why: s.health.why }); } }
      if (!s.up) await this.revive(s);
      out[s.organ.id] = s.health;
    }
    return out;
  }

  /** Organs that can do this, best first. Kin asks for a capability; which organ answers is this table's business. */
  route(cap: Capability): Organ[] {
    return this.slots.filter(s => s.up && s.tools.some(t => t.capability === cap))
      .sort((a, b) => (b.rank[cap] ?? 0) - (a.rank[cap] ?? 0) || a.order - b.order).map(s => s.organ);
  }

  /** Every tool Kin can use right now (optionally one capability). Same name twice: the better-routed one wins. */
  tools(cap?: Capability): ToolView[] {
    const seen = new Map<string, ToolView>();
    for (const c of cap ? [cap] : CAPABILITIES) for (const o of this.route(c)) for (const t of this.slot(o).tools)
      if (t.capability === c && !seen.has(t.name)) seen.set(t.name, { name: t.name, description: t.description, parameters: t.parameters, capability: t.capability });
    return [...seen.values()];
  }
  /** What Kin can't do right now, by capability, with the reason. Empty when every organ is healthy. */
  weaker(): { organ: string; why: string }[] { return this.slots.filter(s => !s.up).map(s => ({ organ: s.organ.id, why: s.health.why })); }

  /** The only way to run an organ's tool. Gate first, then the organ, inside its fence. */
  async call(name: string, args: Record<string, unknown> = {}, o: { capability?: Capability; signal?: AbortSignal; /** passed back on watch() events */ tag?: unknown } = {}): Promise<CallResult> {
    for (const s of this.slots) if (!s.up && s.wasUp) await this.revive(s); // one that stopped since the last call starts again
    const cands: { slot: Slot; tool: OrganTool }[] = [];
    for (const c of o.capability ? [o.capability] : CAPABILITIES) for (const org of this.route(c)) {
      const s = this.slot(org), t = s.tools.find(x => x.name === name && x.capability === c); if (t) cands.push({ slot: s, tool: t }); }
    if (!cands.length) { const entry = this.core.journal("organ.unavailable", { tool: name, capability: o.capability });
      return { ok: false, unavailable: true, text: `I can't ${name.replace(/_/g, " ")} right now: nothing I have offers it.`, entry }; }
    const { tool } = cands[0];
    // Kin's own plan for this call, never the organ's: refused plans and plans with no effects don't run.
    let plan; try { plan = tool.plan(args ?? {}, this.cwd); } catch (e: any) {
      const entry = this.core.journal("organ.refused", { tool: name, why: String(e?.message ?? e) }); return { ok: false, capability: tool.capability, text: `I won't run that: ${e?.message ?? e}`, entry }; }
    if (!plan.effects.length) { const entry = this.core.journal("organ.refused", { tool: name, why: "no effects to check" }); return { ok: false, capability: tool.capability, text: "I won't run a tool my Gate can't check.", entry }; }
    for (const e of plan.effects) if (!(await this.gate.check(e, plan.preview ? { preview: plan.preview } : {}))) {
      const entry = this.core.journal("organ.denied", { tool: name, effect: e }); return { ok: false, denied: true, capability: tool.capability, text: "Not allowed, so I left it alone.", entry }; }
    for (const { slot } of cands) {
      if (!slot.up) continue;
      const sid = ++this.stepSeq, t0 = performance.now(), organ = slot.organ.id;
      this.emit({ kind: "start", id: sid, organ, tool: name, capability: tool.capability, args: plan.args, tag: o.tag, at: Date.now() });
      try {
        const r = await slot.organ.call_tool(name, plan.args, o.signal);
        const ms = Math.round(performance.now() - t0);
        const text = redactSecrets(clean(r.text)).slice(0, MAX_OUT);
        const f = slot.organ.fence; // which fence it ran in, as the organ was started (bwrap, seatbelt, or none)
        const entry = this.core.journal("organ.call", { organ: slot.organ.id, tool: name, capability: tool.capability, ok: r.ok, chars: text.length, fenced: slot.health.fenced,
          backend: f?.backend ?? (slot.health.fenced ? "unknown" : "none"), mode: f?.mode, ms });
        this.emit({ kind: "end", id: sid, organ, tool: name, capability: tool.capability, ok: r.ok, ms, text, entry, tag: o.tag });
        return { ok: r.ok, text, capability: tool.capability, entry };
      } catch (e: any) { // the organ broke mid-call: it goes down, and the next one that offers this tool gets a turn
        slot.up = false; slot.tools = []; slot.health = down(String(e?.message ?? e).split("\n")[0].slice(0, 300));
        const entry = this.core.journal("organ.down", { organ: slot.organ.id, tool: name, why: slot.health.why });
        this.emit({ kind: "end", id: sid, organ, tool: name, capability: tool.capability, ok: false, ms: Math.round(performance.now() - t0), text: redactSecrets(clean(slot.health.why)), entry, tag: o.tag, broke: true });
      }
    }
    // It starts again on the next call (revive), but this call isn't run again: it may have done part of its work.
    const entry = this.core.journal("organ.unavailable", { tool: name, capability: tool.capability, why: "stopped mid-call" });
    return { ok: false, unavailable: true, capability: tool.capability, entry,
      text: `I couldn't ${name.replace(/_/g, " ")}: the part of me that does it stopped working. I'll restart it on the next step, but this one may be half done, so check before trying it again.` };
  }
  private slot(o: Organ): Slot { return this.slots.find(s => s.organ === o)!; }
}
