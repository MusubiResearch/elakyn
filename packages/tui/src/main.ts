#!/usr/bin/env bun
// Run: bun src/main.ts [-c | --resume [id] | dashboard]   ·   bun src/main.ts sessions list|search <q>|delete <id>   ·   bun src/main.ts export <id> [file]
// (ELAKYN_BASE_URL / ELAKYN_MODEL / ELAKYN_API_KEY pick the model; ELAKYN_MODELS="a,b,c" seeds the model list)
import { createCliRenderer } from "@opentui/core"; import { join, relative, resolve } from "node:path"; import { readdirSync, readFileSync, statSync } from "node:fs";
import { App, type Slash } from "./app.ts"; import { applyTheme, palettes, theme } from "./theme.ts"; import { writeFileSync, mkdirSync } from "node:fs";
import { DiskCore, defaultHome, ModelLoop, Gate, wake, Idle, dreamJob, SkillStore, reflectJob, tidyJob, prepJob, SessionStore, ago, openCode, OPENCODE_FREE, type AcpSpool, type Msg,
  Accounts, Catalog, defaultKeyring, TrustStore, clean, hasSecret, redactSecrets, modeFrom, describeSandbox, detectSandbox, MODES, type SandboxMode } from "../../kin/src/index.ts";
import { realpathSync } from "node:fs";

// ---- sessions from the shell (no TUI): list, search, delete, export ----
const argv = process.argv.slice(2);
if (argv[0] === "--version" || argv[0] === "-v") { console.log("elakyn 0.8.0"); process.exit(0); }
if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") { console.log(`elakyn: the harness that runs your harnesses

  elakyn                      open Kin in this folder
  elakyn -c                   continue the last thread here
  elakyn --resume [id]        pick a saved thread
  elakyn dashboard            every thread at a glance
  elakyn sessions list|search <q>|delete <id>
  elakyn export <id> [file]   a thread as markdown
  elakyn auth login|list|switch|logout
  elakyn models [provider]
  elakyn --version`); process.exit(0); }
const sessions = new SessionStore(process.cwd());
const row = (s: { id: string; title: string; updated: number; turns: number }) => `${s.id.slice(0, 8)}  ${ago(s.updated).padStart(8)}  ${String(s.turns).padStart(3)} turn${s.turns === 1 ? " " : "s"}  ${s.title}`;
if (argv[0] === "sessions") {
  const [, sub, ...rest] = argv; const q = rest.join(" ");
  if (!sub || sub === "list") console.log(sessions.list().map(row).join("\n") || "No saved sessions in this folder yet.");
  else if (sub === "search") console.log(sessions.search(q).map(row).join("\n") || "Nothing matches.");
  else if (sub === "delete") { const id = sessions.resolveId(q); if (id) { sessions.remove(id); console.log(`Deleted ${id}.`); } else console.log("No single session matches that id."); }
  else console.log("elakyn sessions [list | search <text> | delete <id>]");
  process.exit(0);
}
if (argv[0] === "export") {
  const id = sessions.resolveId(argv[1] ?? "") ?? (argv[1] ? undefined : sessions.latest()?.id); const md = id && sessions.export(id);
  if (!md) { console.log("No single session matches that id."); process.exit(1); }
  if (argv[2]) { writeFileSync(argv[2], md); console.log(`Wrote ${argv[2]}.`); } else console.log(md); process.exit(0);
}
// ---- provider logins from the shell, OpenCode-style: elakyn auth login|list|switch|logout, elakyn models ----
// A key is never accepted as an argument (it would land in shell history and `ps`); it's typed hidden or piped in.
const home0 = defaultHome();
const accountsCli = async () => { const cache = join(home0, "cache", "models.json"); // an explicit CLI command is consent to fetch the public catalog
  if (Catalog.stale(cache)) try { await Catalog.refresh(cache); } catch {} return new Accounts({ home: home0, keyring: defaultKeyring(home0) }); };
async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) { let d = ""; for await (const c of process.stdin) d += c; return d.trim(); }
  process.stdout.write(prompt); process.stdin.setRawMode(true); process.stdin.resume(); let buf = "";
  return new Promise((res, rej) => { const on = (b: Buffer) => { for (const ch of b.toString("utf8")) {
    if (ch === "\r" || ch === "\n") { done(); return res(buf); } if (ch === "\u0003") { done(); return rej(new Error("cancelled")); }
    if (ch === "\u007f" || ch === "\b") buf = [...buf].slice(0, -1).join(""); else if (ch >= " ") buf += ch; } };
    const done = () => { process.stdin.off("data", on); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); };
    process.stdin.on("data", on); });
}
if (argv[0] === "auth" || argv[0] === "models") {
  const a = await accountsCli(), [, sub, ...rest] = argv, opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
  try {
    if (rest.some(x => x === "--key" || x.startsWith("--key="))) throw new Error("Keys aren't taken as arguments. Run `elakyn auth login <provider>` and paste it, or pipe it in.");
    if (argv[0] === "models") { const p = sub; if (!p) await a.probeLocal(); const list = p ? await a.models(p) : await a.allModels(); console.log(list.join("\n") || "No connected providers. Run: elakyn auth login"); }
    else if (!sub || sub === "list") { await a.probeLocal(); const rows = a.rows();
      console.log(rows.length ? rows.map(r => `${r.active ? "●" : "○"} ${r.name.padEnd(22)} ${r.label.padEnd(18)} ${r.method.padEnd(6)} ${r.hint}`).join("\n") + `\n\nkeys kept in: ${a.store}` : "Nothing connected. Run: elakyn auth login"); }
    else if (sub === "login") {
      const label = opt("--label") ?? "default"; const q = rest[0];
      const p = q ? a.catalog.find(q) ?? a.provider(q) : undefined;
      if (!p) { console.log((q ? `No provider called ${q}. ` : "") + "Pick one:\n" + a.providers().slice(0, 30).map(x => `  ${x.id.padEnd(16)} ${x.name}`).join("\n") + "\n  …and more: elakyn auth login <id>"); process.exit(q ? 1 : 0); }
      if (p.local) { const hit = (await a.probeLocal()).includes(p.id); console.log(hit ? `${p.name} is running. No key needed.` : `${p.name} isn't answering at ${p.base}. Start it, then run elakyn models.`); process.exit(0); }
      const key = await readSecret(`${p.name} API key (hidden): `); a.login(p.id, key, label); const v = await a.verify(p.id);
      const hint = a.rows().find(r => r.provider === p.id && r.active)?.hint;
      console.log(v.ok ? `Connected ${p.name} as "${label}" (${hint}). ${(await a.models(p.id)).length} models. Keys kept in: ${a.store}`
        : `Saved ${p.name} as "${label}" (${hint}), but ${v.why}. Check the key, or remove it: elakyn auth logout ${p.id} ${label}`);
    }
    else if (sub === "logout") { console.log(a.logout(rest[0], rest[1]) ? `Logged out of ${rest[0]}${rest[1] ? " " + rest[1] : ""}.` : "No saved account matches."); }
    else if (sub === "switch") { console.log(a.switch(rest[0], rest[1]) ? `${rest[0]} now uses "${rest[1]}".` : "No saved account matches."); }
    else console.log("elakyn auth [list | login <provider> [--label name] | switch <provider> <label> | logout <provider> [label]]   ·   elakyn models [provider]");
  } catch (e: any) { console.error(e.message ?? String(e)); process.exit(1); }
  process.exit(0);
}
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
  : e.t === "exec" ? `run ${e.cmd}` : e.t === "network" ? `reach ${e.url}` : e.t === "spend" ? `spend $${(e.cents / 100).toFixed(2)}` : e.t === "send" ? `send to ${e.to}` : JSON.stringify(e);
