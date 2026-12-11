// The terminal app itself. main.ts loads this only when you open Kin, so the shell commands (--version, doctor, setup,
// update…) never touch OpenTUI's native library.
// (ELAKYN_BASE_URL / ELAKYN_MODEL / ELAKYN_API_KEY pick the model; ELAKYN_MODELS="a,b,c" seeds the model list)
import { createCliRenderer } from "@opentui/core"; import { join, relative, resolve } from "node:path"; import { readdirSync, readFileSync, statSync } from "node:fs";
import { App, type Slash } from "./app.ts"; import { applyTheme, palettes, theme } from "./theme.ts"; import { writeFileSync, mkdirSync } from "node:fs";
import { DiskCore, defaultHome, Goals, GOAL_MAX_TURNS, parseGoal, describeGoal, driveGoal, ModelLoop, Gate, wake, Idle, dreamJob, SkillStore, reflectJob, Pool, poolJob, poolList, loadProfiles, profileOf, tidyJob, prepJob, SessionStore, Rewind, ago, type Msg,
  Accounts, Catalog, defaultKeyring, clean, hasSecret, redactSecrets, modeFrom, describeSandbox, detectSandbox, MODES, type SandboxMode,
  WebAccess, WEB_PROVIDERS, loadWebChoice, saveWebChoice, webKeyId, checkSecret, TrustStore, brainAdvice, isNetworkError, keyRelay } from "../../kin/src/index.ts";
import { Body, kinTurn, showStatus, trustQuestion, stepThread, toolLabel, toolSummary } from "./body.ts"; import { stepVia, type OrganStep } from "../../kin/src/index.ts"; import type { AgentStepHandle } from "./app.ts"; import { SLASH } from "./commands.ts";
import { realpathSync } from "node:fs";
import { SHORT, VERSION } from "./version.ts"; import { spoolAgents, accountsView as accountsViewOf } from "./cli/accounts.ts"; import { latest, newer } from "./cli/latest.ts";

const argv = process.argv.slice(2);
const sessions = new SessionStore(process.cwd());
const rewind = new Rewind(process.cwd(), defaultHome()); // a snapshot before each turn, so /rewind can undo one
// --unsafe: for this launch only, her tools may start where no OS sandbox exists (fence-first otherwise refuses them)
const unsafe = argv.includes("--unsafe");

const flag = (...n: string[]) => argv.findIndex(a => n.includes(a));
const wantContinue = flag("-c", "--continue") >= 0, ri = flag("-r", "--resume"), wantDash = argv[0] === "dashboard";
const resumeArg = ri >= 0 && argv[ri + 1] && !argv[ri + 1].startsWith("-") ? argv[ri + 1] : ri >= 0 ? "" : undefined;

// theme: ELAKYN_THEME wins, then the one saved with /theme, then ink
const prefsPath = join(defaultHome(), "tui.json"); let prefs: { theme?: string; sandbox?: string; pins?: Record<string, string[]> } = {};
try { prefs = JSON.parse(readFileSync(prefsPath, "utf8")); } catch {}
if (!process.env.ELAKYN_THEME && prefs.theme) applyTheme(prefs.theme);
const saveTheme = (n: string) => { try { mkdirSync(defaultHome(), { recursive: true }); prefs = { ...prefs, theme: n }; writeFileSync(prefsPath, JSON.stringify(prefs, null, 2)); } catch {} };
const r = await createCliRenderer({ exitOnCtrlC: true, useMouse: true, targetFps: 60 } as any);
const core = new DiskCore(process.cwd()); const skills = new SkillStore(defaultHome());
let app!: App;
// the gate's question in plain words: what she wants to do on top, the exact effect underneath
const plain = (e: any) => e.t === "read" ? `read ${relative(process.cwd(), e.path) || e.path}` : e.t === "write" ? `change ${relative(process.cwd(), e.path) || e.path}`
  : e.t === "trust" ? `trust ${e.dir}` : e.t === "exec" ? `run ${e.cmd}` : e.t === "network" ? `reach ${e.url}` : e.t === "spend" ? `spend $${(e.cents / 100).toFixed(2)}` : e.t === "send" ? `send to ${e.to}` : JSON.stringify(e);
const reason = (why: string) => ({ "outside workspace": "That's outside this workspace, so I'm asking first.", "network access": "That uses the network, so I'm asking first.",
  "runs a command": sandboxMode !== "off" && detectSandbox().backend !== "none" ? `It runs a command, fenced by the ${sandboxMode} sandbox.` : "It runs a command on your machine.", "spends money": "It spends money.", "speaks for you": "It speaks for you.",
  "untrusted folder": "This folder isn't trusted yet.", "may hold secrets": "That file may hold secrets, so I'm asking first.", "changes what runs automatically": "That file decides what runs on its own (hooks, tools, configs), so I'm asking first." } as Record<string, string>)[why] ?? why;
