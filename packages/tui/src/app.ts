// Kin's terminal face (v0.3). Knows nothing about models or disks: main.ts wires it to the core.
// Design rules: answer first, one thing per message, cards for anything you act on,
// live cards for work you can watch, nothing shouts, nothing blocks you except a real question.
// v0.3 (see 01_research/tui-ux-teardown.md): multiline composer with history, / and @ menus, esc to stop,
// queued messages, folded tool rows, inline diffs, a plan strip, models in the palette, one shared motion clock.
// v0.4: the clean "ink" palette (OpenCode/Grok-style neutrals, madder is the only glow) and micro-animations:
// fade-ins, a breathing gutter while Kin talks, a live caret, ✓ pops, smooth plan bar, sliding toasts, a breathing gate.
// v0.5: a launch screen (the ELAKYN wordmark stitched in by a red thread, then home: tips, recent threads, her brief)
// and Kin's spindle in the sidebar, whose thread turns while she works.
// v0.6: threads run in parallel (each its own queue, stop and status), a dashboard of every thread (ctrl+\\) with peek,
// reply and dispatch (after Grok Build's Agent Dashboard), saved sessions you can resume (ctrl+r), and a compact spindle.
// Agents at a glance: the sidebar lists the coding agents Kin drives (Hermes Agent, OpenCode) with one short line on what
// each is doing now, and a read-only view of one at work (click twice, /agents, /agent <name>). Kin keeps the keys.
// MCP servers aren't agents: /mcp opens a read-only popup of each one, its tools, and the route a call takes.
// Every tween is time-based on the one clock and stops when nothing moves; ELAKYN_MOTION=off makes them instant.
import { BoxRenderable, TextRenderable, ScrollBoxRenderable, InputRenderable, InputRenderableEvents, MarkdownRenderable, SyntaxStyle,
  TextAttributes, StyledText, t, fg, bg, bold, type CliRenderer, type TextChunk } from "@opentui/core";
import { clean } from "../../kin/src/safety.ts"; // nothing a model, tool or spool says can drive the terminal
import { theme, SPIN, md, FRAME_MS, TICK_MS, motion, mix, easeOut, breath, EIGHTHS } from "./theme.ts";
import { Composer, type Slash } from "./composer.ts";
import { wordmark, spindle, emblem, sheen, band, TAGLINE, TIPS } from "./brand.ts";
import { rank, marks } from "./fuzzy.ts";
import { parsePatch, makePatch, stats, type Row } from "./diff.ts";
export type { Slash } from "./composer.ts";
export type Answer = "once" | "always" | "deny";
/** One line of the sidebar's ability summary: what she can do, never which part underneath does it. */
export interface AbilityDot { name: string; state: "ok" | "warn" | "down" | "idle" }
/** A /status row: an ability, its level, one line on why, one on how to fix it, and (details only) what provides it. */
export interface StatusRow { title: string; status: "ok" | "warn" | "down"; line: string; fix?: string; via?: string }
/** One open-source part in /status's "Built on" section: a name and a line or two, each value read live by the caller. */
export interface PartLine { title: string; state: "ok" | "off" | "down"; lines: string[] }
export interface Status { model: string; memory: number; grants: number; idle: string }
export interface Handlers {
  onSubmit(text: string, thread: string, mentions: string[]): void | Promise<void>;
  onInterrupt?(thread: string): void; onThread?(name: string): void; onModel?(name: string): void; onQuit?(): void;
  files?(): string[];
  /** Saved sessions for this workspace (newest first) and what to do when you pick one. */
  sessions?(): SessionRow[]; onResume?(id: string): void;
  /** A thread was pinned or unpinned (main saves pins per folder). */
  onPin?(thread: string, on: boolean): void;
  /** /accounts: switch an agent to an account ("system" for its own login), or add one (the caller asks for the key hidden). */
  onAccountUse?(agent: string, account: string): void; onAccountAdd?(agent: string): void;
}
export interface Command { name: string; hint: string; run(): void | Promise<void> }
export interface Reply { append(t: string): void; set(t: string): void; done(): void; readonly stopped: boolean }
/** via: where the step ran ("via Hermes Agent, fenced (bwrap), 0.6s · journal #42"), shown only when the row is open. */
export interface Tool { output(text: string): void; done(ok?: boolean, summary?: string): void; via(text: string): void }
export interface Work { step(label: string): void; tool(name: string, detail?: string): Tool; finish(summary: string, ok?: boolean): void }
export interface SessionRow { id: string; title: string; age: string; turns: number; thread: string }
export type ThreadState = "needs" | "working" | "done" | "idle";
export interface PlanItem { text: string; state: "pending" | "active" | "done" }
export type DiffInput = string | { before: string; after: string };
/** One coding agent Kin drives (Hermes Agent, OpenCode; never an MCP or language server) as the sidebar lists it. up: its tools
 *  are live; down: it was tried and isn't answering; missing: not installed here; off: turned off for this launch.
 *  Whether it is working right now comes from its steps (agentStep), never from this row. */
export interface AgentRow { id: string; name: string; state: "up" | "down" | "missing" | "off"; why?: string; fence?: string; /** its active account's name, when one is picked (not System default) */ account?: string }
/** What /accounts shows: each agent, its System default and named accounts (masked key, provider, the host it's bound
 *  to), which one is active, and how a key reaches it. Never a key. */
export interface AccountsView { store: string; agents: { id: string; name: string; system: string; route: string; active: string; accounts: { name: string; provider: string; hint: string; host: string }[] }[] }
export type AgentState = "working" | "idle" | "down" | "missing" | "off";
/** A step an agent is running, as the agent view shows it. The output lands when the organ answers (organs reply once). */
export interface AgentStepHandle { output(text: string): void; /** ms: how long the organ took, as the journal recorded it */ done(ok?: boolean, summary?: string, via?: string, ms?: number): void }
/** One MCP server as /mcp shows it. route: how a call to it travels, worded by the caller from the code that runs it
 *  (body.ts mcp()). tools: its own tool names, with the server's one-line description when it gave one. Never env values. */
export interface McpRow { id: string; name: string; state: "up" | "down" | "not started" | "off"; why?: string; fix?: string; route: string; tools: { name: string; about?: string }[]; command?: string }
/** What /mcp shows: the servers, where they come from, one line on what else could bring MCP here, and a config error. */
export interface McpView { rows: McpRow[]; source: string; note?: string; error?: string;
  /** MCP servers an agent has in its own config (names only) that Kin doesn't reach. */ elsewhere?: { agent: string; names: string[] }[] }
interface AgentStep { n: number; label: string; detail: string; tool?: string; thread?: string; start: number; end?: number; ok?: boolean; summary: string; out: string[]; via: string }

