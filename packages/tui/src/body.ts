// Kin's body in the terminal app: the organs she can use, and a turn that uses them. The user talks only to Kin. There
// is no per-organ command: the model asks for a tool by name, the registry routes it by capability (edit and search go
// to the Hermes organ for now), and the one Gate asks on the approval card like everything else.
import { relative } from "node:path";
import { OrganRegistry, HermesOrgan, findHermesPython, webFromHome, plainWhy, abilities, loadWebChoice, webKeyId, builtOn, abilitySkills, stepVia, type AbilityRow, type CoreBridge, type Gate, type ModelLoop, type Msg, type CallResult, type Keyring, type SandboxMode } from "../../kin/src/index.ts";
import type { App, AbilityDot } from "./app.ts";

/** The Gate's folder-trust card: what it shows and why, in Kin's words, from the fence as it stands. */
export function trustQuestion(dir: string, why: string, mode: SandboxMode, backend: "bwrap" | "seatbelt" | "none", home = process.env.HOME): { what: string; why: string; mark: string } {
  const fenced = mode === "off" || backend === "none" ? "unfenced: only my Gate stands between them and your files" : `fenced (${backend === "bwrap" ? "bubblewrap" : "Seatbelt"}, ${mode} sandbox)`;
  return { mark: "▸ ", what: `trust ${home && dir.startsWith(home + "/") ? "~" + dir.slice(home.length) : dir}`,
    why: `${why === "changed since trusted" ? "Files here that make tools run code on their own changed since you trusted this folder. " : ""}Trust this folder? My tools can ${mode === "read-only" ? "read" : "read and write"} here, ${fenced}. Allow once is for this launch, Always remembers it, Deny keeps chat working with no tools.` };
}

/** One short line for a tool row: what she is doing, in plain words, and on what. Never which organ does it: that is
 *  the row's provenance, shown only when the row is expanded (stepVia, read from the call's journal entry). */
export function toolLabel(name: string, args: Record<string, unknown>, cwd = process.cwd()): { label: string; detail: string } {
  const p = (v: unknown) => { const s = String(v ?? ""); const r = s.startsWith("/") ? relative(cwd, s) : s; return r && !r.startsWith("..") ? r : s; };
  switch (name) {
    case "read_file": return { label: "read", detail: p(args.path) };
    case "write_file": return { label: "write", detail: p(args.path) };
    case "patch": return { label: "edit", detail: p(args.path) };
    case "search_files": return { label: "search", detail: String(args.pattern ?? args.query ?? "") };
    case "terminal": return { label: "run", detail: String(args.command ?? "").slice(0, 120) };
    case "web_search": return { label: "web", detail: String(args.query ?? "") };
    case "web_extract": return { label: "page", detail: Array.isArray(args.urls) ? args.urls.join(" ") : "" };
    default: return { label: name.replace(/_/g, " "), detail: "" };
  }
}
/** What a finished call says on its row: the useful line, not raw JSON. */
export function toolSummary(name: string, r: CallResult): { ok: boolean; summary: string; output: string } {
  if (r.denied) return { ok: false, summary: "not allowed", output: "" };
  if (r.unavailable) return { ok: false, summary: "unavailable", output: r.text };
  let j: any; try { j = JSON.parse(r.text); } catch {}
  if (name === "terminal" && j) return { ok: r.ok && (j.exit_code ?? 0) === 0, summary: `exit ${j.exit_code ?? "?"}`, output: String(j.output ?? j.error ?? "") };
  if (name === "write_file" && j?.bytes_written !== undefined) return { ok: r.ok, summary: `${j.bytes_written} bytes`, output: "" };
  if (name === "search_files" && j?.total_count !== undefined) return { ok: r.ok, summary: `${j.total_count} match${j.total_count === 1 ? "" : "es"}`, output: (j.matches ?? []).map((m: any) => `${m.path}:${m.line}: ${m.content}`).join("\n") };
  if (name === "patch" && j?.diff) return { ok: r.ok, summary: "edited", output: String(j.diff) };
  if (j?.error) return { ok: false, summary: "failed", output: String(j.error) };
  return { ok: r.ok, summary: "", output: r.text.slice(0, 4000) };
}

/** The organs, started on first use. Missing Hermes, or no fence, means Kin answers without tools and says why once.
 *  why is the raw reason (it may name an organ, so it is for the journal and the details view); plain is what the user
 *  hears in chat, with no organ named. */