const reason = (why: string) => ({ "outside workspace": "That's outside this workspace, so I'm asking first.", "network access": "That uses the network, so I'm asking first.",
  "runs a command": sandboxMode !== "off" && detectSandbox().backend !== "none" ? `It runs a command, fenced by the ${sandboxMode} sandbox.` : "It runs a command on your machine.", "spends money": "It spends money.", "speaks for you": "It speaks for you.",
  "may hold secrets": "That file may hold secrets, so I'm asking first.", "changes what runs automatically": "That file decides what runs on its own (hooks, tools, configs), so I'm asking first." } as Record<string, string>)[why] ?? why;
const project = (() => { try { return realpathSync(process.cwd()); } catch { return process.cwd(); } })();
const gate = new Gate(core, { ask: (e, why) => app.ask(plain(e), `I'd like to ${plain(e)}. ${reason(why)}`) }, join(defaultHome(), "grants.json"), { project }); // grants stay with this project
const trust = new TrustStore(defaultHome());
// the OS fence spools run in: workspace (default), read-only, strict, or off. Env wins for one launch; /sandbox saves it.
let sandboxMode: SandboxMode = (() => { try { return modeFrom(process.env.ELAKYN_SANDBOX ?? prefs.sandbox); } catch { return "workspace"; } })();
const saveSandbox = (m: SandboxMode) => { try { mkdirSync(defaultHome(), { recursive: true }); prefs = { ...prefs, sandbox: m }; writeFileSync(prefsPath, JSON.stringify(prefs, null, 2)); } catch {} };
const loop = new ModelLoop(core, gate, () => skills.activeSkills());
const accounts = new Accounts({ home: defaultHome(), keyring: defaultKeyring(defaultHome()), journal: (k, b) => core.journal(k, b),
  allow: url => gate.check({ t: "network", url }, { quiet: true }) }); // listing models never prompts; it falls back to the catalog