const st = (chunks: TextChunk[]) => new StyledText(chunks);
const ANSWERS: { a: Answer; label: string }[] = [{ a: "once", label: "Allow once" }, { a: "always", label: "Always" }, { a: "deny", label: "Deny" }];
const DIFF_FOLD = 12, TOOL_FOLD = 8;
const secs = (ms: number) => ms < 100 ? "" : ms < 1000 ? `${(ms / 1000).toFixed(1)}s` : ms < 60_000 ? `${Math.round(ms / 100) / 10}s` : `${Math.floor(ms / 60_000)}m ${Math.round(ms / 1000) % 60}s`;
export const mentionsIn = (s: string) => [...s.matchAll(/(?:^|\s)@([\w./\-#~]+)/g)].map(m => m[1]);

export class App {
  private r: CliRenderer; private h: Handlers; private style: SyntaxStyle;
  private logo!: TextRenderable; private spindleText!: TextRenderable; private spin = 0; private spinAnim?: () => void;
  private homeBox?: BoxRenderable; private homeStops: (() => void)[] = []; private logoAnim?: () => void; private side: BoxRenderable; private abilityList: TextRenderable; private threadList: TextRenderable; private crumb: TextRenderable; private modelPill: TextRenderable;
  private body: BoxRenderable; private feeds = new Map<string, ScrollBoxRenderable>(); private active = "main"; private unread = new Set<string>();
  private secretP?: { box: BoxRenderable; dots: TextRenderable; buf: string; resolve(v?: string): void };
  private commands: Command[] = []; private slash: Slash[] = []; private models: string[] = [];
  private pick?: { box: BoxRenderable; filter: InputRenderable; list: BoxRenderable; shown: Command[]; at: number; q: string; source: (q: string) => Command[] };
  readonly composer: Composer; private footL: TextRenderable; private footR: TextRenderable; private toastBox: BoxRenderable;
  private planBox: BoxRenderable; private planText: TextRenderable; private planItems: PlanItem[] | null = null; private planOpen = true;
  private queueLine: TextRenderable; private queues = new Map<string, string[]>(); private busyT = new Set<string>(); private labels = new Map<string, string>();
  private lives = new Map<string, Reply & { stop(): void }>(); private lastReply = new Map<string, string>(); private updated = new Map<string, number>(); private titles = new Map<string, string>(); private seen = new Set<string>();
  private pendingThread = ""; private pins = new Set<string>(); private sideW = 22; private dash?: { box: BoxRenderable; list: TextRenderable; peek: TextRenderable; input: InputRenderable; head: TextRenderable; at: number; rows: string[]; q: string };
  private get queue() { let q = this.queues.get(this.active); if (!q) this.queues.set(this.active, q = []); return q; }
  private get inflight() { return this.busyT.has(this.active); }
  private get live() { return this.lives.get(this.active); }
  private anims = new Set<() => void>(); private clock?: ReturnType<typeof setInterval>; private frame = 0;
  private st: Status = { model: "—", memory: 0, grants: 0, idle: "awake" }; private busyLabel = ""; private busyAnim?: () => void;
  private pending?: { resolve(a: Answer): void; card: BoxRenderable; buttons: TextRenderable; pick: number; what: string; breathe(): void };
  private folds = new Set<(open: boolean) => void>(); private expanded = false;
  // agents: the organs Kin drives, their steps this launch (newest last, capped), and the read-only view of one of them
  private agentList!: TextRenderable; private agents: AgentRow[] = []; private agentEmpty = "start on first use"; private agentLog = new Map<string, AgentStep[]>();
  private agentLines: (string | undefined)[] = []; private agentSel?: string; private lastClick = { id: "", at: 0 }; private stepNo = 0;
  private aview?: { id: string; box: BoxRenderable; head: TextRenderable; sub: TextRenderable; feed: ScrollBoxRenderable; rows: Map<AgentStep, TextRenderable>; stop?: () => void };
  // /mcp: the MCP servers Kin knows, read-only
  private mcpData: McpView = { rows: [], source: "" }; private mview?: { box: BoxRenderable; text: TextRenderable; at: number; open: Set<string> };
  private acData: AccountsView = { store: "", agents: [] }; private acview?: { box: BoxRenderable; text: TextRenderable; at: number };

  constructor(r: CliRenderer, h: Handlers) {
    this.r = r; this.h = h; r.setBackgroundColor(theme.bg); this.style = SyntaxStyle.fromStyles(md() as any, (r as any).nativeScene);
    const root = new BoxRenderable(r, { flexDirection: "column", width: "100%", height: "100%", backgroundColor: theme.bg });
    const head = new BoxRenderable(r, { height: 1, flexDirection: "row", paddingLeft: 2, paddingRight: 2, flexShrink: 0 });
    this.logo = new TextRenderable(r, { content: "", flexShrink: 0 }); head.add(this.logo); this.logo.visible = false;
    this.crumb = new TextRenderable(r, { content: "", fg: theme.dim, flexGrow: 1 });
    this.modelPill = new TextRenderable(r, { content: "", fg: theme.dim, flexShrink: 0 });
    head.add(this.crumb); head.add(this.modelPill);

    this.body = new BoxRenderable(r, { flexGrow: 1, flexDirection: "row", marginTop: 1 });
    this.side = new BoxRenderable(r, { width: 22, flexDirection: "column", paddingLeft: 2, paddingRight: 1, gap: 1, backgroundColor: theme.bg, flexShrink: 0, border: ["right"], borderColor: theme.line });
    const label = (s: string) => new TextRenderable(r, { content: s.toLowerCase(), fg: theme.faint });
    this.threadList = new TextRenderable(r, { content: "" }); this.abilityList = new TextRenderable(r, { content: "" }); this.agentList = new TextRenderable(r, { content: "" });
    // a click picks an agent; a second click on it (or a double-click) opens its read-only view
    this.agentList.onMouseDown = (e: any) => { const id = this.agentLines[Math.floor(e.y - this.agentList.y)]; if (!id) return;
      const now = Date.now(), again = this.lastClick.id === id && now - this.lastClick.at < 450; this.lastClick = { id, at: now };
      this.agentSel = id; this.paintAgents(); if (again) this.openAgent(id); };
    this.spindleText = new TextRenderable(r, { content: "" }); this.side.add(this.spindleText);
    this.side.add(label("THREADS")); this.side.add(this.threadList); this.side.add(label("AGENTS")); this.side.add(this.agentList); this.side.add(label("CAN DO")); this.side.add(this.abilityList);
    this.body.add(this.side); this.fit();
    (r as any).on?.("resize", () => { this.fit(); this.paintThreads(); this.paintAgents(); this.paintMcp(); this.paintMark(); this.paintDash(); this.paintStatus(); });

    this.planBox = new BoxRenderable(r, { flexDirection: "column", marginLeft: 2, marginRight: 2, paddingLeft: 2, paddingRight: 1, border: ["left"], borderColor: theme.lineHi, flexShrink: 0, marginBottom: 1 });
    this.planText = new TextRenderable(r, { content: "" }); this.planBox.add(this.planText); this.planBox.visible = false;
    this.queueLine = new TextRenderable(r, { content: "", marginLeft: 4, height: 1, flexShrink: 0 }); this.queueLine.visible = false;
    this.composer = new Composer(r, { onSubmit: s => this.submit(s), slash: () => this.slash, files: () => this.h.files?.() ?? [], onChange: () => this.paintStatus() });
    const foot = new BoxRenderable(r, { height: 1, flexDirection: "row", marginLeft: 4, marginRight: 4, flexShrink: 0 });
    this.footL = new TextRenderable(r, { content: "", flexGrow: 1 }); this.footR = new TextRenderable(r, { content: "", flexShrink: 0 });
    foot.add(this.footL); foot.add(this.footR);
    this.toastBox = new BoxRenderable(r, { position: "absolute", right: 3, bottom: 6, flexDirection: "column", gap: 1, zIndex: 50, alignItems: "flex-end" });
    for (const x of [head, this.body, this.planBox, this.queueLine, this.composer.box, foot]) root.add(x);
    r.root.add(root); r.root.add(this.toastBox); r.root.add(this.composer.pop);
    this.thread("main"); this.setAbilities([]); this.paintAgents(); this.paintMark();

    r.keyInput.on("keypress", (k: any) => this.key(k));
    // a pasted key goes into the hidden field, never into the composer, its history, or the transcript
    r.keyInput.on("paste", (e: any) => { if (!this.secretP) return; e.preventDefault?.(); e.stopPropagation?.();
      const text = new TextDecoder().decode(e.bytes ?? new Uint8Array()).replace(/[\r\n]+$/, ""); this.secretP.buf += text; this.paintSecret(); });
    this.composer.focus(); this.paintStatus();
  }

  // ---------- motion: one clock, only running while something moves ----------
  private anim(fn: () => void) {
    this.anims.add(fn); if (!this.clock) this.clock = setInterval(() => { this.frame = Math.floor(Date.now() / FRAME_MS); for (const f of [...this.anims]) f(); }, TICK_MS);
    return () => { this.anims.delete(fn); if (!this.anims.size && this.clock) { clearInterval(this.clock); this.clock = undefined; } };
  }
  /** Run fn(k) with k easing 0→1 over ms, then done(). Instant when motion is off. */
  private tween(ms: number, fn: (k: number) => void, done?: () => void): () => void {
    if (!motion.on || ms <= 0) { fn(1); done?.(); return () => {}; }
    const t0 = Date.now(); let stop = () => {};
    stop = this.anim(() => { const k = easeOut((Date.now() - t0) / ms); fn(k); if (k >= 1) { stop(); done?.(); } }); fn(0); return stop;
  }
  /** Header mark: steady madder when awake; a slow breath while she works on her own (tidy, reflect, dream, prep). */
  private paintLogo(_k: number) { this.logo.content = ""; }
  /** A slow light sweeping across a label: madder at the head, fading to dim. */
  private shimmer(s: string, base = theme.dim): TextChunk[] {
    const head = this.frame % (s.length + 8) - 2;
    return [...s].map((c, i) => { const d = Math.abs(i - head); return fg(d === 0 ? theme.kin : d === 1 ? theme.kinSoft : d === 2 ? theme.soft : base)(c); });
  }

  // ---------- brand: the spindle and the launch screen ----------
  /** Kin's spindle at the top of the sidebar. Still when she rests; the red thread travels while she works. */
  private paintMark() {
    const working = this.labels.size > 0 || this.busyT.size > 0 || this.st.idle !== "awake" || this.agentsBusy();
    const n = this.busyT.size, label = this.busyLabel || (n > 1 ? `${n} threads working` : n ? "working" : this.st.idle);
    this.spindleText.content = st([fg(theme.text)(bold("Kin")), fg(theme.bg)("\n"), fg(working ? theme.warn : theme.dim)(label.slice(0, Math.max(8, this.sideW - 5)))]);
    if (working && !this.spinAnim) { let last = 0; this.spinAnim = this.anim(() => { const k = Math.floor(Date.now() / 140); if (k !== last) { last = k; this.spin = (this.spin + 1) % 6; this.paintStatus(); this.paintThreads(); this.paintAgents(); this.paintMcp(); this.paintDash(); } }); }
    if (!working && this.spinAnim) { this.spinAnim(); this.spinAnim = undefined; }
  }
  /** The spindle at its smallest, lying on its side (╺▐█▌╸): the only place the mark shows in a session, and only
   *  while she works. The red thread travels across the cop like Grok's ⁚ spinner. */
  private mini(): TextChunk[] {
    return [fg(theme.faint)("╺"), ...["▐", "█", "▌"].map((c, x) => fg(band(1, x, this.spin) ? theme.kin : mix(theme.kin, theme.bg, 0.5))(c)), fg(theme.faint)("╸ ")];
  }

  /** The launch screen. A red thread runs left to right and the wordmark is woven in behind its needle;
   *  then the tagline, her brief, tips and recent threads fade up. Your first message (or a thread switch) leaves it. */
  /** The first moment (after Grok Build's welcome): no sidebar, no chrome. One quiet box in the middle of the screen,
   *  Kin's emblem on the left; on the right the ELAKYN wordmark (stitched in by her thread), who made it, her one line
   *  to you, and the four things you can do. A tip and the prompt sit under it. It steps down on small terminals:
   *  under 80 cols the emblem goes, under 24 rows the wordmark becomes plain text. */
  home(o: { version?: string; brief?: string[]; sessions?: SessionRow[]; where?: string } = {}) {
    if (this.homeBox) this.leaveHome(true);
    const wide = this.r.width >= 80, tall = this.r.height >= 24;
    const outer = new BoxRenderable(this.r, { flexGrow: 1, flexDirection: "column", alignItems: "center", justifyContent: "center" });
    const box = new BoxRenderable(this.r, { flexDirection: "row", border: true, borderStyle: "rounded", borderColor: theme.bg, paddingLeft: 3, paddingRight: 4, paddingTop: 1, paddingBottom: 1, gap: 4, alignItems: "center" });
    const em = new TextRenderable(this.r, { content: "", flexShrink: 0 }); em.visible = wide;
    const right = new BoxRenderable(this.r, { flexDirection: "column" });
    const art = ["Elakyn"], W = 46;
    const mark = new TextRenderable(this.r, { content: "", width: W }); const thread = new TextRenderable(this.r, { content: "", width: W }); thread.visible = false;
    const tag = new TextRenderable(this.r, { content: "" }); const line = new TextRenderable(this.r, { content: "", marginTop: 1, wrapMode: "word", maxWidth: W } as any);
    const menu = new TextRenderable(this.r, { content: "", marginTop: 1 });
    for (const x of [mark, thread, tag, line, menu]) right.add(x as any); box.add(em); box.add(right);
    const tip = new TextRenderable(this.r, { content: "", marginTop: 1 }); outer.add(box); outer.add(tip);
    for (const f of this.feeds.values()) f.visible = false; this.body.add(outer); this.homeBox = outer;
    this.side.visible = false; this.crumb.content = st([fg(theme.dim)(o.where ?? "")]);
    const t0 = Date.now(), cells = emblem(), R = cells.length, C = cells[0].length;
    // emblem: the thread winds onto the cop bottom-up (k 0→1), then rests with a slow sheen like Grok's logo
    const paintEm = (k: number) => { const secs = (Date.now() - t0) / 1000;
      em.content = st(cells.flatMap((row, r) => [...(r ? [fg(theme.bg)("\n")] : []), ...row.map(([c, role], x) => {
        const lit = k >= 1 ? sheen((x + (R - 1 - r)) / (C + R), secs) : 0;
        if (role === "blank") return fg(theme.bg)(c);
        if (role === "thread") { const wound = k * 5 > 4 - (r - 1) + x / C; if (!wound) return fg(theme.bg)(c);
          const stripe = ((r + x) % 4) < 2; return fg(mix(stripe ? theme.kin : mix(theme.kin, theme.bg, 0.45), theme.kinSoft, lit))(c); }
        return fg(mix(mix(theme.bg, theme.dim, Math.min(1, k * 1.4)), theme.text, lit))(c); })])); };
    const sweep = { at: -99 };
    // the name is plain type (the spindle is the logo): it writes itself in behind the winding thread
    const paintArt = (needle: number) => { const name = art[0];
      mark.content = st([...[...name].map((c, x) => { const age = needle - x * 2; if (age < 0) return fg(theme.bg)(" ");
        const d = Math.abs(x * 2 - sweep.at); return fg(d < 1.5 ? theme.kinSoft : age < 2 ? theme.kinSoft : theme.text)(bold(c)); }),
        fg(theme.faint)(o.version && needle > name.length * 2 ? `  v${o.version}` : "")]); };
    const saved = o.sessions?.length ?? 0;
    const items: [string, string, string][] = [["New thread", "", "enter"], ["Resume session", saved ? `${saved >= 4 ? "4+" : saved} saved` : "", "ctrl+r"], ["Dashboard", "", "ctrl+\\"], ["Commands", "", "ctrl+p"]];
    const later = (k: number) => {
      box.borderColor = mix(theme.bg, theme.line, k);
      tag.content = st([fg(mix(theme.bg, theme.dim, k))(TAGLINE)]);
      const said = (o.brief ?? []).filter(Boolean); line.content = st(said.length ? [fg(mix(theme.bg, theme.text, k))(said[0]), ...(said[1] ? [fg(mix(theme.bg, theme.dim, k))("  " + said.slice(1).join(" · "))] : [])] : []);
      menu.content = st(items.flatMap(([l, h, key], i) => [...(i ? [fg(theme.bg)("\n")] : []), fg(mix(theme.bg, i ? theme.soft : theme.text, k))(l.padEnd(18)),
        fg(mix(theme.bg, theme.faint, k))(h.padEnd(Math.max(1, W - 18 - key.length))), fg(mix(theme.bg, theme.dim, k))(key)]));
    };
    let tipAt = 0; const paintTip = (k: number) => { const [key, ...rest] = TIPS[tipAt % TIPS.length].split("  ");
      tip.content = st([fg(mix(theme.bg, theme.soft, k))(key), fg(mix(theme.bg, theme.faint, k))("  " + rest.join("  "))]); };
    later(0); paintTip(0); paintEm(0);
    // ~1.1 s: thread winds the cop while the needle stitches ELAKYN; then the box, her line and the menu fade up
    this.homeStops.push(this.tween(1100, k => { paintArt(k * 14); paintEm(k); }, () => {
      this.homeStops.push(this.tween(200, k => paintArt(14 + 6 * k)), this.tween(420, later), this.tween(420, paintTip));
      // at rest: the emblem's sheen (12 fps, Grok's cadence) and a slow light through the wordmark every 6 s
      let last = -1; this.homeStops.push(this.anim(() => { const f = Math.floor((Date.now() - t0) / 83); if (f !== last) { last = f; paintEm(1); } }));
      const iv = setInterval(() => { if (!this.homeBox) return;
        this.tween(260, k => paintTip(1 - k), () => { tipAt++; this.tween(260, paintTip); });
        this.tween(900, k => { sweep.at = -3 + k * 18; paintArt(20); }, () => { sweep.at = -99; paintArt(20); }); }, 9000);
      this.homeStops.push(() => clearInterval(iv));
    }));
    if (!motion.on) { paintArt(20); paintEm(1); later(1); paintTip(1); }
    this.paintStatus();
  }
  get onHome() { return !!this.homeBox; }
  private leaveHome(silent = false) {
    const b = this.homeBox; if (!b) return; this.homeBox = undefined;
    for (const s of this.homeStops) s(); this.homeStops = [];
    this.body.remove(b); b.destroyRecursively(); if (!silent) for (const [n, f] of this.feeds) f.visible = n === this.active;
    if (!silent) { this.fit(); this.paintThreads(); }
  }

  // ---------- threads ----------
  thread(name: string) {
    if (this.homeBox && name !== this.active) this.leaveHome();
    this.ensure(name); for (const [n, f] of this.feeds) f.visible = n === name && !this.homeBox;
    this.active = name; this.unread.delete(name); this.seen.add(name); this.busyLabel = this.labels.get(name) ?? ""; this.composer.busy = !!this.busyLabel;
    this.paintThreads(); this.paintQueue(); this.paintStatus(); this.paintMark(); this.h.onThread?.(name);
  }
  private ensure(name: string) {
    if (this.feeds.has(name)) return;
    const f = new ScrollBoxRenderable(this.r, { flexGrow: 1, stickyScroll: true, stickyStart: "bottom", backgroundColor: theme.bg,
      verticalScrollbarOptions: { trackOptions: { foregroundColor: theme.line, backgroundColor: theme.bg } } as any,
      contentOptions: { flexDirection: "column", paddingLeft: 3, paddingRight: 3, paddingTop: 0, paddingBottom: 1 } });
    f.visible = false; this.feeds.set(name, f); this.body.add(f); this.paintThreads();
  }
  get threads() { return [...this.feeds.keys()]; }
  get current() { return this.active; }
  private paintThreads() {
    if (!this.threadList) return;
    this.threadList.content = st(this.threads.flatMap((n, i) => {
      const on = n === this.active, s = this.stateOf(n);
      const dot = s === "needs" ? fg(theme.warn)("◆") : s === "working" ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : on ? fg(theme.kin)("▍") : this.unread.has(n) ? fg(theme.kin)("•") : fg(theme.faint)(" ");
      const room = Math.max(6, this.sideW - 6 - (this.pins.has(n) ? 2 : 0));
      return [...(i ? [fg(theme.text)("\n")] : []), dot, fg(on ? theme.text : theme.dim)(" " + (n.length > room ? n.slice(0, room - 1) + "…" : n)), ...(this.pins.has(n) ? [fg(theme.kinSoft)(" ✦")] : [])];
    }));
    this.crumb.content = t`${fg(theme.soft)(this.titles?.get?.(this.active) ?? this.active)}`;
  }

  stateOf(n: string): ThreadState { return this.pending && this.pendingThread === n ? "needs" : this.busyT.has(n) ? "working" : this.unread.has(n) && this.lastReply.has(n) ? "done" : "idle"; }
  /** A session's title shown in the dashboard and header (the first thing you said, or a /rename). */
  setTitle(thread: string, title: string) { this.titles.set(thread, title); this.paintThreads(); this.paintDash(); }
  /** Put a saved conversation back on screen as a thread (instantly, no fades). */
  restore(thread: string, messages: { role: string; content: string }[], title?: string) {
    const was = motion.on; motion.on = false;
    try { this.ensure(thread); for (const m of messages) { if (m.role === "user") this.say("you", m.content, thread); else if (m.role === "assistant") this.say("kin", m.content, thread).done(); } }
    finally { motion.on = was; } if (title) this.titles.set(thread, title); this.unread.delete(thread); this.thread(thread);
  }

  /** Show a thread again from scratch with these messages (after /rewind). The header follows the restored talk: its
   *  title, or the thread's name when no turn is left (title undefined). */
  reload(thread: string, messages: { role: string; content: string }[], title?: string) {
    const f = this.feeds.get(thread); if (f) for (const c of [...f.getChildren()]) { f.remove(c as any); (c as any).destroyRecursively?.(); }
    if (!title) this.titles.delete(thread);
    this.restore(thread, messages, title); this.paintThreads(); this.paintDash();
  }

  // ---------- messages ----------
  private feed(th: string) { this.ensure(th); return this.feeds.get(th)!; }
  private top(th: string) { return this.feed(th).getChildren?.().length ? 1 : 0; }
  private mark(th: string) { if (th !== this.active) { this.unread.add(th); this.paintThreads(); } }

  /** You: a right-aligned bubble (mentions and commands lit in madder). Kin: plain markdown with a quiet ◆ gutter. Note: one dim line. */
  say(who: "you" | "kin" | "note", text = "", thread = this.active): Reply {
    text = clean(text); const f = this.feed(thread); this.mark(thread); const top = this.top(thread);
    const none: Reply = { append() {}, set() {}, done() {}, stopped: false };
    this.updated.set(thread, Date.now());
    if (who === "you") {
      if (this.homeBox && thread === this.active) this.leaveHome();
      // a quiet full-width block with a thin rule (OpenCode-style), fading up from the background
      const blk = new BoxRenderable(this.r, { flexDirection: "row", marginTop: top, border: ["left"], borderColor: theme.lineHi, backgroundColor: theme.panel, paddingLeft: 1, paddingRight: 1 });
      const words = text.split(/((?:^|(?<=\s))[@/][\w./\-#~]+)/g).filter(Boolean).map(p => ({ p, lit: /^[@/][\w]/.test(p) && (p[0] === "@" || text.startsWith(p)) }));
      const line = new TextRenderable(this.r, { content: "", wrapMode: "word", flexGrow: 1 }); blk.add(line); f.add(blk);
      this.tween(200, k => { line.content = st(words.map(w => fg(mix(theme.panel, w.lit ? theme.kinSoft : theme.text, k))(w.p)));
        blk.backgroundColor = mix(theme.bg, theme.panel, k); blk.borderColor = mix(theme.bg, theme.lineHi, k); });
      return none;
    }
    if (who === "note") {
      const n = new TextRenderable(this.r, { content: text, fg: theme.bg, attributes: TextAttributes.ITALIC, wrapMode: "word", marginTop: top, paddingLeft: 2 }); f.add(n);
      this.tween(220, k => { n.fg = mix(theme.bg, theme.dim, k); });
      return none;
    }
    const row = new BoxRenderable(this.r, { flexDirection: "row", marginTop: top });
    const gut = new TextRenderable(this.r, { content: "◆ ", fg: theme.kin, flexShrink: 0 }); row.add(gut);
    // the gutter breathes while she's talking, then settles with a small flash when she's done
    let stopGut: (() => void) | undefined = this.anim(() => { gut.fg = mix(theme.kin, theme.faint, 0.65 * breath(1400)); });
    const settle = () => { stopGut?.(); stopGut = undefined; this.tween(320, k => { gut.fg = mix(theme.kinSoft, theme.kin, k); }); };
    // a live caret at the end of the stream (left out inside an open code fence so it never lands in code)
    const caret = () => (acc.match(/```/g)?.length ?? 0) % 2 ? "" : " ▍";
    const col = new BoxRenderable(this.r, { flexDirection: "column", flexGrow: 1, flexShrink: 1 }); row.add(col); f.add(row);
    // typing dots until the first word lands: a soft wave left to right
    const dots = new TextRenderable(this.r, { content: t`${fg(theme.faint)("● ● ●")}` }); col.add(dots);
    let stopDots: (() => void) | undefined = this.anim(() => { const p = Math.floor(this.frame / 2) % 4; dots.content = st([0, 1, 2].map(i => fg(i === p ? theme.kinSoft : i === p - 1 ? theme.soft : theme.faint)("● "))); });
    let body: MarkdownRenderable | undefined, acc = text, queued = false, stopped = false, closed = false;
    const paint = () => { queued = false; if (!body) { stopDots?.(); stopDots = undefined; col.remove(dots); dots.destroy();
      body = new MarkdownRenderable(this.r, { content: acc + (closed ? "" : caret()), syntaxStyle: this.style, fg: theme.text, conceal: true, streaming: true }); col.add(body); } else body.content = acc + (closed ? "" : caret()); };
    // batch tokens: at most one repaint per frame, however fast the model talks
    const schedule = () => { if (!queued && !stopped) { queued = true; setTimeout(paint, 16); } };
    if (text) paint();
    const reply: Reply & { stop(): void } = {
      append: s => { if (!stopped) { acc += clean(s); schedule(); } }, set: s => { if (!stopped) { acc = clean(s); schedule(); } },
      done: () => { if (closed) return; closed = true; settle(); if (this.lives.get(thread) === reply) this.lives.delete(thread);
        if (acc) { this.lastReply.set(thread, acc); this.updated.set(thread, Date.now()); if (thread !== this.active) this.unread.add(thread); this.paintThreads(); this.paintDash(); }
        if (!acc && stopped) { stopDots?.(); stopDots = undefined; dots.content = t`${fg(theme.faint)("·")}`; }
        else { if (queued || !body) paint(); body!.streaming = false; body!.content = acc; } },
      get stopped() { return stopped; },
      stop: () => { if (stopped || closed) return; stopped = true;
        col.add(new TextRenderable(this.r, { content: t`${fg(theme.faint)("◼ stopped")}${fg(theme.faint)(" · what she had so far is kept")}` })); reply.done(); },
    };
    this.lives.set(thread, reply); return reply;
  }

  /** A summary card: a title and a few lines. Used for the wake-up brief. */
  card(title: string, lines: string[], thread = this.active) {
    const c = new BoxRenderable(this.r, { flexDirection: "column", border: ["left"], borderColor: theme.kin, backgroundColor: theme.panel, paddingLeft: 2, paddingRight: 2, marginTop: this.top(thread) });
    const head = new TextRenderable(this.r, { content: "" }); c.add(head);
    const rows = lines.map(() => new TextRenderable(this.r, { content: "", wrapMode: "word" })); for (const x of rows) c.add(x);
    this.feed(thread).add(c); this.mark(thread);
    // lines arrive one after another, each fading up (a 40 ms stagger)
    this.tween(200 + 40 * lines.length, k => { const at = k * (200 + 40 * lines.length);
      head.content = st([fg(mix(theme.panel, theme.text, Math.min(1, at / 200)))(bold(title))]);
      rows.forEach((x, i) => { const q = Math.min(1, Math.max(0, (at - 40 * (i + 1)) / 200)); x.content = st([fg(mix(theme.panel, theme.kin, q))("• "), fg(mix(theme.panel, theme.soft, q))(lines[i])]); });
      c.backgroundColor = mix(theme.bg, theme.panel, Math.min(1, at / 200)); });
  }

  /** The status window: one row per ability (✓ ⚠ ✗), its line, and a fix under anything that isn't ok. With details,
   *  each row also says which part provides it; the caller decides when that is shown. */
  statusCard(title: string, rows: StatusRow[], o: { details?: boolean; footer?: string[]; parts?: PartLine[]; skills?: { title: string; lines: string[] }[] } = {}, thread = this.active) {
    const c = new BoxRenderable(this.r, { flexDirection: "column", border: ["left"], borderColor: theme.lineHi, backgroundColor: theme.panel, paddingLeft: 2, paddingRight: 2, marginTop: this.top(thread) });
    const col = { ok: theme.ok, warn: theme.warn, down: theme.kin }, mk = { ok: "✓", warn: "⚠", down: "✗" };
    const w = Math.max(...rows.map(r => r.title.length), 6) + 2;
    const down = rows.filter(r => r.status === "down").length, warn = rows.filter(r => r.status === "warn").length;
    c.add(new TextRenderable(this.r, { content: st([fg(theme.text)(bold(title)), fg(theme.faint)(`  ${down ? `${down} down` : ""}${down && warn ? " · " : ""}${warn ? `${warn} to look at` : ""}${!down && !warn ? "all working" : ""}`)]) }));
    for (const r of rows) {
      c.add(new TextRenderable(this.r, { wrapMode: "word", content: st([fg(col[r.status])(mk[r.status] + " "), fg(theme.soft)(clean(r.title).padEnd(w)), fg(r.status === "ok" ? theme.dim : theme.text)(clean(r.line))]) }));
      if (r.fix && r.status !== "ok") c.add(new TextRenderable(this.r, { wrapMode: "word", paddingLeft: 2 + w, content: st([fg(theme.faint)("→ "), fg(theme.dim)(clean(r.fix))]) }));
      if (o.details && r.via) c.add(new TextRenderable(this.r, { wrapMode: "word", paddingLeft: 2 + w, content: st([fg(theme.faint)("via " + clean(r.via))]) }));
    }
    // the parts she's built on, shown by default: name, then each live line under it
    const section = (head: string, items: { title: string; mark?: TextChunk; lines: string[] }[]) => {
      if (!items.length) return; c.add(new TextRenderable(this.r, { content: st([fg(theme.text)(bold(head))]), marginTop: 1 }));
      const pw = Math.max(...items.map(p => p.title.length), 6) + 4;
      for (const p of items) { // the name in a fixed column; each line wraps inside its own column, so nothing spills under the name
        const line = new BoxRenderable(this.r, { flexDirection: "row" }), right = new BoxRenderable(this.r, { flexDirection: "column", flexGrow: 1, flexShrink: 1 });
        line.add(new TextRenderable(this.r, { width: pw, flexShrink: 0, content: st([p.mark ?? fg(theme.faint)("  "), fg(theme.soft)(clean(p.title))]) }));
        for (const l of p.lines) right.add(new TextRenderable(this.r, { wrapMode: "word", content: st([fg(theme.dim)(clean(l))]) }));
        line.add(right); c.add(line); }
    };
    const pm = { ok: fg(theme.ok)("● "), off: fg(theme.faint)("○ "), down: fg(theme.kin)("○ ") };
    section("Built on", (o.parts ?? []).map(p => ({ title: p.title, mark: pm[p.state], lines: p.lines })));
    section("Tools behind each ability", (o.skills ?? []).map(k => ({ title: k.title, lines: k.lines })));
    for (const l of o.footer ?? []) c.add(new TextRenderable(this.r, { wrapMode: "word", content: st([fg(theme.faint)(clean(l))]) }));
    this.feed(thread).add(c); this.mark(thread); this.updated.set(thread, Date.now());
  }

  // ---------- tool rows: one line per call, folded; click or ctrl+o to unfold ----------
  private toolRow(parent: BoxRenderable, name: string, detail = ""): Tool {
    const row = new BoxRenderable(this.r, { flexDirection: "column" });
    const head = new TextRenderable(this.r, { content: "" });
    const out = new TextRenderable(this.r, { content: "", fg: theme.dim, wrapMode: "char" });
    const body = new BoxRenderable(this.r, { border: ["left"], borderColor: theme.faint, paddingLeft: 1, marginLeft: 1 }); body.add(out); body.visible = false;
    row.add(head); row.add(body); parent.add(row);
    const lines: string[] = []; const start = Date.now(); let state: "run" | "ok" | "fail" = "run", sum = "", open = false, mine = false, pop = 0, fade = 0, prov = "", ended: number | undefined;
    const draw = () => {
      const caret = lines.length || prov ? (open ? "▾" : "▸") : " ", ms = secs((ended ?? Date.now()) - start); // frozen once done
      const mark = state === "run" ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : state === "ok" ? fg(mix(theme.ok, theme.text, pop))("✓") : fg(mix(theme.kin, theme.text, pop))("✕");
      const c = (x: string) => mix(theme.bg, x, fade);
      head.content = st([fg(c(theme.faint))(caret + " "), fg(c(theme.soft))(bold(name.padEnd(6))), fg(c(theme.dim))(" " + detail), fg(theme.faint)("  "), mark,
        fg(c(theme.faint))([sum, ms, lines.length && !open ? `${lines.length} line${lines.length > 1 ? "s" : ""}` : ""].filter(Boolean).map(x => " " + x).join(" ·"))]);
      const shown = open && !this.expanded && lines.length > TOOL_FOLD ? [...lines.slice(0, TOOL_FOLD), `… ${lines.length - TOOL_FOLD} more · ctrl+o`] : lines;
      // provenance sits on top of the open row only; a folded row stays one clean line
      out.content = prov && open ? st([fg(theme.faint)(prov), ...(shown.length ? [fg(theme.dim)("\n" + shown.join("\n"))] : [])]) : shown.join("\n");
      body.visible = open && (lines.length > 0 || !!prov);
    };
    const setOpen = (v: boolean) => { if (!mine) open = v; draw(); };
    head.onMouseDown = () => { open = !open; mine = true; draw(); };
    this.folds.add(setOpen); open = this.expanded;
    const stop = this.anim(draw); this.tween(180, k => { fade = k; draw(); }); draw();
    return {
      output: s => { lines.push(...clean(s).replace(/\n$/, "").split("\n")); if (lines.length > 400) lines.splice(0, lines.length - 400); draw(); },
      via: (t: string) => { prov = clean(t); draw(); },
      done: (ok = true, summary = "") => { stop(); ended = Date.now(); state = ok ? "ok" : "fail"; sum = summary; if (!ok && !mine && lines.length) { open = true; mine = true; } fade = 1;
        this.tween(360, k => { pop = 1 - k; draw(); }); }, // the mark lands bright, then settles into its colour
    };
  }
  tool(name: string, detail = "", thread = this.active): Tool {
    const wrap = new BoxRenderable(this.r, { flexDirection: "column", marginTop: this.top(thread), paddingLeft: 2 }); this.feed(thread).add(wrap); this.mark(thread);
    return this.toolRow(wrap, name, detail);
  }

  /** A live card for work you can watch: steps tick off in place, tool rows sit inside, then it folds to one line. */
  work(title: string, thread = this.active): Work {
    const c = new BoxRenderable(this.r, { flexDirection: "column", border: ["left"], borderColor: theme.lineHi, paddingLeft: 2, marginTop: this.top(thread) });
    const head = new TextRenderable(this.r, { content: "" }); const steps = new TextRenderable(this.r, { content: "", fg: theme.dim }); const tools = new BoxRenderable(this.r, { flexDirection: "column" });
    c.add(head); c.add(steps); c.add(tools); this.feed(thread).add(c); this.mark(thread);
    const done: string[] = []; let now = ""; const start = Date.now();
    const draw = () => { head.content = st([fg(theme.warn)(SPIN[this.frame % SPIN.length] + " "), fg(theme.text)(bold(title)), fg(theme.faint)("  " + secs(Date.now() - start))]);
      steps.content = st([...done.slice(-3).flatMap(d => [fg(theme.ok)("✓ "), fg(theme.dim)(d + "\n")]), ...(now ? this.shimmer("· " + now, theme.soft) : [])]); };
    const stop = this.anim(draw); draw();
    return { step: l => { if (now) done.push(now); now = l; draw(); },
      tool: (n, d) => this.toolRow(tools, n, d),
      finish: (summary, ok = true) => { stop(); if (now) done.push(now); now = "";
        head.content = st([fg(ok ? theme.ok : theme.kin)(ok ? "✓ " : "✕ "), fg(theme.text)(bold(title)), fg(theme.dim)("  " + summary), fg(theme.faint)("  " + secs(Date.now() - start))]);
        steps.visible = false; this.tween(400, k => { c.borderColor = mix(ok ? theme.ok : theme.kin, theme.line, k); }); } };
  }

  // ---------- diffs ----------
  private diffBlock(path: string, input: DiffInput, title = true) {
    const rows = parsePatch(typeof input === "string" ? input : makePatch(input.before, input.after)); const s = stats(rows);
    const w = String(Math.max(0, ...rows.map(r => r.newNo ?? r.oldNo ?? 0))).length;
    const box = new BoxRenderable(this.r, { flexDirection: "column", backgroundColor: theme.raised, paddingTop: 0 });
    if (title) box.add(new TextRenderable(this.r, { bg: theme.raised, content: st([fg(theme.dim)(" ± "), fg(theme.text)(bold(path)), fg(theme.addSign)(`  +${s.add}`), fg(theme.delSign)(` −${s.del}`)]) }));
    const lineOf = (r: Row) => {
      const tint = r.kind === "add" ? theme.addBg : r.kind === "del" ? theme.delBg : theme.raised;
      const no = r.kind === "hunk" ? " ".repeat(w) : String(r.kind === "del" ? r.oldNo : r.newNo).padStart(w);
      const sign = r.kind === "add" ? fg(theme.addSign)("+ ") : r.kind === "del" ? fg(theme.delSign)("− ") : fg(theme.faint)("  ");
      const code = r.kind === "hunk" ? fg(theme.hunk)(`⋯ line ${r.newNo}${r.text ? "  " + r.text : ""}`) : fg(r.kind === "ctx" ? theme.soft : theme.text)(r.text.replace(/\t/g, "  "));
      const b = new BoxRenderable(this.r, { backgroundColor: tint, height: 1, flexDirection: "row" });
      b.add(new TextRenderable(this.r, { bg: tint, content: st([fg(r.kind === "add" ? theme.addSign : r.kind === "del" ? theme.delSign : theme.faint)(" " + no + " "), sign, code]), wrapMode: "none" }));
      return b;
    };
    const lines = rows.filter((r, i) => !(i === 0 && r.kind === "hunk" && r.newNo === 1 && !r.text)).map(lineOf); for (const l of lines) box.add(l);
    const more = new TextRenderable(this.r, { content: "", fg: theme.faint, bg: theme.raised }); box.add(more);
    const setOpen = (open: boolean) => { lines.forEach((l, i) => l.visible = open || i < DIFF_FOLD); more.visible = !open && lines.length > DIFF_FOLD;
      more.content = st([fg(theme.faint)(`   … ${lines.length - DIFF_FOLD} more lines · ctrl+o`)]); };
    setOpen(this.expanded); this.folds.add(setOpen);
    return { box, s };
  }
  /** An edit a spool made, as an inline diff: path, +adds −dels, numbered and tinted rows. Long diffs fold. */
  diff(path: string, input: DiffInput, thread = this.active) {
    const { box } = this.diffBlock(path, input);
    box.marginTop = this.top(thread); box.paddingTop = 0; box.paddingBottom = 0; box.border = ["left"]; box.borderColor = theme.lineHi;
    this.feed(thread).add(box); this.mark(thread);
  }

  // ---------- plan strip ----------
  /** Kin's plan, pinned above the composer. ctrl+t folds it to one line. Pass null to clear. */
  plan(items: PlanItem[] | null) { this.planItems = items; this.planBox.visible = !!items?.length; this.paintPlan(); }
  private planStop?: () => void; private planFrac = 0; private planTo = -1; private planTween?: () => void;
  private paintPlan() {
    const p = this.planItems; if (!p?.length) { this.planStop?.(); this.planStop = undefined; return; }
    const done = p.filter(x => x.state === "done").length, n = p.length, W = 16, target = done / n;
    if (Math.abs(target - this.planTo) > 1e-6) { const from = this.planFrac; this.planTo = target; this.planTween?.();
      this.planTween = this.tween(450, k => { this.planFrac = from + (target - from) * k; if (k < 1 || !p.some(x => x.state === "active")) this.paintPlan(); }); }
    const cells = this.planFrac * W, full = Math.floor(cells), part = EIGHTHS[Math.floor((cells - full) * 8)] ?? "";
    const head: TextChunk[] = [fg(theme.text)(bold("Plan")), fg(theme.dim)(`  ${done}/${n}  `), fg(theme.ok)("█".repeat(full) + part), fg(theme.line)("█".repeat(Math.max(0, W - full - (part ? 1 : 0)))),
      fg(theme.faint)(`   ctrl+t ${this.planOpen ? "fold" : "show"}`)];
    const act = p.find(x => x.state === "active");
    const rows: TextChunk[] = !this.planOpen ? (act ? [fg(theme.faint)("\n"), fg(theme.warn)(SPIN[this.frame % SPIN.length] + " "), ...this.shimmer(act.text, theme.soft)] : [])
      : p.flatMap(x => [fg(theme.text)("\n"), ...(x.state === "done" ? [fg(theme.ok)("✓ "), fg(theme.dim)(x.text)] : x.state === "active"
        ? [fg(theme.warn)(SPIN[this.frame % SPIN.length] + " "), ...this.shimmer(x.text, theme.text)] : [fg(theme.faint)("○ "), fg(theme.soft)(x.text)])]);
    this.planText.content = st([...head, ...rows]);
    if (act && !this.planStop) this.planStop = this.anim(() => this.paintPlan()); else if (!act && this.planStop) { this.planStop(); this.planStop = undefined; }
  }
  togglePlan() { this.planOpen = !this.planOpen; this.paintPlan(); }

  /** A passing note in the corner (idle work). Fades after a few seconds; never takes focus. */
  toast(text: string, ms = 4500) {
    const b = new BoxRenderable(this.r, { backgroundColor: theme.raised, paddingLeft: 2, paddingRight: 2, border: ["left"], borderColor: theme.kin });
    const tx = new TextRenderable(this.r, { content: text, fg: theme.soft }); b.add(tx); this.toastBox.add(b);
    // slides in from the right while it fades up; fades back down before it goes
    const look = (k: number) => { b.marginRight = Math.round(6 * (1 - k)); b.backgroundColor = mix(theme.bg, theme.raised, k); b.borderColor = mix(theme.bg, theme.kin, k); tx.fg = mix(theme.bg, theme.soft, k); };
    this.tween(240, look);
    setTimeout(() => this.tween(260, k => look(1 - k), () => { this.toastBox.remove(b); b.destroyRecursively(); }), Math.max(0, ms - 260));
  }

  // ---------- the gate, as an approval card ----------
  /** ←/→ to choose, enter to confirm; o / a / d work as shortcuts. Typing is held until you answer.
   *  Pass a diff and the card shows the exact change you're approving. */
  ask(what: string, why: string, opts: { diff?: { path: string; patch: DiffInput }; mark?: string } = {}): Promise<Answer> {
    this.closeAgent(false); this.closeMcp(false); this.closeAccounts(false); this.closePalette(false); this.composer.close(); this.composer.blur(); this.composer.locked = true;
    const card = new BoxRenderable(this.r, { flexDirection: "column", border: true, borderStyle: "rounded", borderColor: theme.warn, backgroundColor: theme.raised,
      paddingLeft: 2, paddingRight: 2, marginTop: 1, gap: 1, title: " Needs your OK ", titleColor: theme.warn });
    card.add(new TextRenderable(this.r, { content: why, fg: theme.text, wrapMode: "word" }));
    card.add(new TextRenderable(this.r, { content: st([fg(theme.faint)(opts.mark ?? "$ "), fg(theme.soft)(what)]), wrapMode: "char" }));
    if (opts.diff) card.add(this.diffBlock(opts.diff.path, opts.diff.patch).box);
    const buttons = new TextRenderable(this.r, { content: "" }); card.add(buttons);
    this.feed(this.active).add(card); this.pendingThread = this.active; this.paintThreads(); this.paintDash();
    // the card's edge breathes softly while it waits on you, the one thing on screen asking for attention
    const breathe = this.anim(() => { card.borderColor = mix(theme.warn, theme.lineHi, 0.7 * breath(1800)); });
    this.pending = { resolve: () => {}, card, buttons, pick: 0, what, breathe }; this.paintButtons(); this.paintStatus();
    return new Promise(resolve => { this.pending!.resolve = resolve; });
  }
  private paintButtons() {
    const p = this.pending!; const parts: TextChunk[] = [];
    ANSWERS.forEach((b, i) => { const on = i === p.pick, col = b.a === "deny" ? theme.kin : theme.ok;
      parts.push(on ? bg(col)(fg(theme.bg)(bold(` ${b.label} `))) : fg(theme.soft)(` ${b.label} `), fg(theme.bg)("  ")); });
    p.buttons.content = st(parts);
  }
  private answer(a: Answer) {
    const p = this.pending!; this.pending = undefined; this.pendingThread = ""; p.breathe(); this.paintThreads(); this.paintDash();
    // fold the card to one quiet line, like a settled order card
    p.card.border = ["left"]; p.card.borderColor = a === "deny" ? theme.kin : theme.ok; p.card.title = undefined as any; p.card.backgroundColor = theme.bg; p.card.gap = 0;
    for (const ch of p.card.getChildren()) { p.card.remove(ch); ch.destroyRecursively?.(); }
    const label = a === "deny" ? "Denied" : a === "always" ? "Always allowed" : "Allowed once";
    const settled = new TextRenderable(this.r, { content: "" }); p.card.add(settled); const col = a === "deny" ? theme.kin : theme.ok;
    this.tween(360, k => { settled.content = st([fg(mix(theme.text, col, k))((a === "deny" ? "✕ " : "✓ ") + label), fg(mix(theme.bg, theme.dim, k))("  " + p.what)]); p.card.borderColor = mix(theme.warn, col, k); });
    this.composer.locked = false; setTimeout(() => this.composer.focus(), 0); this.paintStatus(); p.resolve(a);
  }

  // ---------- a hidden field for API keys ----------
  /** Asks for a secret in its own overlay. Typed or pasted text shows as dots, is held only in this closure,
   *  and resolves once; esc resolves undefined. It never touches the composer, history, sessions or journal. */
  secret(title: string, why: string): Promise<string | undefined> {
    this.closeAgent(false); this.closeMcp(false); this.closeAccounts(false); this.closePalette(false); this.composer.close(); this.composer.blur(); this.composer.locked = true;
    const box = new BoxRenderable(this.r, { position: "absolute", top: 3, left: "20%", width: "60%", zIndex: 110, flexDirection: "column", gap: 1,
      border: true, borderStyle: "rounded", borderColor: theme.lineHi, backgroundColor: theme.raised, paddingLeft: 2, paddingRight: 2, title: ` ${title} `, titleColor: theme.text });
    box.add(new TextRenderable(this.r, { content: why, fg: theme.soft, wrapMode: "word" }));
    const dots = new TextRenderable(this.r, { content: "" }); box.add(dots);
    box.add(new TextRenderable(this.r, { content: t`${fg(theme.faint)("paste or type · enter save · esc cancel")}` }));
    this.r.root.add(box);
    return new Promise(resolve => { this.secretP = { box, dots, buf: "", resolve }; this.paintSecret(); this.paintStatus(); });
  }
  private paintSecret() { const p = this.secretP!; const n = [...p.buf].length;
    p.dots.content = st([fg(theme.kin)("› "), fg(theme.text)("•".repeat(Math.min(n, 48))), fg(theme.faint)(n > 48 ? ` +${n - 48}` : ""), fg(theme.kin)(n ? "" : "▍"), fg(theme.faint)(n ? `   ${n} characters` : "")]); }
  private endSecret(v?: string) {
    const p = this.secretP!; this.secretP = undefined; p.buf = ""; this.r.root.remove(p.box); p.box.destroyRecursively();
    this.composer.locked = false; setTimeout(() => this.composer.focus(), 0); this.paintStatus(); p.resolve(v);
  }
  /** A picker over any list (providers, accounts, models). */
  choose(placeholder: string, items: Command[]) { this.openPicker(placeholder, "", q => rank(q, items, c => c.name, c => c.hint)); }

  // ---------- picker: the palette, history search, and models share one overlay ----------
  setCommands(c: Command[]) { this.commands = c; }
  setSlash(s: Slash[]) { this.slash = s; }
  setModels(list: string[], current?: string) { this.models = list; if (current) this.setStatus({ model: current }); }
  private paletteItems(q: string): Command[] {
    const threads: Command[] = this.threads.filter(x => x !== this.active).map(x => ({ name: `Go to ${x}`, hint: this.unread.has(x) ? "thread · new replies" : "thread", run: () => this.thread(x) }));
    const models: Command[] = this.models.map(m => ({ name: `Model: ${m}`, hint: m === this.st.model ? "current ✓" : "switch model · keeps your draft", run: () => this.useModel(m) }));
    const name = q.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const fresh: Command[] = name && !this.feeds.has(name) && !q.toLowerCase().startsWith("model") ? [{ name: `New thread: ${name}`, hint: "start a separate conversation", run: () => this.thread(name) }] : [];
    return rank(q, [...threads, ...this.commands, ...models], c => c.name, c => c.hint).concat(fresh);
  }
  useModel(m: string) { this.setStatus({ model: m }); this.h.onModel?.(m); this.toast(`Now talking through ${m}`); }
  palette(q = "") { this.openPicker("Search commands, threads and models", q, x => this.paletteItems(x)); }
  /** ctrl+r: every saved session in this workspace, fuzzy-searchable by title; enter brings it back as a thread. */
  resume() {
    const rows = this.h.sessions?.() ?? [];
    if (!rows.length) return this.toast("No saved sessions here yet", 1600);
    this.openPicker("Resume a session", "", q => rank(q, rows, r => r.title).slice(0, 60).map(r => ({ name: r.title, hint: `${r.age.padStart(8)} · ${r.turns} turn${r.turns === 1 ? "" : "s"}`, run: () => this.h.onResume?.(r.id) })));
  }
  historySearch() {
    const past = this.composer.past.reverse();
    this.openPicker("Search what you've sent", "", q => rank(q, past, s => s).slice(0, 50).map(s => ({ name: s.split("\n")[0].slice(0, 70) + (s.includes("\n") ? " ⏎" : ""), hint: "", run: () => this.composer.recall(s) })));
  }
  private openPicker(placeholder: string, q: string, source: (q: string) => Command[]) {
    if (this.pick || this.pending) return; this.composer.close();
    const box = new BoxRenderable(this.r, { position: "absolute", top: 2, left: "20%", width: "60%", zIndex: 100, flexDirection: "column",
      border: true, borderStyle: "rounded", borderColor: theme.lineHi, backgroundColor: theme.raised, paddingLeft: 1, paddingRight: 1 });
    const bar = new BoxRenderable(this.r, { flexDirection: "row", height: 1, marginBottom: 1 });
    bar.add(new TextRenderable(this.r, { content: "⌕ ", fg: theme.kin, flexShrink: 0 }));
    const filter = new InputRenderable(this.r, { flexGrow: 1, placeholder, value: q, textColor: theme.text, backgroundColor: theme.raised, focusedBackgroundColor: theme.raised, cursorColor: theme.kin, placeholderColor: theme.dim } as any);
    bar.add(filter);
    const list = new BoxRenderable(this.r, { flexDirection: "column", height: 10 });
    const hint = new TextRenderable(this.r, { content: t`${fg(theme.faint)("↑↓ move · enter run · esc close")}`, marginTop: 1 });
    box.add(bar); box.add(list); box.add(hint); this.r.root.add(box);
    this.tween(140, k => { box.borderColor = mix(theme.bg, theme.lineHi, k); box.backgroundColor = mix(theme.bg, theme.raised, k); });
    this.pick = { box, filter, list, shown: [], at: 0, q, source }; this.filterPicker(q);
    filter.on(InputRenderableEvents.INPUT, () => this.filterPicker(filter.value));
    filter.on(InputRenderableEvents.ENTER, () => this.runPicker());
    this.composer.blur(); setTimeout(() => filter.focus(), 0); this.paintStatus();
  }
  private filterPicker(q: string) { const p = this.pick!; p.q = q; p.shown = p.source(q); p.at = 0; this.paintPicker(); }
  private paintPicker() {
    const p = this.pick!; for (const c of p.list.getChildren()) { p.list.remove(c); c.destroyRecursively?.(); }
    const H = 10, top = Math.max(0, Math.min(p.at - H + 1, p.shown.length - H));
    if (!p.shown.length) p.list.add(new TextRenderable(this.r, { content: t`${fg(theme.faint)("  nothing matches")}` }));
    const W = Math.max(30, Math.floor(this.r.width * 0.6) - 4), nw = Math.max(...p.shown.slice(top, top + H).map(c => c.name.length), 0) + 3;
    p.shown.slice(top, top + H).forEach((c, i) => {
      const on = top + i === p.at, b = on ? theme.bubble : theme.raised, hit = marks(p.q, c.name);
      const name = [...c.name.padEnd(nw)].map((ch, j) => fg(hit.has(j) ? theme.kinSoft : on ? theme.text : theme.soft)(on ? bold(ch) : ch));
      const hint = (c.hint ?? "").padEnd(Math.max(0, W - nw - 2)).slice(0, Math.max(0, W - nw - 2));
      p.list.add(new TextRenderable(this.r, { bg: b, content: st([fg(on ? theme.kin : theme.raised)("▍ "), ...name, fg(on ? theme.dim : theme.faint)(hint)]) }));
    });
  }
  private async runPicker() { const p = this.pick!, c = p.shown[p.at]; this.closePalette(); await c?.run(); }
  closePalette(refocus = true) { if (!this.pick) return; this.r.root.remove(this.pick.box); this.pick.box.destroyRecursively(); this.pick = undefined; if (refocus) setTimeout(() => this.composer.focus(), 0); this.paintStatus(); }
  get paletteOpen() { return !!this.pick; }
  toggleSidebar() { this.sideHidden = !this.side.visible; this.side.visible = !this.side.visible; }
  private sideHidden = false;
  /** v0.8: the sidebar fits the terminal. 22 cols when there's room, 18 when it's tight, gone under 96 (ctrl+b brings it back). */
  private fit() {
    const w = this.r.width; this.sideW = w >= 120 ? 22 : 18; this.side.width = this.sideW;
    this.side.visible = !this.homeBox && !this.sideHidden && w >= 96;
  }
  /** ctrl+o: unfold every tool row and long diff (a transcript view), or fold them back. */
  toggleDetail() { this.expanded = !this.expanded; for (const f of this.folds) f(this.expanded); this.toast(this.expanded ? "Showing all tool output" : "Tool output folded", 1500); }

  // ---------- dashboard: every thread on one screen (after Grok Build's Agent Dashboard) ----------
  // Rows sort by state: needs you, working, done (unread), idle. Selecting a row peeks at her last reply;
  // type to reply to that thread (a busy one queues it). On "+ New thread", typing dispatches a fresh thread
  // that runs in the background while you keep going. enter on an empty box opens the row; esc closes.
  openDash() {
    if (this.dash) return this.closeDash(); this.closeAgent(false); this.closeMcp(false); this.closeAccounts(false); this.closePalette(false); this.composer.close(); this.composer.blur();
    const box = new BoxRenderable(this.r, { position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 80, flexDirection: "column", backgroundColor: theme.bg, paddingLeft: 3, paddingRight: 3, paddingTop: 1 });
    const head = new TextRenderable(this.r, { content: "", height: 1 });
    const list = new TextRenderable(this.r, { content: "", flexGrow: 1, marginTop: 1 });
    const peek = new TextRenderable(this.r, { content: "", wrapMode: "word", border: ["left"], borderColor: theme.kin, backgroundColor: theme.panel, paddingLeft: 2, paddingRight: 2, marginBottom: 1 } as any);
    const inBox = new BoxRenderable(this.r, { flexDirection: "row", height: 3, border: ["left"], borderColor: theme.kin, backgroundColor: theme.panel, paddingLeft: 1, paddingTop: 1, flexShrink: 0 });
    inBox.add(new TextRenderable(this.r, { content: "❯ ", fg: theme.kin, flexShrink: 0 }));
    const input = new InputRenderable(this.r, { flexGrow: 1, placeholder: "", textColor: theme.text, backgroundColor: theme.panel, focusedBackgroundColor: theme.panel, cursorColor: theme.kin, placeholderColor: theme.faint } as any);
    inBox.add(input);
    const foot = new TextRenderable(this.r, { content: "", height: 1, marginTop: 1 });
    for (const x of [head, list, peek, inBox, foot]) box.add(x as any); this.r.root.add(box);
    this.dash = { box, list, peek, input, head, at: 0, rows: [], q: "" }; this.paintDash();
    input.on(InputRenderableEvents.INPUT, () => { const v = input.value; const q = v.startsWith("/") ? v.slice(1).toLowerCase() : ""; if (q !== this.dash?.q) { this.dash!.q = q; this.paintDash(); } });
    const firstBusy = this.dash.rows.findIndex((n, i) => i > 0 && this.stateOf(n) !== "idle"); this.dash.at = firstBusy > 0 ? firstBusy : this.dash.rows.length > 1 ? 1 : 0;
    input.on(InputRenderableEvents.ENTER, () => this.dashEnter()); this.paintDash();
    this.tween(160, k => { box.backgroundColor = mix(this.r.width ? theme.bg : theme.bg, theme.bg, k); head.fg = mix(theme.bg, theme.text, k); });
    foot.content = st(["↑↓ select", "enter open or send", "/ search", "ctrl+t pin", "o a d answer", "esc close"].flatMap((x, i) => { const [k, ...r] = x.split(" "); return [fg(theme.faint)(i ? "   " : ""), fg(theme.soft)(k), fg(theme.faint)(" " + r.join(" "))]; }));
    setTimeout(() => input.focus(), 0); this.paintStatus();
  }
  closeDash() { const d = this.dash; if (!d) return; this.dash = undefined; this.r.root.remove(d.box); d.box.destroyRecursively(); setTimeout(() => this.composer.focus(), 0); this.paintStatus(); }
  get dashOpen() { return !!this.dash; }
  /** Pin a thread: it stays at the top of the dashboard and the sidebar marks it ✦. */
  pin(n: string) { if (this.pins.has(n)) this.pins.delete(n); else this.pins.add(n); this.h.onPin?.(n, this.pins.has(n)); this.paintThreads(); this.paintDash(); this.toast(this.pins.has(n) ? `Pinned ${n}` : `Unpinned ${n}`, 1000); }
  get pinned() { return [...this.pins]; }
  setPins(ns: string[]) { this.pins = new Set(ns); this.paintThreads(); this.paintDash(); }
  private dashKey(k: any, eat: () => void) {
    const d = this.dash!;
    if (k.name === "escape" || (k.ctrl && (k.name === "\\" || k.sequence === "\x1c"))) { eat(); if (d.input.value) { d.input.value = ""; this.paintDash(); } else this.closeDash(); return; }
    const row = d.rows[d.at];
    if (k.ctrl && k.name === "t") { eat(); if (row && row !== "+") { this.pin(row); } return; }
    // a thread waiting on you: answer it right here, no need to open it
    if (this.pending && row === this.pendingThread && !d.input.value && !k.ctrl && !k.meta) {
      const a = ({ o: "once", y: "once", a: "always", d: "deny", n: "deny" } as Record<string, Answer>)[k.name];
      if (a) { eat(); this.answer(a); this.toast(a === "deny" ? `Denied for ${row}` : `Allowed for ${row}`, 1200); this.paintDash(); return; }
    }
    if ((k.name === "up" || k.name === "down") && (!d.input.value || d.input.value.startsWith("/"))) { eat(); d.at = (d.at + (k.name === "up" ? d.rows.length - 1 : 1)) % d.rows.length; this.paintDash(); return; }
  }
  private dashEnter() {
    const d = this.dash!, row = d.rows[d.at]; let text = d.input.value.trim();
    if (text.startsWith("/")) { d.input.value = ""; d.q = ""; if (row && row !== "+") { this.closeDash(); this.thread(row); } else this.paintDash(); return; }
    if (!text) { if (row === "+") { this.closeDash(); return; } this.closeDash(); this.thread(row); return; }
    d.input.value = "";
    if (row === "+") { // dispatch: a fresh thread named from the ask, running in the background
      let name = text.toLowerCase().replace(/@\S+/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 3).join("-") || "thread";
      for (let i = 2; this.feeds.has(name); i++) name = name.replace(/-\d+$/, "") + "-" + i;
      this.ensure(name); this.titles.set(name, text.length > 48 ? text.slice(0, 47) + "…" : text); this.send(text, name);
      d.at = Math.max(1, d.rows.indexOf(name)); this.toast(`Dispatched to ${name}`, 1400);
    } else { this.send(text, row); this.toast(this.busyT.has(row) ? `Queued for ${row}` : `Sent to ${row}`, 1200); }
    this.paintDash();
  }
  private paintDash() {
    const d = this.dash; if (!d) return;
    const order: ThreadState[] = ["needs", "working", "done", "idle"];
    const hit = (n: string) => !d.q || [n, this.titles.get(n) ?? "", this.lastReply.get(n) ?? ""].some(x => x.toLowerCase().includes(d.q));
    const names = [...this.feeds.keys()].filter(hit).sort((a, b) => (+this.pins.has(b) - +this.pins.has(a)) || order.indexOf(this.stateOf(a)) - order.indexOf(this.stateOf(b)) || (this.updated.get(b) ?? 0) - (this.updated.get(a) ?? 0));
    const sel = d.rows[d.at]; d.rows = d.q ? names : ["+", ...names]; d.at = sel && d.rows.includes(sel) ? d.rows.indexOf(sel) : Math.min(d.at, Math.max(0, d.rows.length - 1));
    const count = (s: ThreadState) => names.filter(n => this.stateOf(n) === s).length;
    const chip = (g: string, c: any, n: number, l: string) => n ? [fg(c)(g + " "), fg(theme.soft)(`${n} ${l}`), fg(theme.faint)("   ")] : [];
    d.head.content = st([fg(theme.kin)("◆ "), fg(theme.text)(bold("threads")), fg(theme.faint)(`   ${process.cwd().replace(process.env.HOME ?? "~", "~")}`.slice(0, 50)), fg(theme.bg)("        "),
      ...chip("◆", theme.warn, count("needs"), "need you"), ...chip(SPIN[this.frame % SPIN.length], theme.warn, count("working"), "working"), ...chip("✓", theme.ok, count("done"), "done"), ...chip("○", theme.faint, count("idle"), "idle")]);
    const W = Math.max(40, this.r.width - 8), now = Date.now();
    const age = (n: string) => { const u = this.updated.get(n); if (!u) return ""; const m = (now - u) / 60000; return m < 1 ? "now" : m < 60 ? `${Math.floor(m)}m` : `${Math.floor(m / 60)}h`; };
    const lines: TextChunk[] = [];
    d.rows.forEach((n, i) => {
      const on = i === d.at; if (i) lines.push(fg(theme.bg)("\n")); else { /* the new-thread row */ }
      if (n === "+") { lines.push(fg(on ? theme.kin : theme.faint)(on ? "▌" : " "), fg(on ? theme.kinSoft : theme.dim)(on ? bold("+ New thread") : "+ New thread"), fg(theme.faint)("   type below to dispatch one that works in the background")); lines.push(fg(theme.bg)("\n")); return; }
      const s = this.stateOf(n), glyph = s === "needs" ? fg(theme.warn)("◆") : s === "working" ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : s === "done" ? fg(theme.ok)("✓") : fg(theme.faint)("○");
      const by = s === "working" ? this.agentOn(n) : undefined; // which agent is running her step in this thread, if one is
      const title = this.titles.get(n) ?? "", what = s === "needs" ? "waiting on your OK" : s === "working" ? (this.labels.get(n) ?? "working") + (by ? ` · ${by}` : "") + ((this.queues.get(n)?.length ?? 0) ? ` · ${this.queues.get(n)!.length} queued` : "") : (this.lastReply.get(n) ?? "").replace(/\s+/g, " ");
      const left = `${n}${title ? " · " + title : ""}`, lw = Math.min(46, Math.floor(W * 0.45)), rw = W - lw - 12;
      lines.push(fg(on ? theme.kin : theme.bg)(on ? "▌" : " "), glyph, fg(theme.kinSoft)(this.pins.has(n) ? " ✦" : "  "), fg(on ? theme.text : theme.soft)((left.length > lw ? left.slice(0, lw - 1) + "…" : left).padEnd(lw + 1)),
        fg(s === "working" || s === "needs" ? theme.warn : theme.dim)((what.length > rw ? what.slice(0, rw - 1) + "…" : what).padEnd(rw)), fg(theme.faint)(age(n).padStart(6)));
    });
    if (d.q && !names.length) lines.push(fg(theme.faint)(`No thread matches "${d.q}".`));
    d.list.content = st(lines);
    const row = d.rows[d.at];
    if (row === "+" || !row) { d.peek.visible = false; d.input.placeholder = "Dispatch a new thread…"; }
    else { const last = (this.lastReply.get(row) ?? "").trim(), s = this.stateOf(row);
      d.peek.visible = true; d.input.placeholder = this.busyT.has(row) ? `Queue a message for ${row}…` : `Reply to ${row}…   (enter on empty opens it)`;
      if (s === "needs" && this.pending) { d.input.placeholder = "o allow once · a always · d deny";
        d.peek.content = st([fg(theme.warn)(`${row}  ·  needs your OK\n`), fg(theme.faint)("$ "), fg(theme.text)(this.pending.what.length > 240 ? this.pending.what.slice(0, 239) + "…" : this.pending.what),
          fg(theme.faint)("\n\n"), fg(theme.ok)("o"), fg(theme.soft)(" allow once   "), fg(theme.ok)("a"), fg(theme.soft)(" always   "), fg(theme.kin)("d"), fg(theme.soft)(" deny")]); return; }
      const body = last ? (last.length > 280 ? last.slice(0, 279) + "…" : last) : s === "working" ? "She's on it…" : "Nothing yet.";
      d.peek.content = st([fg(theme.faint)(`${row}  ·  ${s === "needs" ? "needs your OK" : s === "working" ? this.labels.get(row) ?? "working" : "last reply"}  ·  ${age(row) || "—"}\n`), fg(theme.soft)(body)]); }
  }

  // ---------- agents: who is working, on what, and a read-only window onto one of them ----------
  // The sidebar lists every agent Kin drives (setAgents, from the registry as it stands) with a live state read from the
  // steps it is running (agentStep, fed by the registry's own start/end events). Opening one shows its steps this launch:
  // what it ran, where, how long, its fence and journal number, and what it printed (cleaned). You only watch: nothing
  // typed here reaches the agent, and every permission still goes through Kin's Gate.
  /** The agents Kin knows right now. empty: what to say when there are none yet (her tools start on first use). */
  setAgents(rows: AgentRow[], empty = "start on first use") { this.agents = rows.map(a => ({ ...a, name: clean(a.name), why: a.why && clean(a.why), account: a.account && clean(a.account) })); this.agentEmpty = empty; this.paintAgents(); this.paintAgentView(); }
  get agentRows() { return [...this.agents]; }
  private running(id: string) { return (this.agentLog.get(id) ?? []).filter(s => s.end === undefined); }
  private agentsBusy() { for (const l of this.agentLog.values()) if (l.some(s => s.end === undefined)) return true; return false; }
  /** working while a step runs; otherwise what its row says. */
  agentState(id: string): AgentState { const a = this.agents.find(x => x.id === id); if (this.running(id).length) return "working";
    return !a ? "idle" : a.state === "up" ? "idle" : a.state; }
  /** The agent running a step in this thread right now, by name. */
  private agentOn(thread: string) { for (const [id, l] of this.agentLog) if (l.some(s => s.end === undefined && s.thread === thread)) return this.agents.find(a => a.id === id)?.name ?? id; }
  private agentName(id: string) { return this.agents.find(a => a.id === id)?.name ?? clean(id); }
  /** An agent started a step (after the Gate said yes). Its row turns to working until done(). */
  agentStep(id: string, o: { label: string; detail?: string; thread?: string; /** the tool's own name (for /mcp's "calling") */ tool?: string }): AgentStepHandle {
    const log = this.agentLog.get(id) ?? (this.agentLog.set(id, []), this.agentLog.get(id)!);
    const s: AgentStep = { n: ++this.stepNo, label: clean(o.label), detail: clean(o.detail ?? ""), tool: o.tool && clean(o.tool), thread: o.thread, start: Date.now(), summary: "", out: [], via: "" };
    log.push(s); if (log.length > 200) log.splice(0, log.length - 200);
    const paint = () => { this.paintAgents(); this.paintAgentView(s); this.paintMcp(); this.paintDash(); };
    this.paintMark(); paint();
    return {
      output: t => { s.out.push(...clean(t).replace(/\n$/, "").split("\n")); if (s.out.length > 400) s.out.splice(0, s.out.length - 400); paint(); },
      done: (ok = true, summary = "", via = "", ms?: number) => { if (s.end !== undefined) return; s.end = Date.now(); if (typeof ms === "number") s.start = s.end - ms; s.ok = ok; s.summary = clean(summary); s.via = clean(via); paint(); this.paintMark(); },
    };
  }
  /** Has this agent run a step this launch? One that hasn't is ready, not working: it gets the quiet "can do" idle dot. */
  private ran(id: string) { return (this.agentLog.get(id)?.length ?? 0) > 0; }
  /** The sidebar's dot: the spinner while it works; green ● once it has worked and is idle; a quiet · (the "can do"
   *  idle dot) when it is ready but hasn't run yet, so it never reads as working; ○ down or missing; a faint · off. */
  agentDot(id: string, s = this.agentState(id)): TextChunk {
    return s === "working" ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : s === "idle" ? (this.ran(id) ? fg(theme.ok)("●") : fg(theme.dim)("·")) : s === "off" ? fg(theme.faint)("·") : fg(theme.kin)("○");
  }
  /** One row per agent: a dot and its name, then (only while it works) one dim line on what it's doing, cut to the
   *  sidebar's width. Its thread joins that line only when the whole line fits. Idle adds nothing; not installed, off or
   *  down add one short word. */
  private paintAgents() {
    if (!this.agentList) return;
    const w = Math.max(10, this.sideW - 4), cut = (x: string, n: number) => x.length > n ? x.slice(0, Math.max(0, n - 1)) + "…" : x;
    const lines: TextChunk[] = []; const map: (string | undefined)[] = [];
    const line = (id: string | undefined, chunks: TextChunk[]) => { if (map.length) lines.push(fg(theme.bg)("\n")); lines.push(...chunks); map.push(id); };
    if (!this.agents.length) line(undefined, [fg(theme.faint)(this.agentEmpty)]);
    for (const a of this.agents) {
      const st8 = this.agentState(a.id), sel = this.agentSel === a.id || this.aview?.id === a.id;
      const dot = this.agentDot(a.id, st8);
      const nc = sel ? theme.text : st8 === "working" || st8 === "idle" ? theme.soft : theme.dim, nm = cut(a.name, w - 2);
      const acct = a.account && nm.length + 3 + a.account.length <= w - 2 ? a.account : undefined; // only when it fits on the row
      line(a.id, [dot, fg(nc)(" "), fg(nc)(sel ? bold(nm) : nm), ...(acct ? [fg(theme.faint)(` · ${acct}`)] : [])]);
      if (st8 === "working") { const run = this.running(a.id), s = run[run.length - 1], room = w - 2;
        const task = `${s.label} ${s.detail}`.trim() + (run.length > 1 ? ` +${run.length - 1}` : ""), withThread = s.thread ? `${task} · ${s.thread}` : task;
        line(a.id, [fg(theme.dim)("  " + (withThread.length <= room ? withThread : cut(task, room)))]); }
      else if (st8 !== "idle") line(a.id, [fg(theme.faint)("  " + (st8 === "missing" ? "not installed" : st8 === "off" ? "off" : "down"))]);
    }
    this.agentLines = map; this.agentList.content = st(lines);
  }
  /** /agents: pick one to watch. */
  agentsMenu() {
    if (!this.agents.length) return this.toast(`No agents yet: they ${this.agentEmpty}`, 1800);
    this.choose("Watch an agent (read-only)", this.agents.map(a => { const s = this.agentState(a.id), run = this.running(a.id).at(-1);
      return { name: a.name, hint: s === "working" && run ? `working · ${run.label} ${run.detail}`.trim() : s === "missing" ? "not installed" : s === "idle" && !this.ran(a.id) ? "ready · hasn't run yet" : s, run: () => { this.openAgent(a.id); } }; }));
  }
  /** Open one agent's read-only view, by id or name (any case; "hermes" finds Hermes Agent). false when none matches. */
  openAgent(q: string): boolean {
    const k = q.trim().toLowerCase(); if (!k) return false;
    const a = this.agents.find(x => x.id.toLowerCase() === k || x.name.toLowerCase() === k) ?? this.agents.find(x => x.name.toLowerCase().startsWith(k) || x.id.toLowerCase().startsWith(k));
    if (!a) return false;
    if (this.pending || this.secretP) return false; // a question waiting on you comes first
    this.closeAgent(false); this.closeMcp(false); this.closeAccounts(false); this.closeDash(); this.closePalette(false); this.composer.close(); this.composer.blur();
    const box = new BoxRenderable(this.r, { position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 85, flexDirection: "column", backgroundColor: theme.bg, paddingLeft: 3, paddingRight: 3, paddingTop: 1 });
    const head = new TextRenderable(this.r, { content: "", height: 1 }), sub = new TextRenderable(this.r, { content: "", height: 1 });
    const feed = new ScrollBoxRenderable(this.r, { flexGrow: 1, stickyScroll: true, stickyStart: "bottom", backgroundColor: theme.bg, marginTop: 1,
      verticalScrollbarOptions: { trackOptions: { foregroundColor: theme.line, backgroundColor: theme.bg } } as any, contentOptions: { flexDirection: "column", paddingRight: 2 } });
    const foot = new TextRenderable(this.r, { content: "", height: 1, marginTop: 1 });
    foot.content = st(["esc back", "↑↓ scroll", "pgup/pgdn page"].flatMap((x, i) => { const [k, ...r] = x.split(" "); return [fg(theme.faint)(i ? "   " : ""), fg(theme.soft)(k), fg(theme.faint)(" " + r.join(" "))]; })
      .concat([fg(theme.faint)("      you only watch here: anything it does still asks Kin's Gate")]));
    for (const x of [head, sub, feed, foot]) box.add(x as any); this.r.root.add(box);
    this.aview = { id: a.id, box, head, sub, feed, rows: new Map() }; this.agentSel = a.id; this.paintAgentView(); this.paintAgents(); this.paintStatus(); return true;
  }
  closeAgent(refocus = true) { const v = this.aview; if (!v) return; this.aview = undefined; v.stop?.(); this.r.root.remove(v.box); v.box.destroyRecursively(); this.paintAgents(); if (refocus) setTimeout(() => this.composer.focus(), 0); this.paintStatus(); }
  /** The agent whose view is open (its id), if one is. */
  get agentOpen() { return this.aview?.id; }
  private agentKey(k: any, eat: () => void) {
    const v = this.aview!; eat(); // read-only: no key reaches the agent; these only move the view
    if (k.name === "escape" || k.name === "q") return this.closeAgent();
    if (k.ctrl && (k.name === "\\" || k.sequence === "\x1c")) { this.closeAgent(false); return this.openDash(); }
    if (k.name === "up" || k.name === "down") return v.feed.scrollBy(k.name === "up" ? -1 : 1);
    if (k.name === "pageup" || k.name === "pagedown") return v.feed.scrollBy((k.name === "pageup" ? -1 : 1) * Math.max(3, v.feed.height - 3));
  }
  /** Paint the open view: its header always, and one step (or all of them). */
  private paintAgentView(only?: AgentStep) {
    const v = this.aview; if (!v) return; const a = this.agents.find(x => x.id === v.id), name = a?.name ?? this.agentName(v.id), s8 = this.agentState(v.id);
    const log = this.agentLog.get(v.id) ?? [], run = this.running(v.id);
    v.head.content = st([fg(theme.kin)("◆ "), fg(theme.text)(bold(`watching ${name}`)), fg(theme.faint)(" · "), fg(theme.soft)("read-only"), fg(theme.faint)(" · "), fg(theme.soft)("Kin holds the keys")]);
    const now: TextChunk[] = s8 === "working" ? [fg(theme.warn)(`${SPIN[this.frame % SPIN.length]} working`), fg(theme.faint)(": "), fg(theme.soft)(`${run.at(-1)!.label} ${run.at(-1)!.detail}`.trimEnd()), fg(theme.faint)(run.at(-1)!.thread ? ` · in ${run.at(-1)!.thread}` : "")]
      : [fg(s8 === "idle" ? (this.ran(v.id) ? theme.ok : theme.dim) : s8 === "off" ? theme.faint : theme.kin)(s8 === "idle" ? (this.ran(v.id) ? "● idle" : "· ready, hasn't run yet") : s8 === "missing" ? "○ not installed" : s8 === "off" ? "· off" : "○ down"), ...(a?.why && s8 !== "idle" ? [fg(theme.faint)(` · ${a.why.slice(0, 90)}`)] : [])];
    v.sub.content = st([...now, fg(theme.faint)(`${a?.fence ? "   " + a.fence : ""}   ${log.length} step${log.length === 1 ? "" : "s"} this launch`)]);
    if (!log.length && !v.rows.size) { if (!v.feed.getChildren().length) v.feed.add(new TextRenderable(this.r, { content: st([fg(theme.faint)("Nothing yet this launch. Its steps show up here as Kin runs them.")]) })); }
    for (const s of only ? [only] : log) {
      if (!log.includes(s)) continue;
      let row = v.rows.get(s);
      if (!row) { if (!v.rows.size) for (const c of [...v.feed.getChildren()]) { v.feed.remove(c as any); (c as any).destroyRecursively?.(); }
        row = new TextRenderable(this.r, { content: "", wrapMode: "char", marginTop: v.rows.size ? 1 : 0 }); v.rows.set(s, row); v.feed.add(row); }
      const end = s.end ?? Date.now(), mark = s.end === undefined ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : s.ok ? fg(theme.ok)("✓") : fg(theme.kin)("✕");
      const meta = [s.thread ? `in ${s.thread}` : "", secs(end - s.start) || (s.end === undefined ? "" : "0.0s"), s.summary].filter(Boolean).join(" · ");
      const shown = s.out.length > 40 ? s.out.slice(-40) : s.out;
      row.content = st([fg(theme.faint)(`#${s.n} `.padEnd(5)), mark, fg(theme.soft)(" "), fg(theme.soft)(bold(s.label)), fg(theme.text)(" " + s.detail), fg(theme.faint)(meta ? "   " + meta : ""),
        ...(s.via ? [fg(theme.faint)("\n     " + s.via)] : s.end === undefined ? [fg(theme.faint)("\n     running · its output shows when it answers")] : []),
        ...(s.out.length > shown.length ? [fg(theme.faint)(`\n     … ${s.out.length - shown.length} earlier lines`)] : []),
        ...(shown.length ? [fg(theme.dim)("\n" + shown.map(l => "   │ " + l).join("\n"))] : [])]);
    }
    if (run.length && !v.stop) { let last = 0; v.stop = this.anim(() => { const f = Math.floor(Date.now() / 140); if (f !== last) { last = f; this.paintAgentView(); } }); }
    if (!run.length && v.stop) { v.stop(); v.stop = undefined; }
  }

  // ---------- /accounts: every agent's accounts, the active one marked; enter switches (a hot swap), a adds ----------
  /** What /accounts shows (from the caller's account store). Cleaned here; keys never reach this view, only masks. */
  setAccounts(v: AccountsView) {
    this.acData = { store: clean(v.store), agents: v.agents.map(a => ({ ...a, id: clean(a.id), name: clean(a.name), system: clean(a.system), route: clean(a.route), active: clean(a.active),
      accounts: a.accounts.map(x => ({ name: clean(x.name), provider: clean(x.provider), hint: clean(x.hint), host: clean(x.host) })) })) };
    if (this.acview) this.acview.at = Math.min(this.acview.at, Math.max(0, this.acRows().length - 1));
    this.paintAccounts();
  }
  /** The rows you can pick: each agent's System default, then its named accounts. */
  private acRows() { return this.acData.agents.flatMap(a => [{ agent: a.id, account: "system" }, ...a.accounts.map(x => ({ agent: a.id, account: x.name }))]); }
  get accountsOpen() { return !!this.acview; }
  /** The row under the cursor (agent and account), for tests and the add key. */
  get accountPick() { const v = this.acview; return v ? this.acRows()[v.at] : undefined; }
  openAccounts() {
    if (this.pending || this.secretP) return false;
    this.closeAccounts(false); this.closeMcp(false); this.closeAgent(false); this.closeDash(); this.closePalette(false); this.composer.close(); this.composer.blur();
    const box = new BoxRenderable(this.r, { position: "absolute", top: 2, left: "8%", width: "84%", zIndex: 95, flexDirection: "column",
      border: true, borderStyle: "rounded", borderColor: theme.lineHi, backgroundColor: theme.raised, paddingLeft: 2, paddingRight: 2, title: " Accounts ", titleColor: theme.text });
    const text = new TextRenderable(this.r, { content: "", bg: theme.raised } as any); box.add(text); this.r.root.add(box);
    // start on the active row of the first agent
    const first = this.acData.agents[0]; const at = first ? Math.max(0, this.acRows().findIndex(r => r.agent === first.id && r.account === first.active)) : 0;
    this.acview = { box, text, at }; this.paintAccounts(); this.paintStatus(); return true;
  }
  closeAccounts(refocus = true) { const v = this.acview; if (!v) return; this.acview = undefined; this.r.root.remove(v.box); v.box.destroyRecursively(); if (refocus) setTimeout(() => this.composer.focus(), 0); this.paintStatus(); }
  private accountsKey(k: any, eat: () => void) {
    const v = this.acview!, rows = this.acRows(), n = rows.length; eat();
    if (k.name === "escape" || k.name === "q") return this.closeAccounts();
    if (k.name === "up" || k.name === "down") { if (n) v.at = (v.at + (k.name === "up" ? n - 1 : 1)) % n; return this.paintAccounts(); }
    const row = rows[v.at]; if (!row) return;
    if (k.name === "return" || k.name === "enter") { this.h.onAccountUse?.(row.agent, row.account); return; }
    if (k.name === "a") { this.closeAccounts(false); this.h.onAccountAdd?.(row.agent); return; }
  }
  private paintAccounts() {
    const v = this.acview; if (!v) return; const d = this.acData, rows = this.acRows(), sel = rows[v.at];
    const W = Math.max(30, Math.floor(this.r.width * 0.84) - 6), cut = (x: string, n: number) => x.length > n ? x.slice(0, Math.max(0, n - 1)) + "…" : x;
    const out: TextChunk[] = []; const nl = () => out.push(fg(theme.raised)("\n"));
    out.push(fg(theme.soft)(cut(`keys stay with Kin (${d.store === "file (owner-only)" ? "an owner-only file in ~/.elakyn" : d.store}) · shown only as their last four characters`, W)));
    if (!d.agents.length) { nl(); nl(); out.push(fg(theme.dim)("No agents yet.")); }
    for (const a of d.agents) {
      nl(); nl(); out.push(fg(theme.text)(bold(cut(a.name, 30))), fg(theme.faint)(cut(`  ${a.route}`, Math.max(0, W - a.name.length))));
      const line = (account: string, label: string, rest: TextChunk[]) => {
        const on = sel?.agent === a.id && sel.account === account, active = a.active === account; nl();
        out.push(fg(on ? theme.kin : theme.raised)("▍ "), fg(active ? theme.ok : theme.faint)(active ? "● " : "○ "), fg(on ? theme.text : active ? theme.soft : theme.dim)(on ? bold(label.padEnd(18)) : label.padEnd(18)), ...rest);
      };
      line("system", "System default", [fg(theme.dim)(cut(a.system, Math.max(0, W - 22)))]);
      for (const x of a.accounts) line(x.name, cut(x.name, 18), [fg(theme.soft)(cut(x.provider, 14).padEnd(15)), fg(theme.dim)(x.hint.padEnd(10)), fg(theme.faint)(cut(x.host, Math.max(0, W - 49)))]);
    }
    nl(); nl(); out.push(fg(theme.faint)(cut("enter switches (its next request uses it) · a adds an account · or in a terminal: elakyn accounts", W)));
    v.text.content = st(out);
  }

  // ---------- /mcp: every MCP server Kin knows, its tools, and the route a call takes (read-only) ----------
  /** What /mcp shows. The caller words each route from the code that runs it; here it is only cleaned and painted. */
  setMcp(v: McpView) {
    const c = (x?: string) => x === undefined ? undefined : clean(x);
    this.mcpData = { source: clean(v.source), note: c(v.note), error: c(v.error), elsewhere: v.elsewhere?.map(x => ({ agent: clean(x.agent), names: x.names.map(clean) })),
      rows: v.rows.map(r => ({ ...r, name: clean(r.name), why: c(r.why), fix: c(r.fix), route: clean(r.route), command: c(r.command), tools: r.tools.map(x => ({ name: clean(x.name), about: c(x.about) })) })) };
    if (this.mview) this.mview.at = Math.min(this.mview.at, Math.max(0, this.mcpData.rows.length - 1));
    this.paintMcp();
  }
  get mcpRows() { return this.mcpData.rows.map(r => ({ ...r })); }
  /** The popup. ↑↓ picks a server, enter (or →) shows its tools, esc closes. Nothing here reaches a server. */
  openMcp() {
    if (this.pending || this.secretP) return false;
    this.closeMcp(false); this.closeAccounts(false); this.closeAgent(false); this.closeDash(); this.closePalette(false); this.composer.close(); this.composer.blur();
    const box = new BoxRenderable(this.r, { position: "absolute", top: 2, left: "8%", width: "84%", zIndex: 95, flexDirection: "column",
      border: true, borderStyle: "rounded", borderColor: theme.lineHi, backgroundColor: theme.raised, paddingLeft: 2, paddingRight: 2, title: " MCP servers ", titleColor: theme.text });
    const text = new TextRenderable(this.r, { content: "", bg: theme.raised } as any); box.add(text); this.r.root.add(box);
    this.mview = { box, text, at: 0, open: new Set() }; this.paintMcp(); this.paintStatus(); return true;
  }
  closeMcp(refocus = true) { const v = this.mview; if (!v) return; this.mview = undefined; this.r.root.remove(v.box); v.box.destroyRecursively(); if (refocus) setTimeout(() => this.composer.focus(), 0); this.paintStatus(); }
  get mcpOpen() { return !!this.mview; }
  private mcpKey(k: any, eat: () => void) {
    const v = this.mview!, n = this.mcpData.rows.length; eat();
    if (k.name === "escape" || k.name === "q") return this.closeMcp();
    if (k.name === "up" || k.name === "down") { if (n) v.at = (v.at + (k.name === "up" ? n - 1 : 1)) % n; return this.paintMcp(); }
    const row = this.mcpData.rows[v.at]; if (!row) return;
    if (k.name === "return" || k.name === "enter" || k.name === "space" || k.name === "right" || k.name === "left") {
      if (k.name === "left" || (v.open.has(row.id) && k.name !== "right")) v.open.delete(row.id); else v.open.add(row.id); this.paintMcp(); }
  }
  private paintMcp() {
    const v = this.mview; if (!v) return; const d = this.mcpData;
    const W = Math.max(30, Math.floor(this.r.width * 0.84) - 6), cut = (x: string, n: number) => x.length > n ? x.slice(0, Math.max(0, n - 1)) + "…" : x;
    const out: TextChunk[] = []; const nl = () => out.push(fg(theme.raised)("\n"));
    out.push(fg(theme.soft)(cut(`from ${d.source} · read-only`, W)));
    if (d.note) { nl(); out.push(fg(theme.dim)(cut(d.note, W))); }
    if (d.error) { nl(); out.push(fg(theme.kin)(cut(d.error, W))); }
    nl();
    if (!d.rows.length) { nl(); out.push(fg(theme.dim)(cut(d.error ? "No servers from it can start until it's fixed." : `No MCP servers yet. Add one to ${d.source}.`, W))); }
    d.rows.forEach((r, i) => {
      const on = i === v.at, open = v.open.has(r.id), run = this.running(r.id), call = run.at(-1);
      const dot = call ? fg(theme.warn)(SPIN[this.frame % SPIN.length]) : r.state === "up" ? fg(theme.ok)("●") : r.state === "down" ? fg(theme.kin)("○") : fg(theme.faint)("·");
      const n = r.tools.length, count = r.state === "up" ? `${n} tool${n === 1 ? "" : "s"}` : "";
      nl(); out.push(fg(on ? theme.kin : theme.raised)("▍ "), dot, fg(theme.soft)(" "), fg(on ? theme.text : theme.soft)(on ? bold(cut(r.name, 24)) : cut(r.name, 24)),
        fg(theme.faint)("  "), fg(r.state === "up" ? theme.ok : r.state === "down" ? theme.kin : theme.dim)(r.state), fg(theme.faint)(count ? "  ·  " + count : ""),
        fg(theme.faint)(n && r.state === "up" ? (open ? "  ▾" : "  ▸") : ""));
      // the route wraps at its " · " joints rather than losing its end (the Gate is the part that matters most)
      const route: string[] = []; for (const part of r.route.split(" · ")) { const last = route.length - 1;
        if (last >= 0 && route[last].length + 3 + part.length <= W - 4) route[last] += " · " + part; else route.push(part); }
      route.forEach((x, j) => { nl(); out.push(fg(theme.dim)((j ? "      · " : "    ") + cut(x, W - (j ? 8 : 4)))); });
      if (call) { const name = call.tool ? (call.tool.startsWith(r.name + "_") ? call.tool.slice(r.name.length + 1) : call.tool) : call.label;
        nl(); out.push(fg(theme.warn)("    " + cut(`calling ${name}${call.thread ? " · " + call.thread : ""}`, W - 4))); }
      if (r.state !== "up" && (r.why || r.fix)) { nl(); out.push(fg(theme.faint)("    "), fg(theme.dim)(cut([r.why, r.fix].filter(Boolean).join(" · "), W - 4))); }
      if (open) {
        if (r.command) { nl(); out.push(fg(theme.dim)("    " + cut(`runs ${r.command} (its arguments and env stay hidden)`, W - 4))); }
        const shown = r.tools.slice(0, 14), nw = Math.min(28, Math.max(0, ...shown.map(x => x.name.length)) + 2);
        for (const x of shown) { nl(); out.push(fg(theme.faint)("    · "), fg(theme.soft)(cut(x.name, nw - 1).padEnd(nw)), fg(theme.dim)(cut(x.about ?? "", Math.max(0, W - 6 - nw)))); }
        if (r.tools.length > shown.length) { nl(); out.push(fg(theme.faint)(`      … ${r.tools.length - shown.length} more`)); }
        if (!r.tools.length) { nl(); out.push(fg(theme.faint)("    no tools yet: they show once it's up")); }
      }
      if (i < d.rows.length - 1) nl();
    });
    for (const e of d.elsewhere ?? []) { nl(); nl(); out.push(fg(theme.dim)(cut(`${e.agent}'s own config lists ${e.names.join(", ")}. Kin doesn't use those.`, W))); }
    nl(); nl(); out.push(...["↑↓ pick", "enter tools", "esc close"].flatMap((x, i) => { const [k, ...r] = x.split(" "); return [fg(theme.faint)(i ? "   " : ""), fg(theme.soft)(k), fg(theme.faint)(" " + r.join(" "))]; }));
    v.text.content = st(out);
  }

  // ---------- input ----------
  private submit(text: string) {
    if (!text.trim() || this.pending) return;
    this.composer.pulse((k, on) => this.tween(300, x => on(x)));
    this.send(text, this.active);
  }
  /** Send to any thread: runs now if that thread is free, otherwise queues behind its current turn. Threads run side by side. */
  send(text: string, thread = this.active) {
    if (!text.trim()) return; this.ensure(thread);
    if (this.busyT.has(thread)) { let q = this.queues.get(thread); if (!q) this.queues.set(thread, q = []); q.push(text); this.paintQueue(); this.paintStatus(); return; }
    void this.run(text, thread);
  }
  private async run(text: string, thread: string) {
    this.busyT.add(thread); this.paintStatus(); this.paintMark(); this.paintThreads(); this.paintDash();
    try { await this.h.onSubmit(text, thread, mentionsIn(text)); }
    finally { if (this.dead) return; this.busyT.delete(thread); this.labels.delete(thread); if (thread === this.active) { this.busyLabel = ""; this.composer.busy = false; }
      this.paintMark(); this.paintThreads(); this.paintDash();
      const next = this.queues.get(thread)?.shift(); this.paintQueue(); this.paintStatus(); if (next !== undefined) void this.run(next, thread); }
  }
  private paintQueue() {
    this.queueLine.visible = this.queue.length > 0;
    const first = this.queue[0]?.split("\n")[0] ?? "";
    this.queueLine.content = st([fg(theme.warn)("↳ queued "), fg(theme.soft)(first.length > 60 ? first.slice(0, 59) + "…" : first),
      fg(theme.faint)(this.queue.length > 1 ? `  +${this.queue.length - 1} more` : ""), fg(theme.faint)("   sends when she's done")]);
  }
  get queued() { return [...this.queue]; }
  /** esc while she's talking: stop the stream now, keep what she said. */
  interrupt() {
    if (!this.inflight && !this.live) return false;
    this.h.onInterrupt?.(this.active); this.live?.stop(); this.toast("Stopped", 1200); return true;
  }
  private key(k: any) {
    const eat = () => k.preventDefault?.();
    if (this.secretP) { eat(); const p = this.secretP;
      if (k.name === "escape") return this.endSecret(undefined);
      if (k.name === "return" || k.name === "enter") { const v = p.buf; return this.endSecret(v.trim() ? v : undefined); }
      if (k.name === "backspace") { p.buf = [...p.buf].slice(0, -1).join(""); return this.paintSecret(); }
      if (k.ctrl && k.name === "u") { p.buf = ""; return this.paintSecret(); }
      const ch = k.sequence ?? ""; if (!k.ctrl && !k.meta && ch && !/[\x00-\x1f\x7f]/.test(ch)) { p.buf += ch; this.paintSecret(); } return; }
    if (this.dash) return this.dashKey(k, eat);
    if (this.aview) return this.agentKey(k, eat);
    if (this.mview) return this.mcpKey(k, eat);
    if (this.acview) return this.accountsKey(k, eat);
    if (this.pending) {
      const p = this.pending; eat();
      if (k.name === "left") { p.pick = (p.pick + 2) % 3; this.paintButtons(); return; }
      if (k.name === "right" || k.name === "tab") { p.pick = (p.pick + 1) % 3; this.paintButtons(); return; }
      if (k.name === "return" || k.name === "enter") return this.answer(ANSWERS[p.pick].a);
      if (k.ctrl && k.name === "o") return this.toggleDetail();
      const a = ({ o: "once", y: "once", a: "always", d: "deny", n: "deny", escape: "deny" } as Record<string, Answer>)[k.name]; if (a) this.answer(a); return;
    }
    if (this.pick) {
      const p = this.pick;
      if (k.name === "escape") { eat(); this.closePalette(); }
      else if (k.name === "up" || (k.ctrl && k.name === "p")) { eat(); p.at = (p.at + p.shown.length - 1) % Math.max(1, p.shown.length); this.paintPicker(); }
      else if (k.name === "down" || (k.ctrl && k.name === "n")) { eat(); p.at = (p.at + 1) % Math.max(1, p.shown.length); this.paintPicker(); }
      return;
    }
    if (this.composer.menuOpen && this.composer.key(k)) return eat();
    if (k.ctrl && k.name === "p") { eat(); return this.palette(); }
    if (k.ctrl && k.name === "r") { eat(); return this.resume(); }
    if (k.ctrl && (k.name === "\\" || k.sequence === "\x1c")) { eat(); return this.openDash(); }
    if (k.ctrl && k.name === "b") { eat(); return this.toggleSidebar(); }
    if (k.ctrl && k.name === "o") { eat(); return this.toggleDetail(); }
    if (k.ctrl && k.name === "t") { eat(); return this.togglePlan(); }
    if (k.name === "pageup" || k.name === "pagedown") { eat(); const f = this.feed(this.active); f.scrollBy((k.name === "pageup" ? -1 : 1) * Math.max(3, f.height - 3)); return; }
    if (k.name === "escape" && this.live && this.interrupt()) return eat();
    if (this.composer.key(k)) return eat();
  }

  // ---------- chrome ----------
  busy(label?: string, thread = this.active) {
    if (label) this.labels.set(thread, label); else this.labels.delete(thread);
    if (thread !== this.active) { this.paintMark(); this.paintThreads(); this.paintDash(); return; }
    this.busyLabel = label ?? ""; this.composer.busy = !!label; this.paintMark();
    if (label && !this.busyAnim) this.busyAnim = this.anim(() => { this.spin = Math.floor(Date.now() / 140) % 6; this.paintStatus(); });
    if (!label && this.busyAnim) { this.busyAnim(); this.busyAnim = undefined; }
    this.paintStatus();
  }
  setStatus(s: Partial<Status>) {
    this.st = { ...this.st, ...s }; const working = this.st.idle !== "awake"; this.paintMark();
    if (working && !this.logoAnim) this.logoAnim = this.anim(() => this.paintLogo(1 - 0.75 * breath(2600)));
    if (!working && this.logoAnim) { this.logoAnim(); this.logoAnim = undefined; this.paintLogo(1); }
    this.paintStatus();
  }
  /** The sidebar's short ability summary. Empty means her tools haven't been checked yet (they start on first use). */
  setAbilities(rows: AbilityDot[]) {
    const col = { ok: theme.ok, warn: theme.warn, down: theme.kin, idle: theme.faint }, dot = { ok: "●", warn: "◐", down: "○", idle: "·" };
    this.abilityList.content = rows.length
      ? st(rows.flatMap((s, i) => [...(i ? [fg(theme.text)("\n")] : []), fg(col[s.state])(dot[s.state] + " "), fg(s.state === "ok" ? theme.soft : theme.faint)(s.name)]))
      : t`${fg(theme.faint)("not checked yet")}`;
  }
  private hints(): string {
    if (this.dash) return "esc close";
    if (this.aview) return "esc back · ↑↓ scroll";
    if (this.mview) return "↑↓ pick · enter tools · esc close";
    if (this.acview) return "↑↓ pick · enter use · a add · esc close";
    if (this.homeBox) return "";
    if (this.secretP) return "enter save · esc cancel";
    if (this.pending) return "←/→ choose · enter confirm · o a d";
    if (this.pick) return "↑↓ move · enter run · esc close";
    if (this.composer.menuOpen) return `↑↓ pick · tab complete · enter ${this.composer.menuEnter ?? "run"} · esc close`;
    if (this.busyLabel || this.inflight) return "esc stop · enter queues";
    if (this.composer.lines > 1) return `${this.composer.lines} lines · enter send · ctrl+j new line`;
    return "/ commands · @ files · ctrl+p palette";
  }
  private paintStatus() {
    if (!this.footL) return;
    const s = this.st, live: TextChunk[] = this.busyLabel ? [...this.mini(), ...this.shimmer(this.busyLabel)]
      : [fg(s.idle === "awake" ? theme.ok : theme.dim)(`● ${s.idle}`)];
    this.footL.content = st([...live, fg(theme.faint)(`   ${s.memory} memories · ${s.grants} grants`), ...(this.queue.length ? [fg(theme.warn)(`   ${this.queue.length} queued`)] : [])]);
    const keys = this.hints().split(" · ");
    this.footR.content = st(keys.flatMap((x, i) => { const [k, ...rest] = x.split(" "); return [...(i ? [fg(theme.faint)("  ")] : []), fg(theme.soft)(k), fg(theme.faint)(rest.length ? " " + rest.join(" ") : "")]; }));
    this.modelPill.content = t`${fg(theme.faint)("◇ ")}${fg(theme.soft)(s.model)}`;
  }
  get waitingOnYou() { return !!this.pending; }
  /** The thread on screen. */
  get current() { return this.active; }
  private dead = false;
  stop() { this.dead = true; for (const s of this.homeStops) s(); this.homeStops = []; if (this.clock) clearInterval(this.clock); this.clock = undefined; this.anims.clear(); }
}