const project = (() => { try { return realpathSync(process.cwd()); } catch { return process.cwd(); } })();
// folder trust is the Gate's too: before her tools start in a folder you haven't trusted, the card asks once
const trustAsk = (e: { dir: string }, why: string) => { const q = trustQuestion(e.dir, why, sandboxMode, detectSandbox().backend); return app.ask(q.what, q.why, { mark: q.mark }); };
const trust = new TrustStore(defaultHome()); // "always" answers live in Kin's own ~/.elakyn/trusted.json, never in an organ's state
const gate = new Gate(core, { ask: (e, why, x) => e.t === "trust" ? trustAsk(e, why) : app.ask(plain(e), `I'd like to ${plain(e)}. ${reason(why)}`, x?.preview ? { diff: { path: x.preview.path, patch: { before: x.preview.before, after: x.preview.after } } } : {}) }, join(defaultHome(), "grants.json"), { project, trust }); // grants stay with this project
// the OS fence her tools run in: workspace (default), read-only, strict, or off. Env wins for one launch; /sandbox saves it.
let sandboxMode: SandboxMode = (() => { try { return modeFrom(process.env.ELAKYN_SANDBOX ?? prefs.sandbox); } catch { return "workspace"; } })();
const saveSandbox = (m: SandboxMode) => { try { mkdirSync(defaultHome(), { recursive: true }); prefs = { ...prefs, sandbox: m }; writeFileSync(prefsPath, JSON.stringify(prefs, null, 2)); } catch {} };
const loop = new ModelLoop(core, gate, () => skills.activeSkills()); const pool = new Pool(join(defaultHome(), "pool.jsonl")); loop.setPool(pool);
const keyring = defaultKeyring(defaultHome());
const accounts = new Accounts({ home: defaultHome(), keyring, journal: (k, b) => core.journal(k, b), agents: spoolAgents(),
  allow: url => gate.check({ t: "network", url }, { quiet: true }) }); // listing models never prompts; it falls back to the catalog