loop.setRouter(ref => accounts.route(ref)); if (accounts.defaultModel) loop.setModel(accounts.defaultModel); const histories = new Map<string, Msg[]>(); const hist = (t: string) => histories.get(t) ?? (histories.set(t, []), histories.get(t)!);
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

const slash: Slash[] = [
  { name: "connect", hint: "log in to a provider or find local models", args: "[provider]" }, { name: "models", hint: "pick from every connected provider" },
  { name: "disconnect", hint: "remove a saved provider key", args: "<provider> [label]" },
  { name: "model", hint: "switch the model she thinks with", args: "[name]" }, { name: "theme", hint: "ink (clean) or loom (indigo)", args: "[ink|loom]" }, { name: "new", hint: "start a separate thread", args: "<name>" },
  { name: "resume", hint: "bring back an earlier session" }, { name: "dashboard", hint: "every thread at once" }, { name: "fork", hint: "branch this thread into a peer", args: "[name]" },
  { name: "rename", hint: "retitle this session", args: "<title>" }, { name: "opencode", hint: "hand a task to the OpenCode spool", args: "<task>" },
  { name: "grants", hint: "standing permissions" }, { name: "untrust", hint: "forget folder trust for spools here" }, { name: "sandbox", hint: "the fence spools run in", args: "[workspace|read-only|strict|off]" }, { name: "revoke", hint: "she asks again for everything" }, { name: "skills", hint: "learned and waiting on you" },
  { name: "adopt", hint: "keep a skill she proposed", args: "<skill>" }, { name: "reject", hint: "drop a skill she proposed", args: "<skill>" },
  { name: "wrong", hint: "teach her what the right answer was", args: "<what>" }, { name: "quit", hint: "check the journal, then exit" },
];
app = new App(r, {
  files, onThread: t => core.journal("thread.open", { thread: t }),
  onInterrupt: th => stoppers.get(th)?.abort(),
  sessions: () => sessions.list().map(s => ({ id: s.id, title: s.title, age: ago(s.updated), turns: s.turns, thread: s.thread })),
  onResume: id => bringBack(id),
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
    if (cmd === "/rename" && arg) { sessions.rename(sid(thread), arg); app.setTitle(thread, arg); app.say("note", `Renamed to “${arg}”.`); return; }
    if (cmd === "/fork") { // a peer thread that starts from a copy of this talk; her memory stays one
      if (!histories.get(thread)?.length) { app.say("note", "Nothing to fork yet."); return; }
      let name = (arg || `${thread}-fork`).toLowerCase().replace(/[^a-z0-9]+/g, "-"); for (let i = 2; app.threads.includes(name); i++) name = `${thread}-fork-${i}`;
      const nid = sessions.fork(sid(thread), name)!; sessionOf.set(name, nid); const s = sessions.load(nid)!; histories.set(name, [...s.messages]);
      app.restore(name, s.messages, s.title); app.say("note", `Forked from ${thread}. Same memory, separate talk.`); return; }
    if (cmd === "/opencode" || cmd === "/oc") { if (!arg) { app.say("note", "Tell her what to hand over: /opencode <task>"); return; } return weave(thread, arg); }
    if (cmd === "/sandbox") return sandbox(arg);
    if (cmd === "/untrust") { trust.revoke(process.cwd()); app.say("note", "Forgot trust for this folder. Spools will ask again."); return; }
    if (cmd === "/grants") { app.say("note", gate.list().join("\n") || "No standing grants."); return; }
    if (cmd === "/revoke") { gate.revoke(); app.say("note", "All grants revoked."); return refresh(); }
    if (cmd === "/skills") { app.say("note", `active: ${skills.active.map(s => s.name).join(", ") || "none"}\nwaiting: ${skills.pending.map(s => s.name).join(", ") || "none"}`); return; }
    if (cmd === "/adopt" || cmd === "/reject") {
      const ok = cmd === "/adopt" ? skills.adopt(arg) : skills.reject(arg); core.journal("decision.settled", { id: `skill:${arg}`, answer: cmd.slice(1) });
      app.say("note", ok ? `Done: ${cmd.slice(1)} ${arg}.` : "No skill by that name."); return;
    }
    if (cmd === "/wrong" && last) { core.journal("task.end", { id: `t${Date.now()}`, ...last, ok: false, expect: { kind: "includes", value: arg }, feedback: arg }); app.say("kin", "Noted. I'll practise that one while you're away.").done(); return; }
    const history = hist(thread); core.journal("user.said", { said, thread, mentions }); lastTalk = Date.now(); idle.reset(); app.setStatus({ idle: "awake" });
    history.push({ role: "user", content: said + (await attach(mentions)) }); record(thread, { role: "user", content: said });
    // threads run side by side: each has its own stop button, and replies land in their own thread even if you switch away
    const out = app.say("kin", "", thread); app.busy("thinking", thread); const stop = new AbortController(); stoppers.set(thread, stop);
    try { const reply = await loop.stream(history, t => { app.busy("writing", thread); out.append(t); }, stop.signal); history.push({ role: "assistant", content: reply }); record(thread, { role: "assistant", content: reply }); last = { prompt: said, output: reply }; }
    catch (e: any) { if (!stop.signal.aborted) out.set(`I couldn't reach the model (${e.message ?? e}). Set **ELAKYN_BASE_URL** and try again.`); }
    finally { stoppers.delete(thread); out.done(); app.busy(undefined, thread); refresh(); }
  },
});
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