export class Body {
  registry?: OrganRegistry; why?: string;
  get plain(): string { const p = plainWhy(this.why); return `${p.line}. ${p.fix}`; }
  /** The sidebar's summary: one dot per ability, from the registry as it stands (empty until the organs have started). */
  summary(): AbilityDot[] {
    const caps: [string, "edit" | "search" | "shell" | "web"][] = [["edit files", "edit"], ["search", "search"], ["run commands", "shell"], ["web search", "web"]];
    if (!this.registry && !this.why) return [];
    const off = !this.registry && plainWhy(this.why).status === "warn"; // off for this launch, not broken
    return caps.map(([name, c]) => ({ name, state: this.registry?.tools(c).length ? "ok" : off || (c === "web" && this.registry && !this.webOn) ? "idle" : "down" }));
  }
  /** Web search was chosen for this start (its row is idle, not down, when it simply isn't turned on). */
  webOn = false; private starting?: Promise<void>;
  /** quietTrust: check folder trust without asking (doctor); the app asks, through the Gate, before her tools start. */
  private o: { core: CoreBridge; gate: Gate; cwd: string; home: string; keyring?: Keyring; sandbox: () => SandboxMode; unsafe: boolean; env?: NodeJS.ProcessEnv; quietTrust?: boolean };
  get cwd() { return this.o.cwd; }
  constructor(o: Body["o"]) { this.o = o; }
  get ready() { return !!this.registry?.tools().length; }
  async start(): Promise<void> {
    if (this.registry || this.starting) return this.starting;
    return (this.starting = (async () => {
      const { core, gate, cwd } = this.o; let python: string;
      const env = this.o.env ?? process.env; try { python = findHermesPython(cwd, env); } catch (e: any) { this.why = String(e?.message ?? e); return; }
      const reg = new OrganRegistry({ core, gate, cwd });
      const web = webFromHome(this.o.home, this.o.keyring, core, env); this.webOn = !!web;
      reg.add(new HermesOrgan({ cwd, core, python, sandbox: { mode: this.o.sandbox(), unsafe: this.o.unsafe }, web, hermesSrc: env.ELAKYN_HERMES_SRC }),
        { edit: 10, search: 10, shell: 10, web: 10 });
      await reg.start({ quiet: this.o.quietTrust }); // the Gate's folder-trust question comes first; a no starts nothing
      if (reg.tools().length) this.registry = reg; else { this.why = reg.weaker()[0]?.why ?? "my tools didn't start"; await reg.stop(); }
    })().finally(() => { this.starting = undefined; }));
  }
  /** Drop the organs (a sandbox or web change); they start again on next use. */
  async reset() { const r = this.registry; this.registry = undefined; this.why = undefined; this.webOn = false; await r?.stop(); }
}

/** One turn with tools: a bubble per step of text, a row per tool call, Gate questions as approval cards. */
export async function kinTurn(o: { app: App; thread: string; loop: ModelLoop; registry: OrganRegistry; history: Msg[]; signal?: AbortSignal; cwd?: string }): Promise<string> {
  const { app, thread } = o; let bubble: ReturnType<App["say"]> | undefined, step = -1, all = "";
  const close = () => { bubble?.done(); bubble = undefined; };
  try {
    const r = await o.loop.act(o.history, o.registry, {
      onToken: (t, s) => { if (s !== step || !bubble) { close(); step = s; bubble = app.say("kin", "", thread); } app.busy("writing", thread); bubble!.append(t); all += t; },
      onTool: s => { close(); const { label, detail } = toolLabel(s.name, s.args, o.cwd); const row = app.tool(label, detail, thread); app.busy(`${label} ${detail}`.trim().slice(0, 40), thread);
        return res => { const v = toolSummary(s.name, res); row.via(stepVia(res.entry)); if (v.output) row.output(v.output); row.done(v.ok, v.summary); app.busy("thinking", thread); }; },
    }, o.signal);
    if (!bubble && !r.content && r.stopped !== "aborted") { bubble = app.say("kin", "", thread); bubble.set(r.stopped === "limit" ? "I stopped after too many steps. Tell me how to go on." : "Done."); }
    if (r.stopped === "limit" && bubble) bubble.append("\n\nI stopped after too many steps. Tell me how to go on.");
    return r.content || all;
  } finally { close(); }
}

/** /status: start her tools if they haven't started, check every ability live, and show the status card. The ability
 *  rows never name a part. Under them, "Built on" lists each open-source part, read live (licence, version, source,
 *  what it gives her, its state). With details, each row also says what provides it, and each ability lists the
 *  actual tools behind it with the audit's verdict (kept or adapted). */
export async function showStatus(o: { app: App; thread: string; body: Body; loop: ModelLoop; gate: Gate; core: CoreBridge & { count(): number }; home: string; keyring?: Keyring;
  sandbox: SandboxMode; unsafe: boolean; details?: boolean }): Promise<AbilityRow[]> {
  const { app, thread, body } = o;
  app.busy("checking", thread);
  try {
    // /status never asks the trust question itself: in a folder not yet answered it reports that, and starts nothing
    const folder = o.gate.folder(body.cwd);
    if (!body.registry && !body.why && folder.state !== "ask") await body.start();
    const why = body.why ?? (!body.registry && folder.state === "ask" ? "this folder isn't trusted yet" : undefined);
    const choice = loadWebChoice(o.home);
    const rows = await abilities({
      brain: () => o.loop.brain(), allow: url => o.gate.check({ t: "network", url }),
      registry: body.registry, why, sandbox: { mode: o.sandbox, unsafe: o.unsafe },
      web: { choice, keySaved: choice?.provider === "tavily" && !!o.keyring?.get(webKeyId("tavily")) },
      memory: o.core, trust: o.gate.folder(body.cwd), where: "app" });
    const parts = await builtOn({ cwd: body.cwd, registry: body.registry, why, plainWhy: r => plainWhy(r) });
    o.core.journal("status.checked", { rows: rows.map(r => ({ id: r.id, status: r.status })), parts: parts.map(p => ({ id: p.id, state: p.state })) });
    app.statusCard("What I can do", rows, { details: o.details, parts,
      skills: o.details ? abilitySkills(body.registry, why, r => plainWhy(r)) : undefined,
      footer: o.details ? ["I'm one assistant: these open-source parts run as my own tools, through my Gate and inside the fence."] : ["/status details lists the tools behind each ability."] }, thread);
    return rows;
  } finally { app.busy(undefined, thread); app.setAbilities(body.summary()); }
}