loop.setRouter(ref => accounts.route(ref)); if (accounts.defaultModel) loop.setModel(accounts.defaultModel); const histories = new Map<string, Msg[]>(); const hist = (t: string) => histories.get(t) ?? (histories.set(t, []), histories.get(t)!);
// her hands: the organs (Hermes's file, search and shell tools for now), started on first use. ELAKYN_TOOLS=off answers without them.
const body = new Body({ core, gate, cwd: process.cwd(), home: defaultHome(), keyring, sandbox: () => sandboxMode, unsafe,
  helpers: { pool, route: ref => accounts.route(ref), keys: { relay: keyRelay((k, b) => core.journal(k, b)), source: (ag, p) => accounts.keySource(ag, p) }, own: () => loadProfiles(join(defaultHome(), "models.json"))[loop.modelName] ?? profileOf(loop.modelName, { local: /^(ollama|lmstudio|llamacpp)\//.test(loop.modelName) }) } }); let toldWeaker = false;
// off for this launch (ELAKYN_TOOLS=off), or because you chose in setup not to let her drive Hermes Agent's tools
const toolsOff = () => process.env.ELAKYN_TOOLS === "off" ? "tools are off for this launch (ELAKYN_TOOLS=off)"
  : prefs.control?.hermes === false ? "tools are off: you chose in setup not to let me use Hermes Agent's tools" : undefined;
body.why = toolsOff();
// the sidebar's agents: each step an organ starts turns its row to working (with what and in which thread) until it ends
const watching = new Map<number, AgentStepHandle>();
body.onStep = (e: OrganStep) => {
  if (e.kind === "start") { const { label, detail } = toolLabel(e.tool, e.args); watching.set(e.id, app.agentStep(e.organ, { label, detail: redactSecrets(detail), tool: e.tool, thread: stepThread.get(e.tag as object) })); return; }
  const h = watching.get(e.id); watching.delete(e.id); if (!h) return;
  const v = toolSummary(e.tool, { ok: e.ok, text: e.text, entry: e.entry }); if (v.output) h.output(v.output);
  h.done(v.ok, e.broke ? "stopped mid-call" : v.summary, stepVia(e.entry), e.ms); if (e.broke) showAbilities();
};
let lastTalk = Date.now(), last: { prompt: string; output: string } | null = null; const stoppers = new Map<string, AbortController>();
// each thread is a saved session; the session is created on the first thing you say in it
const sessionOf = new Map<string, string>();
const sid = (thread: string) => sessionOf.get(thread) ?? (sessionOf.set(thread, sessions.create(thread)), sessionOf.get(thread)!);
const record = (thread: string, m: Msg) => { const id = sid(thread); sessions.append(id, m); const info = sessions.info(id); if (info && m.role === "user") app.setTitle(thread, info.title); };
function bringBack(id: string) {
  const s = sessions.load(id); if (!s) return app.toast("That session is gone", 1500);
  const open = [...sessionOf].find(([, v]) => v === id); if (open) return app.thread(open[0]);
  let name = s.thread || "resumed"; for (let i = 2; app.threads.includes(name); i++) name = `${s.thread}-${i}`;
  sessionOf.set(name, id); histories.set(name, [...s.messages]); app.restore(name, s.messages, s.title); core.journal("session.resume", { id, thread: name });
}
const refresh = () => app.setStatus({ model: loop.modelName, grants: gate.list().length, memory: core.count() });

// @ mentions: a shallow, cached walk of the working folder (skips dependencies and dot-folders)
let fileCache: string[] | null = null;
function files(): string[] {
  if (fileCache) return fileCache; const out: string[] = [];
  const walk = (dir: string, depth: number) => { if (depth > 5 || out.length > 4000) return;
    for (const n of readdirSync(dir, { withFileTypes: true })) { if (n.name.startsWith(".") || n.name === "node_modules" || n.name === "target" || n.name === "dist") continue;
      const p = join(dir, n.name); if (n.isDirectory()) walk(p, depth + 1); else out.push(relative(process.cwd(), p)); } };
  try { walk(process.cwd(), 0); } catch {} return (fileCache = out);
}
// a mentioned file goes to the model as context, through the gate like any other read
async function attach(mentions: string[]): Promise<string> {
  let ctx = "";
  for (const m of mentions) { const [path, range] = m.split("#");
    try { if (!statSync(path).isFile() || !(await gate.check({ t: "read", path: resolve(path) }))) continue;
      let lines = readFileSync(path, "utf8").split("\n"); const [a, b] = (range ?? "").split("-").map(Number);
      if (a) lines = lines.slice(a - 1, b || a); ctx += `\n\n<file path="${m}">\n${lines.join("\n").slice(0, 20_000)}\n</file>`; } catch {} }
  return ctx;
}

const slash: Slash[] = SLASH;
app = new App(r, {
  files, onThread: t => core.journal("thread.open", { thread: t }),
  onInterrupt: th => { if (goalRunning.has(th)) goalStop(th, "you pressed esc"); stoppers.get(th)?.abort(); },
  sessions: () => sessions.list().map(s => ({ id: s.id, title: s.title, age: ago(s.updated), turns: s.turns, thread: s.thread })),
  onResume: id => bringBack(id),
  onAccountUse: (agent, account) => useAccount(agent, account), onAccountAdd: agent => { void addAccountHere(agent); },
  onPin: () => { try { mkdirSync(defaultHome(), { recursive: true }); prefs = { ...prefs, pins: { ...(prefs.pins ?? {}), [process.cwd()]: app.pinned } }; writeFileSync(prefsPath, JSON.stringify(prefs, null, 2), { mode: 0o600 }); } catch {} },
  onModel: m => { loop.setModel(m); try { if (m.includes("/")) accounts.setDefault(m); } catch (e: any) { app.say("note", e.message); } refresh(); },
  async onSubmit(said, thread, mentions) {
    let keyNote = false; if (hasSecret(said)) { said = redactSecrets(said); keyNote = true; } // a pasted key never reaches the screen, model, session or memory
    const [cmd, ...rest] = said.split(" "), arg = rest.join(" ").trim();
    app.say("you", said, thread);
    if (keyNote) app.say("note", "That looked like a key, so I kept it out of the model, this session and memory. Use /connect to store keys safely.", thread);
    if (cmd === "/quit") return quit();
    if (cmd === "/theme") { const n = arg in palettes ? arg : theme.name === "ink" ? "loom" : "ink"; saveTheme(n); app.say("note", `Saved ${n}. It takes over next launch, so every surface switches together.`); return; }
    if (cmd === "/connect") return connect(arg);
    if (cmd === "/models") return pickModel();
    if (cmd === "/disconnect") { const [p, l] = arg.split(/\s+/); app.say("note", p && accounts.logout(p, l) ? `Removed ${p}${l ? " " + l : ""}. Its key is gone from ${accounts.store}.` : "No saved account matches."); return refreshModels(); }
    if (cmd === "/model") { if (arg) app.useModel(arg); else app.palette("model "); return; }
    if ((cmd === "/new" || cmd === "/thread") && arg) return app.thread(arg.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    if (cmd === "/resume") return app.resume();
    if (cmd === "/dashboard" || cmd === "/sessions") return app.openDash();
    if (cmd === "/agents" || (cmd === "/agent" && !arg)) return app.agentsMenu();
    if (cmd === "/mcp") return openMcp();
    if (cmd === "/accounts" || cmd === "/account") return openAccounts();
    if (cmd === "/agent") { if (!app.openAgent(arg)) app.say("note", `No agent called ${arg}. /agents lists them.`, thread); return; }
    if (cmd === "/rename" && arg) { sessions.rename(sid(thread), arg); app.setTitle(thread, arg); app.say("note", `Renamed to “${arg}”.`); return; }
    if (cmd === "/fork") { // a peer thread that starts from a copy of this talk; her memory stays one
      if (!histories.get(thread)?.length) { app.say("note", "Nothing to fork yet."); return; }
      let name = (arg || `${thread}-fork`).toLowerCase().replace(/[^a-z0-9]+/g, "-"); for (let i = 2; app.threads.includes(name); i++) name = `${thread}-fork-${i}`;
      const nid = sessions.fork(sid(thread), name)!; sessionOf.set(name, nid); const s = sessions.load(nid)!; histories.set(name, [...s.messages]);
      app.restore(name, s.messages, s.title); app.say("note", `Forked from ${thread}. Same memory, separate talk.`); return; }
    if (cmd === "/rewind") return rewindCmd(arg, thread);
    if (cmd === "/update") { void updateCmd(); return; }
    if (cmd === "/goal") { void goalCmd(arg, thread); return; }
    if (cmd === "/status") return status(arg === "details" || arg === "-d" || arg === "--details", thread);
    if (cmd === "/sandbox") return sandbox(arg);
    if (cmd === "/web") return web(arg);
    if (cmd === "/grants") { app.say("note", gate.list().join("\n") || "No standing grants."); return; }
    if (cmd === "/revoke") { gate.revoke(); app.say("note", "All grants revoked. /trust revoke also forgets this folder's trust."); return refresh(); }
    if (cmd === "/trust") return trustCmd(arg);
    if (cmd === "/pool") { app.say("note", poolList(pool).join("\n") || "The pool is empty. It fills as helpers work."); return; }
    if (cmd === "/skills") { app.say("note", `active: ${skills.active.map(s => s.name).join(", ") || "none"}\nwaiting: ${skills.pending.map(s => s.name).join(", ") || "none"}`); return; }
    if (cmd === "/adopt" || cmd === "/reject") {
      const ok = cmd === "/adopt" ? skills.adopt(arg) : skills.reject(arg); core.journal("decision.settled", { id: `skill:${arg}`, answer: cmd.slice(1) });
      app.say("note", ok ? `Done: ${cmd.slice(1)} ${arg}.` : "No skill by that name."); return;
    }
    if (cmd === "/wrong" && last) { core.journal("task.end", { id: `t${Date.now()}`, ...last, ok: false, expect: { kind: "includes", value: arg }, feedback: arg }); app.say("kin", "Noted. I'll practise that one while you're away.").done(); return; }
    // a running goal doesn't stop for you: what you say joins it, and she takes it in on her next step and keeps going
    if (goalRunning.has(thread) && goals.note(sid(thread), said + (await attach(mentions)))) {
      (goalInbox.get(thread) ?? goalInbox.set(thread, []).get(thread)!).push(said); core.journal("goal.note", { thread });
      app.say("note", "Added to the goal. I'll take it in on my next step and keep going. /goal pause stops.", thread); return; }
    await converse(thread, said, mentions);
  },
});
/** What she says when a model call fails: what happened, then the fix for that kind of failure (no key, a refused key,
 *  quota or plan, not reachable), never a generic "set ELAKYN_BASE_URL". */
function modelTrouble(e: any): string {
  let b: { provider?: string; base?: string } = {}; try { const x = loop.brain(); b = { provider: x.provider, base: x.base }; } catch {}
  const what = isNetworkError(e) ? `I couldn't reach the model${b.base ? ` at ${hostOf(b.base)}` : ""}` : `I couldn't get an answer from the model (${redactSecrets(String(e?.message ?? e))})`;
  return `${what}. ${brainAdvice(e, b)}`;
}
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return u; } };
// ---- one turn of talk, yours or a goal's continuation ----
async function converse(thread: string, said: string, mentions: string[] = []): Promise<string | undefined> {
  const history = hist(thread); core.journal("user.said", { said, thread, mentions }); lastTalk = Date.now(); idle.reset(); app.setStatus({ idle: "awake" });
  // before her tools can touch anything this turn, snapshot the project (cheap: unchanged files aren't read again)
  if (!body.why) { try { rewind.snapshot(sid(thread), history.filter(m => m.role === "user").length, said); } catch (e: any) { core.journal("rewind.snapshot-failed", { error: String(e?.message ?? e) }); } }
  history.push({ role: "user", content: said + (await attach(mentions)) }); record(thread, { role: "user", content: said });
  // threads run side by side: each has its own stop button, and replies land in their own thread even if you switch away
  const stop = new AbortController(); stoppers.set(thread, stop); app.busy("thinking", thread);
  let reply: string | undefined;
  try {
    if (!body.registry && !body.why) { app.busy("getting my tools ready", thread); await body.start(); showAbilities(); }
    if (body.why && !toldWeaker) { toldWeaker = true; app.say("note", `I'll answer without tools: ${body.plain} /status shows what's working.`, thread); }
    let notes = "";
    if (body.ready) reply = await kinTurn({ app, thread, loop, registry: body.registry!, history, signal: stop.signal, said, routeJob: text => body.routeJob(text, stop.signal), keep: n => { notes = n; } });
    else { const out = app.say("kin", "", thread); try { reply = await loop.stream(history, t => { app.busy("writing", thread); out.append(t); }, stop.signal); } finally { out.done(); } }
    // the model's history keeps what her tools did (so the next turn needn't ask again); the saved thread keeps her words
    history.push({ role: "assistant", content: notes ? `${reply}\n\n${notes}` : reply }); record(thread, { role: "assistant", content: reply }); last = { prompt: said, output: reply };
  } catch (e: any) { if (!stop.signal.aborted) app.say("kin", modelTrouble(e), thread).done(); }
  finally { stoppers.delete(thread); app.busy(undefined, thread); refresh(); showAbilities(); }
  return reply;
}

// ---- /rewind: put the project and the talk back to before a turn (a snapshot each turn; never git) ----
function rewindCmd(arg: string, thread: string) {
  if (stoppers.has(thread) || goalRunning.has(thread)) { app.say("note", "I'm still working in this thread. Stop me first, then rewind.", thread); return; }
  const id = sessionOf.get(thread), turns = id ? rewind.turns(id) : [];
  const show = (r: { written: string[]; removed: string[] }) => [r.written.length && `${r.written.length} file${r.written.length > 1 ? "s" : ""} restored`, r.removed.length && `${r.removed.length} removed`].filter(Boolean).join(", ") || "no files changed";
  const reload = () => { const s = sessions.load(id!)!; histories.set(thread, [...s.messages]); app.reload(thread, s.messages, s.turns ? s.title : undefined); };
  if (!id || !turns.length) { app.say("note", rewind.off ? `Rewind is off here: ${rewind.off}.` : "Nothing to rewind yet. I take a snapshot before each turn once my tools are on.", thread); return; }
  if (arg === "undo") {
    const r = rewind.undo(id); if (!r.ok) { app.say("note", `Can't undo: ${r.why}.`, thread); return; }
    sessions.uncut(id); reload(); core.journal("rewind.undo", { thread, ...r }); app.say("note", `Undone: ${show(r)}, and the talk is back.`, thread); return;
  }
  if (!arg) { app.say("note", ["Rewind to before a turn: /rewind <n>. Files and talk go back together; /rewind undo puts them back.",
    ...turns.slice(-10).map(t => `  ${t.turn + 1}  ${ago(t.at)}  ${t.said}`)].join("\n"), thread); return; }
  const n = Number(arg); if (!Number.isInteger(n) || n < 1) { app.say("note", "Give a turn number from the list: /rewind shows them.", thread); return; }
  const r = rewind.rewindTo(id, n - 1); if (!r.ok) { app.say("note", `Can't rewind: ${r.why}.`, thread); return; }
  sessions.cut(id, n - 1); reload(); core.journal("rewind.to", { thread, turn: n - 1, written: r.written.length, removed: r.removed.length });
  app.say("note", `Back to before turn ${n}: ${show(r)}. Your dependencies, secrets and big files weren't touched. /rewind undo puts it all back.`, thread);
}

// ---- /goal: a standing objective (the Ralph loop, as in Hermes Agent and Grok Build) ----
const goals = new Goals(join(defaultHome(), "goals")); const goalPreempt = new Set<string>(), goalRunning = new Set<string>(), goalInbox = new Map<string, string[]>();
async function goalCmd(arg: string, thread: string) {
  const id = sid(thread), c = parseGoal(arg), g = goals.get(id);
  const note = (t: string) => app.say("note", t, thread);
  if (c.op === "show" || c.op === "status") return note(describeGoal(g));
  if (c.op === "clear") { goals.clear(id); goalPreempt.add(thread); stoppers.get(thread)?.abort(); core.journal("goal.clear", { thread }); return note("Goal cleared."); }
  if (c.op === "pause") { if (!g) return note(describeGoal(g)); goalStop(thread, "you paused it"); return note(`Paused at ${g.turns}/${g.max} turns${stoppers.has(thread) ? ", after the step I'm on" : ""}. /goal resume carries on.`); }
  if (c.op === "add") { if (!g || !c.arg) return note(g ? "Add what? /goal add <criterion>" : describeGoal(g)); goals.save(id, { ...g, criteria: [...g.criteria, c.arg] }); return note(`Added: ${c.arg}`); }
  if (c.op === "criteria") return note(g?.criteria.length ? g.criteria.map((x, i) => `${i + 1}. ${x}`).join("\n") : "No extra criteria. /goal add <criterion> adds one.");
  if (c.op === "remove") { if (!g) return note(describeGoal(g)); const n = Number(c.arg);
    const criteria = c.arg === "all" ? [] : g.criteria.filter((_, i) => i !== n - 1); goals.save(id, { ...g, criteria }); return note(criteria.length === g.criteria.length ? "No criterion with that number." : "Removed."); }
  if (c.op === "resume") { if (!g) return note(describeGoal(g)); if (g.status === "done") return note("That goal is done. Set a new one with /goal <objective>.");
    if (goalRunning.has(thread) || stoppers.has(thread)) return note(g.status === "active" ? "It's already running. /goal pause stops it." : "I'm finishing the step I was on. Resume again in a moment.");
    goals.save(id, { ...g, status: "active", why: undefined, reasons: [], max: g.turns >= g.max ? g.turns + GOAL_MAX_TURNS : g.max });
    return runGoal(thread, `Carry on with the goal: ${g.text}`); }
  if (c.op === "set") {
    if (stoppers.has(thread) || goalRunning.has(thread)) return note("I'm mid-turn in this thread. Press esc, then set the goal.");
    try { const ng = goals.set(id, c.text, c.max); core.journal("goal.set", { thread, max: ng.max }); note(`Goal set (${ng.max}-turn budget): ${ng.text}`); } catch (e: any) { return note(e.message); }
    return runGoal(thread, c.text);
  }
}
/** Pause or esc: the goal is marked paused on disk (so /goal status and /resume tell the truth) and the loop stops. */
function goalStop(thread: string, why: string) { const id = sid(thread), g = goals.get(id); if (g?.status === "active") goals.save(id, { ...g, status: "paused", why }); goalPreempt.add(thread); }
async function runGoal(thread: string, first: string) {
  const id = sid(thread); goalRunning.add(thread); goalPreempt.delete(thread);
  try {
    await driveGoal({ goals, session: id, first, turn: said => converse(thread, said), judge: (sys, u) => loop.ask(sys, u),
      preempted: () => goalPreempt.has(thread),
      takeNotes: () => { const f = goalInbox.get(thread) ?? []; goalInbox.delete(thread); return f; },
      on: e => {
        if (e.kind === "checking") app.busy("checking the goal", thread);
        else if (e.kind === "judged") { app.busy(undefined, thread); core.journal("goal.judged", { thread, verdict: e.verdict.verdict, turn: e.g.turns }); }
        else if (e.kind === "continue") app.say("note", `Continuing toward the goal (${e.g.turns}/${e.g.max}): ${e.reason}`, thread);
        else { const s = e.g; app.say("note", s.status === "done" ? `Goal achieved: ${s.why}` : s.status === "blocked" ? `Goal paused, it needs you: ${s.why}` : `Goal paused (${s.turns}/${s.max} turns): ${s.why}. /goal resume carries on.`, thread); }
      } });
  } finally { app.busy(undefined, thread); goalRunning.delete(thread); goalInbox.delete(thread); }
}

app.setPins(prefs.pins?.[process.cwd()] ?? []);

// ---- /connect and /models (OpenCode's flow): providers from models.dev, keys hidden and kept in the OS keychain ----
async function refreshModels() { try { app.setModels(await accounts.allModels(), loop.modelName); } catch {} }
async function pickModel() {
  await accounts.probeLocal(); const list = await accounts.allModels();
  if (!list.length) { app.say("note", "Nothing connected yet. Run /connect to add a provider, or start Ollama or LM Studio and I'll find it."); return; }
  app.choose("Pick a model", list.map(m => { const info = accounts.catalog.model(m);
    const hint = [m === loop.modelName ? "current ✓" : "", info?.context ? `${Math.round(info.context / 1000)}k ctx` : "", info?.cost?.input !== undefined ? `$${info.cost.input}/$${info.cost.output} per 1M` : ""].filter(Boolean).join(" · ");
    return { name: m, hint, run: () => app.useModel(m) }; }));
}
async function connect(q: string) {
  if (q.startsWith("custom")) { // /connect custom <id> <https-or-private-url> [model ...]
    const [, id, url, ...models] = q.split(/\s+/); if (!id || !url) { app.say("note", "Usage: /connect custom <id> <url> [model ...]  (https, or http on this machine or your private network)"); return; }
    try { const p = accounts.addCustom(id, id, url, models);
      const key = p.local ? undefined : await app.secret(`Key for ${id}`, `Paste the API key for ${new URL(p.base).host}. It's sent only there and kept in ${accounts.store}. Esc if it needs none.`);
      if (key) accounts.login(id, key); app.say("note", `Added ${id} at ${new URL(p.base).host}.`); return pickModel(); } catch (e: any) { app.say("note", e.message); return; } }
  if (Catalog.stale(join(defaultHome(), "cache", "models.json")) && (await gate.check({ t: "network", url: "https://models.dev/api.json" }))) {
    app.busy("updating the provider list"); try { await Catalog.refresh(join(defaultHome(), "cache", "models.json")); } catch {} finally { app.busy(undefined); } }
  accounts.reloadCatalog();
  await accounts.probeLocal();
  const go = async (id: string) => {
    const p = accounts.provider(id)!;
    if (p.local) { const hit = (await accounts.probeLocal()).includes(id);
      app.say("note", hit ? `Found ${p.name}. No key needed.` : `${p.name} isn't answering at ${p.base}. Start it (for Ollama: ollama serve), or point me at it with /connect custom.`); return hit ? pickModel() : undefined; }
    const mine = accounts.rows().filter(r => r.provider === id && r.method === "key");
    if (mine.length && !q.includes("--add")) return app.choose(`${p.name} accounts`, [
      ...mine.map(r => ({ name: `${r.active ? "● " : "○ "}${r.label}`, hint: `${r.hint}${r.active ? " · active" : " · make active"}`, run: () => { accounts.switch(id, r.label); app.toast(`${p.name} now uses ${r.label}`); refreshModels(); } })),
      { name: "+ Add another account", hint: "a second key, e.g. work", run: () => connect(`${id} --add`) },
      ...mine.map(r => ({ name: `✕ Remove ${r.label}`, hint: "deletes the key", run: () => { accounts.logout(id, r.label); app.toast(`Removed ${r.label}`); refreshModels(); } })) ]);
    const key = await app.secret(`Connect ${p.name}`, `Paste your ${p.name} API key. It goes to ${accounts.store}, is sent only to ${new URL(p.base).host}, and never enters chat, sessions or memory.`);
    if (!key) { app.toast("Cancelled", 1200); return; }
    const label = mine.length ? `account-${mine.length + 1}` : "default";
    try { accounts.login(id, key, label); } catch (e: any) { app.say("note", e.message); return; }
    // check the key works before calling it connected (the gate asks before Kin reaches the provider)
    const hint = accounts.rows().find(r => r.provider === id && r.active)?.hint;
    if (await gate.check({ t: "network", url: p.base })) { const v = await accounts.verify(id);
      if (!v.ok) { app.say("note", `Saved ${p.name} (${hint}), but ${v.why}. Check the key, or /disconnect ${id}${label === "default" ? "" : " " + label}.`); return; }
      app.say("note", `Connected ${p.name}${label === "default" ? "" : ` as ${label}`} (${hint}). ${(await accounts.models(id)).length} models.`); }
    else app.say("note", `Saved ${p.name} (${hint}). I'll check it the first time you let me reach ${new URL(p.base).host}.`);
    await refreshModels(); return pickModel();
  };
  const want = q.replace("--add", "").trim(); if (want) { const p = accounts.catalog.find(want) ?? accounts.provider(want); if (!p) { app.say("note", `No provider called ${want}.`); return; } return go(p.id); }
  app.choose("Connect a provider", accounts.providers().map(p => { const c = accounts.connected(p.id);
    return { name: p.name, hint: [c ? "connected ✓" : p.local ? "local · no key" : p.env[0] ?? "", Object.keys(p.models).length ? `${Object.keys(p.models).length} models` : ""].filter(Boolean).join(" · "), run: () => go(p.id) }; }));
}

// ---- /sandbox: show or change the fence. Loosening it to off asks first; a change restarts her tools so it takes hold.
async function sandbox(arg: string) {
  if (!arg) { app.say("note", `Sandbox: ${describeSandbox(sandboxMode)}.`); return; }
  let m: SandboxMode; try { m = modeFrom(arg); } catch (e: any) { app.say("note", e.message); return; }
  if (m === "off" && await app.ask("turn the sandbox off", "My tools would run commands with your full access, and only my Gate would stand in the way. Turn it off?") === "deny") return;
  if (m !== "off" && detectSandbox().backend === "none") { app.say("note", `There's no OS sandbox on this machine: ${detectSandbox().detail}.${m === "strict" ? " Strict mode won't start my tools until there is." : ""}`); }
  sandboxMode = m; saveSandbox(m); core.journal("sandbox.mode", { mode: m });
  await body.reset(); toldWeaker = false; body.why = toolsOff(); showAbilities();
  app.say("note", `Sandbox: ${describeSandbox(m)}.`); refresh();
}

// ---- /web: Kin picks how she searches. The key stays in your keychain; her tools only ever reach it through her.
async function web(arg: string) {
  const [p, url] = arg.split(/\s+/).filter(Boolean); const home = defaultHome();
  if (!p) { const c = loadWebChoice(home); app.say("note", c ? `Web search: ${WEB_PROVIDERS[c.provider].name}${c.base ? ` at ${c.base}` : ""}. Change it with /web tavily, /web searxng <url> or /web off.` : "Web search is off. Turn it on with /web tavily (your key, or Tavily's free tier) or /web searxng <your instance>."); return; }
  try {
    if (p === "off") saveWebChoice(home, undefined);
    else if (p === "tavily") { const key = await app.secret("Tavily", `Paste your Tavily API key, or press Esc to use Tavily's keyless tier. It goes to ${accounts.store} and only ever to api.tavily.com, sent by me; my tools never see it.`);
      if (key) keyring.set(webKeyId("tavily"), checkSecret(key)); saveWebChoice(home, { provider: "tavily" }); }
    else if (p === "searxng") { if (!url) { app.say("note", "Tell me where it runs: /web searxng http://localhost:8080"); return; }
      new WebAccess({ choice: { provider: "searxng", base: url }, core }); saveWebChoice(home, { provider: "searxng", base: url }); }
    else { app.say("note", "I know tavily and searxng. /web off turns web search off."); return; }
  } catch (e: any) { app.say("note", e.message); return; }
  core.journal("web.choice", { provider: p }); await body.reset(); toldWeaker = false; body.why = toolsOff(); showAbilities();
  app.say("note", p === "off" ? "Web search is off." : `Web search: ${WEB_PROVIDERS[p as "tavily"].name}. Each search asks you before it reaches ${p === "tavily" ? "api.tavily.com" : url}.`);
}

// ---- /trust: this folder's trust, asked through the Gate. No argument: say where it stands, or ask now if it hasn't been
// answered (or was refused this launch). revoke: forget it, stop her tools, and ask again next time.
async function trustCmd(arg: string) {
  const dir = process.cwd(), f = gate.folder(dir);
  if (arg === "revoke" || arg === "--revoke") {
    const had = gate.revokeFolder(dir); await body.reset(); toldWeaker = false; showAbilities();
    app.say("note", had ? "I forgot this folder's trust and stopped my tools. I'll ask again before they start here." : "This folder wasn't trusted, so there was nothing to forget."); return;
  }
  if (arg) { app.say("note", "Use /trust to see or answer this folder's trust, or /trust revoke to forget it."); return; }
  if (f.state === "always") { app.say("note", `This folder is trusted${f.at ? ` (since ${f.at.slice(0, 10)})` : ""}, kept in ${trust.where().replace(process.env.HOME ?? "\0", "~")}. /trust revoke forgets it.`); return; }
  if (f.state === "once") { app.say("note", "This folder is trusted for this launch. I'll ask again next time; /trust revoke takes it back now."); return; }
  if (f.state === "denied") gate.revokeFolder(dir); // you asked to be asked again
  await body.reset(); toldWeaker = false; body.why = toolsOff(); if (!body.why) { app.busy("getting my tools ready"); try { await body.start(); } finally { app.busy(undefined); } } showAbilities();
  app.say("note", body.ready ? "My tools are ready in this folder." : `I'll answer without tools: ${body.plain}`);
}

// ---- /status: what's working and what isn't, by ability, from live checks. The rows never name the parts underneath;
// /status details adds which part provides each ability.
// each agent row carries its active account's name (dim, when it fits); the Hermes helpers use Hermes Agent's accounts
const withAccounts = (rows: ReturnType<typeof body.agents>) => rows.map(r => { const a = accounts.agents.active(r.id === "helpers" ? "hermes" : r.id); return a && r.id !== "hermes" && r.id !== "opencode" ? { ...r, account: a.name } : r; });
const showAbilities = () => { app.setAbilities(body.summary()); body.refreshParts(); if (app.mcpOpen) app.setMcp(body.mcp()); if (app.accountsOpen) app.setAccounts(accountsView()); app.setAgents(withAccounts(body.agents()), body.why && !body.registry && toolsOff() ? "off for this launch" : "start on first use"); };
// ---- /accounts: every agent's accounts (System default + named keys); enter switches, a adds. Keys never shown, only masks.
const accountsView = () => accountsViewOf(accounts);
const openAccounts = () => { app.setAccounts(accountsView()); app.openAccounts(); };
function useAccount(agent: string, account: string) {
  if (!accounts.agents.use(agent, account)) return; const n = accounts.agents.agent(agent)!.name;
  app.setAccounts(accountsView()); showAbilities(); app.toast(account === "system" ? `${n}: System default` : `${n} now uses ${account}`, 1600);
}
async function addAccountHere(agent: string) {
  const ag = accounts.agents.agent(agent); if (!ag) return;
  const keyed = accounts.providers().filter(p => !p.local);
  app.choose(`Add an account for ${ag.name}: pick its provider`, keyed.map(p => ({ name: p.name, hint: p.id, run: async () => {
    const host = (() => { try { return new URL(p.base).host; } catch { return p.base; } })();
    const key = await app.secret(`${ag.name} · ${p.name}`, `Paste the ${p.name} API key for ${ag.name}. It goes to ${accounts.store}, is sent only to ${host}${ag.id === "kin" ? "" : ` through my key relay (${ag.name} never sees it)`}, and never enters chat, sessions or memory.`);
    if (!key) { app.toast("Cancelled", 1200); return openAccounts(); }
    const taken = new Set(accounts.agents.rows().find(r => r.agent.id === ag.id)?.accounts.map(x => x.name)); let name = p.id; for (let i = 2; taken.has(name); i++) name = `${p.id}-${i}`;
    try { const a = accounts.agents.add(ag.id, p.id, key, name);
      app.toast(`${ag.name} now uses ${a.name}`, 1600); } catch (e: any) { app.say("note", e.message); }
    showAbilities(); openAccounts(); } })));
}
// ---- /mcp: the MCP servers Kin knows, their tools, and the route a call takes (read-only popup)
const openMcp = () => { body.refreshParts(); app.setMcp(body.mcp()); app.openMcp(); };
const status = (details: boolean, thread: string) => showStatus({ app, thread, body, loop, gate, core, home: defaultHome(), keyring, sandbox: sandboxMode, unsafe, details });
process.on("exit", () => { body.registry?.stop().catch(() => {}); });

async function quit() { await body.reset().catch(() => {}); r.destroy(); console.log(core.verifyJournal() ? "Journal intact." : "Journal was altered!"); process.exit(0); }
const note = (t: string) => app.say("note", t);
app.setSlash(slash); showAbilities(); accounts.probeLocal().then(refreshModels);
app.setCommands([
  { name: "Status", hint: "what's working and what isn't · /status", run: () => status(false, app.current) },
  { name: "Skills", hint: "what she's learned and what waits on you", run: () => note(`active: ${skills.active.map(s => s.name).join(", ") || "none"}\nwaiting: ${skills.pending.map(s => s.name).join(", ") || "none"}`) },
  { name: "Grants", hint: "standing permissions", run: () => note(gate.list().join("\n") || "No standing grants.") },
  { name: "Revoke all grants", hint: "standing permissions only", run: () => { gate.revoke(); note("All grants revoked."); refresh(); } },
  { name: "Folder trust", hint: "see or answer it · /trust, /trust revoke", run: () => trustCmd("") },
  { name: "Search what you sent", hint: "↑ walks it too", run: () => app.historySearch() },
  { name: "Show all tool output", hint: "ctrl+o", run: () => app.toggleDetail() },
  { name: "Fold the plan", hint: "ctrl+t", run: () => app.togglePlan() },
  { name: "Toggle sidebar", hint: "ctrl+b", run: () => app.toggleSidebar() },
  { name: "Resume a session", hint: "ctrl+r", run: () => app.resume() },
  { name: "Dashboard", hint: "ctrl+\\  every thread at once", run: () => app.openDash() },
  { name: "Agents", hint: "who's working on what · watch one, read-only · /agents", run: () => app.agentsMenu() },
  { name: "MCP servers", hint: "what's connected, its tools, and how a call gets there · /mcp", run: () => openMcp() },
  { name: "Accounts", hint: "each agent's accounts: which one it uses, switch or add · /accounts", run: () => openAccounts() },
  { name: "Verify journal", hint: "check the hash chain", run: () => note(core.verifyJournal() ? "Journal intact." : "Journal was altered!") },
  ...(Object.keys(palettes)).map(n => ({ name: `Theme: ${n}`, hint: n === theme.name ? "current ✓" : n === "ink" ? "clean neutrals, madder glow · next launch" : "indigo night · next launch", run: () => { saveTheme(n); note(`Saved ${n}. It takes over next launch.`); } })),
  { name: "Quit", hint: "/quit", run: quit },
]);
const seed = (process.env.ELAKYN_MODELS ?? "").split(",").map(s => s.trim()).filter(Boolean);
app.setModels([...new Set([loop.modelName, ...seed])], loop.modelName);
loop.listModels().then(found => { if (found.length) app.setModels([...new Set([loop.modelName, ...seed, ...found])]); });
const w = wake(core, [...core.read()]);
// launch: the stitched wordmark, then her brief (or a hello) under it. Your first message opens the thread.
// read HEAD as a file: never run git here (a repo's core.fsmonitor would run on `git status`, the GitSpawn bug)
const branch = (() => { try { const h = readFileSync(join(process.cwd(), ".git", "HEAD"), "utf8").trim(); return clean(h.startsWith("ref:") ? h.replace(/^ref:\s*refs\/heads\//, "") : h.slice(0, 7)).slice(0, 40); } catch { return ""; } })();
const where = `${branch ? branch + "  " : ""}${process.cwd().replace(process.env.HOME ?? "\0", "~")}`;
const recent = sessions.list(4).map(s => ({ id: s.id, title: s.title, age: ago(s.updated), turns: s.turns, thread: s.thread }));
if (resumeArg !== undefined || wantContinue) { // -c: the latest here · --resume <id>: that one · --resume alone: pick
  const id = resumeArg ? sessions.resolveId(resumeArg) : wantContinue ? sessions.latest()?.id : undefined;
  if (id) bringBack(id); else if (resumeArg === "" && recent.length) { app.home({ where, version: SHORT, brief: [], sessions: recent }); setTimeout(() => app.resume(), 50); }
  else { app.home({ where, version: SHORT, brief: ["No saved session matched, so here's a fresh start."], sessions: recent }); }
} else app.home({ where, version: SHORT, brief: !w.ok ? [w.brief[0]] : [...(unsafe ? ["Started with --unsafe: if there's no sandbox here, my tools run unfenced."] : []), ...(w.brief.length ? ["While you were away", ...w.brief.slice(0, 3)] : ["I'm awake. What are we working on?"])], sessions: recent });
if (wantDash) setTimeout(() => app.openDash(), 50);
const idle = new Idle(core).add(tidyJob()).add(reflectJob(skills, loop)).add(poolJob(pool, skills)).add(dreamJob(skills, loop)).add(prepJob([], gate, skills));
setInterval(async () => {
  const h = (Date.now() - lastTalk) / 3.6e6; if (app.waitingOnYou) return;
  app.setStatus({ idle: h < 0.25 ? "awake" : h < 1 ? "tidying" : h < 6 ? "reflecting" : h < 24 ? "dreaming" : "prepping" });
  const notes = await idle.tick(h); for (const n of notes) app.toast(n);
}, 60_000);
refresh();
// a newer Elakyn? one quiet look a day through the Gate (never prompts), said once; ELAKYN_NO_UPDATE_CHECK=1 skips it
if (!process.env.ELAKYN_NO_UPDATE_CHECK) setTimeout(async () => {
  const l = await latest({ home: defaultHome(), allow: url => gate.check({ t: "network", url }, { quiet: true }) });
  if (l && newer(l.version, VERSION)) app.toast(`Elakyn ${l.version} is out (you have ${VERSION}). /update says how to get it.`);
}, 3000);
async function updateCmd() {
  app.busy("checking for a newer Elakyn");
  let l; try { l = await latest({ home: defaultHome(), allow: url => gate.check({ t: "network", url }), force: true }); } finally { app.busy(undefined); }
  if (!l) { app.say("note", `You have Elakyn ${VERSION}. I couldn't check GitHub for a newer one just now. In a shell, elakyn update checks and installs.`); return; }
  if (!newer(l.version, VERSION)) { app.say("note", `You're on the latest, Elakyn ${VERSION}.`); return; }
  app.say("note", `Elakyn ${l.version} is out (you have ${VERSION}). Quit with /quit and run elakyn update: it checks the download's SHA-256 and keeps this version so elakyn update --rollback can bring it back. Your sessions, keys and memory stay put.`);
}