// ---- /sandbox: show or change the fence. Loosening it to off asks first; a change restarts warm spools so it takes hold.
async function sandbox(arg: string) {
  if (!arg) { app.say("note", `Sandbox: ${describeSandbox(sandboxMode)}.`); return; }
  let m: SandboxMode; try { m = modeFrom(arg); } catch (e: any) { app.say("note", e.message); return; }
  if (m === "off" && await app.ask("turn the sandbox off", "Spools would run commands with your full access, and only my Gate would stand in the way. Turn it off?") === "deny") return;
  if (m !== "off" && detectSandbox().backend === "none") { app.say("note", `There's no OS sandbox on this machine: ${detectSandbox().detail}.${m === "strict" ? " Strict mode won't start spools until there is." : ""}`); }
  sandboxMode = m; saveSandbox(m); core.journal("sandbox.mode", { mode: m });
  for (const [t, sp] of spools) { await sp.sleep().catch(() => {}); spools.delete(t); }
  app.say("note", `Sandbox: ${describeSandbox(m)}.`); refresh();
}

// ---- spools: OpenCode first. One ACP session per thread (a session runs one prompt at a time), kept warm between tasks ----
const spools = new Map<string, AcpSpool>(); let spoolState: "idle" | "warm" | "busy" | "off" = "idle";
const showSpools = () => app.setSpools([{ id: "opencode", state: spoolState }, { id: "hermes", state: "idle" }, { id: "openclaw", state: "idle" }]);
async function weave(thread: string, task: string) {
  const out = app.say("kin", "", thread); app.busy("briefing opencode", thread); const rows = new Map<string, ReturnType<typeof app.tool>>();
  let s = spools.get(thread);
  const ocModel = process.env.ELAKYN_OPENCODE_MODEL ?? OPENCODE_FREE;
  if (!s) { s = openCode({ cwd: process.cwd(), core, gate, model: ocModel, env: accounts.envFor(ocModel.split("/")[0]), sandboxMode, onEvent: e => {
      if (e.t === "sandbox" && e.note && e.mode !== "off") app.say("note", `OpenCode is running without an OS sandbox (${e.note.replace(/^no OS sandbox: /, "")}). My Gate still asks before commands.`, thread);
      if (e.t === "tool" && e.title && !rows.has(e.id)) rows.set(e.id, app.tool(e.title, e.kind ?? "", thread));
      if (e.t === "tool" && (e.status === "completed" || e.status === "failed")) { rows.get(e.id)?.done(e.status === "completed"); }
      if (e.t === "retry") app.busy(`opencode retrying (${e.attempt})`, thread); } });
    spools.set(thread, s); }
  // folder trust: files here that make OpenCode run code by itself (MCP servers, plugins, hooks, git fsmonitor) need your OK first
  const tc = trust.check(process.cwd());
  if (!tc.ok) { const a = await app.ask(`trust ${process.cwd().replace(process.env.HOME ?? "\0", "~")}`,
      `${tc.changed ? "Since you trusted this folder, these changed" : "This folder has files that make OpenCode run code on its own"}: ${tc.found.join(", ")}. Trust it for spools?`);
    core.journal("trust.asked", { dir: project, found: tc.found, changed: tc.changed, answer: a });
    if (a === "deny") { out.set("I left OpenCode off in this folder. Review those files, then ask me again."); out.done(); app.busy(undefined, thread); return; }
    if (a === "always") trust.grant(process.cwd()); }
  const stop = new AbortController(); stoppers.set(thread, stop); stop.signal.addEventListener("abort", () => s!.cancel());
  try {
    await s.start(); spoolState = "busy"; showSpools();
    const recent = hist(thread).slice(-6).map(m => `${m.role}: ${m.content.slice(0, 400)}`).join("\n");
    await s.brief({ mission: `oc-${Date.now()}`, thread, goal: task, context: recent });
    app.busy("opencode working", thread);
    for await (const t of s.run()) out.append(t);
    const h = await s.harvest(); let kept = 0, held = 0;
    for (const w of h.writes) { const v = core.intake(w); v.v === "committed" || v.v === "duplicate" ? kept++ : held++; }
    const files = h.writes.filter(w => w.kind === "file").length;
    app.say("note", `OpenCode ${s.version} · ${files} file${files === 1 ? "" : "s"} changed · ${kept} kept in memory${held ? `, ${held} held for you` : ""}`, thread);
    hist(thread).push({ role: "user", content: `[handed to opencode] ${task}` }, { role: "assistant", content: h.output });
    record(thread, { role: "user", content: `/opencode ${task}` }); record(thread, { role: "assistant", content: h.output });
    spoolState = "warm";
  } catch (e: any) {
    const m = String(e?.message ?? e); spoolState = /ENOENT|not running|exited/.test(m) ? "off" : "warm";
    out.set(/ENOENT/.test(m) ? "OpenCode isn't installed here. Install it with **npm i -g @opencode/cli**, then try again."
      : e?.code === -32000 || /auth/i.test(m) ? "OpenCode needs a login for that model. Run **opencode auth login**, or use a free model." : `OpenCode stopped: ${m}`);
  } finally { stoppers.delete(thread); out.done(); app.busy(undefined, thread); showSpools(); refresh(); }
}
process.on("exit", () => { for (const s of spools.values()) s.sleep().catch(() => {}); });

function quit() { r.destroy(); console.log(core.verifyJournal() ? "Journal intact." : "Journal was altered!"); process.exit(0); }
const note = (t: string) => app.say("note", t);
app.setSlash(slash); showSpools(); accounts.probeLocal().then(refreshModels);
app.setCommands([
  { name: "Skills", hint: "what she's learned and what waits on you", run: () => note(`active: ${skills.active.map(s => s.name).join(", ") || "none"}\nwaiting: ${skills.pending.map(s => s.name).join(", ") || "none"}`) },
  { name: "Grants", hint: "standing permissions", run: () => note(gate.list().join("\n") || "No standing grants.") },
  { name: "Revoke all grants", hint: "she asks again for everything", run: () => { gate.revoke(); note("All grants revoked."); refresh(); } },
  { name: "Search what you sent", hint: "↑ walks it too", run: () => app.historySearch() },
  { name: "Show all tool output", hint: "ctrl+o", run: () => app.toggleDetail() },
  { name: "Fold the plan", hint: "ctrl+t", run: () => app.togglePlan() },
  { name: "Toggle sidebar", hint: "ctrl+b", run: () => app.toggleSidebar() },
  { name: "Resume a session", hint: "ctrl+r", run: () => app.resume() },
  { name: "Dashboard", hint: "ctrl+\\  every thread at once", run: () => app.openDash() },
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
  if (id) bringBack(id); else if (resumeArg === "" && recent.length) { app.home({ where, version: "0.8", brief: [], sessions: recent }); setTimeout(() => app.resume(), 50); }
  else { app.home({ where, version: "0.8", brief: ["No saved session matched, so here's a fresh start."], sessions: recent }); }
} else app.home({ where, version: "0.8", brief: !w.ok ? [w.brief[0]] : w.brief.length ? ["While you were away", ...w.brief.slice(0, 3)] : ["I'm awake. What are we working on?"], sessions: recent });
if (wantDash) setTimeout(() => app.openDash(), 50);
const idle = new Idle(core).add(tidyJob()).add(reflectJob(skills, loop)).add(dreamJob(skills, loop)).add(prepJob([], gate, skills));
setInterval(async () => {
  const h = (Date.now() - lastTalk) / 3.6e6; if (app.waitingOnYou) return;
  app.setStatus({ idle: h < 0.25 ? "awake" : h < 1 ? "tidying" : h < 6 ? "reflecting" : h < 24 ? "dreaming" : "prepping" });
  const notes = await idle.tick(h); for (const n of notes) app.toast(n);
}, 60_000);
refresh();
