// elakyn setup: a short first run in the terminal. Your name, a provider key into the keychain, the fence, and what
// Kin is underneath (one assistant driving open-source agents' tools), with each one's install state.
// Re-runnable (it shows what's already set and Enter keeps it), and Esc at any question skips the rest.
// Without a terminal (or with --non-interactive) it asks nothing: it saves --name if given and reports the rest.
import { Accounts, brainFor, checkToolUse, describeToolCheck, keepToolCheck, defaultHome, defaultKeyring, detectSandbox, escapeTest, fenceFix, findHermesPython, modeFrom, type SandboxMode } from "../../../kin/src/index.ts";
import { VERSION } from "../version.ts";
import { AGENTS, findAgents } from "./agents.ts";
import { loginProvider } from "./auth.ts";
import { loadPrefs, savePrefs } from "./prefs.ts";
import { spoolAdd } from "./spool.ts";
import { deepScan, defaultControl } from "./scan.ts";
import { c, flagValue, hasFlag, mark, say, ttyIO, type IO } from "./term.ts";

export interface SetupOptions { io?: IO; home?: string; name?: string; cwd?: string; escape?: boolean; accounts?: Accounts; install?: (cmd: string) => number; env?: NodeJS.ProcessEnv }

/** A name is short and isn't a sentence: at most 40 characters and 4 words, with no ! ? ; and no word ending in a
 *  full stop mid-line (initials like "J.R. Smith" are fine). why: the kind re-ask when it isn't. */
export function checkName(raw: string): { name?: string; why?: string } {
  const n = raw.replace(/\s+/g, " ").trim();
  const sentence = /[!?;\n]/.test(raw) || /[A-Za-z]{2,}\.\s+\S/.test(n) || /[A-Za-z]{2,}[.,]$/.test(n) && n.split(" ").length > 2;
  if (n.length > 40 || n.split(" ").length > 4 || sentence) return { why: "That looks like a sentence. What's a short name I can call you? (Enter skips.)" };
  return { name: n };
}

export async function setup(o: SetupOptions = {}): Promise<number> {
  const io = o.io ?? ttyIO(), home = o.home ?? defaultHome(), env = o.env ?? process.env; let prefs = loadPrefs(home);
  const save = () => savePrefs(prefs = { ...prefs, setup: { at: new Date().toISOString(), version: VERSION } }, home);
  const skipped = () => { save(); say("Skipped the rest. Run elakyn setup whenever you like."); return 0; };

  say(prefs.name ? `Hi again, ${prefs.name}. Let's check you're set.` : "Hi, I'm Kin. A few quick things and you're set.");
  if (io.interactive) console.log(c.dim("  Enter keeps what's there. Esc skips the rest.\n"));

  // 1. your name
  const before = prefs.name;
  if (o.name) prefs = { ...prefs, name: o.name.trim().slice(0, 60) };
  else if (io.interactive) for (let q = "What should I call you?", tries = 0; ; tries++) {
    const n = await io.ask(q, prefs.name); if (n === null) return skipped(); if (!n.trim()) break;
    const c = checkName(n); if (c.name) { prefs = { ...prefs, name: c.name }; break; }
    if (tries >= 2) { say("I'll skip the name for now. Run elakyn setup to set it later."); break; }
    q = c.why!; // a sentence typed here (the live test pasted a task) is asked about again, kindly
  }
  save(); if (prefs.name && prefs.name !== before && io.interactive) say(`Nice to meet you, ${prefs.name}.`);

  // 2. a brain, local first (the OpenCode way: pick a provider, then a model; Enter keeps what you have)
  const a = o.accounts ?? new Accounts({ home, keyring: defaultKeyring(home) });
  console.log(`\n${c.madder("◆")} ${c.bold("A brain to think with")}`);
  const r = await brain(a, io, o.install); if (r === null) return skipped();

  // 3. the fence
  console.log(`\n${c.madder("◆")} ${c.bold("The fence")}`);
  let mode: SandboxMode = "workspace"; try { mode = modeFrom(process.env.ELAKYN_SANDBOX ?? prefs.sandbox); } catch {}
  const d = detectSandbox(true);
  if (mode === "off") console.log(`  ${mark.warn()} The sandbox is off in your config, so my tools run with your full access. /sandbox workspace turns it back on.`);
  else if (d.backend === "none") console.log(`  ${mark.fail()} No OS sandbox here (${d.detail.replace(/\s*\(.*\)$/, "")}). I won't start my tools until there is one.\n    ${c.dim("→ " + fenceFix(d.detail))}`);
  else { const e = o.escape === false ? { ok: true, detail: "escape test skipped" } : escapeTest(d.backend);
    console.log(`  ${e.ok ? mark.ok() : mark.fail()} ${d.backend === "bwrap" ? "bubblewrap" : "Seatbelt"}: ${e.ok ? "commands my tools run stay in the project and can't read your keys" : e.detail}${e.ok ? c.dim(` (${e.detail})`) : ""}`); }

  // 4. one deep scan, then you choose what Kin controls (read-only: nothing is started or sent)
  console.log(`\n${c.madder("◆")} ${c.bold("What's on this machine")}`);
  console.log("  Kin is one assistant. Underneath, she can drive tools from the agents you already have, each call through");
  console.log("  her Gate and inside the fence. Here's everything I found:");
  const cwd = o.cwd ?? process.cwd(), sc = await deepScan(a, { cwd, env, home });
  for (const l of sc.local) console.log(`  ${mark.ok()} ${"brain".padEnd(9)} ${l.id}: ${l.models.slice(0, 4).join(", ") || "no models"}${c.dim(" (local)")}`);
  for (const k of sc.envKeys) console.log(`  ${mark.ok()} ${"key".padEnd(9)} ${k.provider} ${c.dim(`from ${k.variable} (the value stays with you)`)}`);
  for (const x of sc.agents) { const lic = AGENTS.find(y => y.id === x.id)?.license;
    const role = x.drives ? (x.installed ? `provides ${x.drives}` : `would provide ${x.drives}`) : "installable; Kin doesn't drive it yet";
    console.log(`  ${x.installed ? mark.ok() : mark.none()} ${x.id.padEnd(9)} ${(x.installed ? x.version ?? "installed" : "not installed").padEnd(14)} ${c.dim(`${x.name}${lic ? ` (${lic})` : ""}: ${role}`)}`);
    if (x.mcp.length) console.log(`  ${" ".repeat(12)}${c.dim(`its MCP servers: ${x.mcp.join(", ")}`)}`); }
  console.log(`  ${sc.fence.startsWith("none") ? mark.fail() : mark.ok()} ${"fence".padEnd(9)} ${sc.fence}`);
  const control = { ...defaultControl(sc), ...(prefs.control ?? {}) }, ids = Object.keys(control);
  if (ids.length && io.interactive) {
    console.log(`\n  ${c.bold("What may Kin control?")}`);
    ids.forEach((id, i) => console.log(`    ${c.madder(String(i + 1))}  [${control[id] ? "x" : " "}] ${id}${sc.agents.find(x => x.id === id)?.drives ? "" : c.dim(" (listed; she can't drive it yet)")}`));
    const t = await io.ask("Numbers to switch on or off (Enter keeps these)", ""); if (t === null) return skipped();
    for (const n of t.split(/[\s,]+/).filter(Boolean)) { const id = ids[Number(n) - 1]; if (id) control[id] = !control[id]; }
  }
  prefs = { ...prefs, control }; save();
  const off = ids.filter(id => !control[id]); if (off.includes("hermes")) console.log(`  ${mark.warn()} Kin won't start Hermes Agent's tools, so she can chat but not edit, search or run commands. elakyn setup changes it.`);
  const missing = sc.agents.filter(x => !x.installed).map(x => x.id);
  if (missing.length && io.interactive) {
    const ans = await io.ask(`Add one? (${missing.join(", ")})`, ""); if (ans === null) return skipped();
    if (ans) { if (AGENTS.some(x => x.id === ans.toLowerCase())) await spoolAdd(ans, io, o.install, env); else console.log(`  No agent called ${ans}. Later: elakyn spool add <agent>`); }
  } else if (missing.includes("hermes")) console.log(`  Kin edits, searches and runs commands with Hermes Agent's tools. Add them: elakyn spool add hermes`);

  save();
  console.log(""); say(`All set${prefs.name ? `, ${prefs.name}` : ""}. Open a project folder and type elakyn. If something feels off, elakyn doctor will say what.`);
  return 0;
}

/** The brain step, alone: shown by setup and by the app's first launch. null = Esc. */
export const RECOMMENDED_LOCAL = "qwen3:14b"; // a suggestion, re-checked live: hands only count as ok once a tool call works
export async function brain(a: Accounts, io: IO, install?: (cmd: string) => number): Promise<string | undefined | null> {
  const now = a.defaultModel; if (now) console.log(`  ${mark.ok()} thinking with ${now}`);
  const local = await a.probeLocal().catch(() => [] as string[]);
  const keyed = a.providers().filter(p => !p.local && a.connected(p.id));
  const opts: { label: string; run: () => Promise<string | undefined | null> }[] = [];
  for (const id of local) opts.push({ label: `${a.provider(id)?.name ?? id}, on this machine (no key, nothing leaves it)`, run: () => pickModel(a, io, id) });
  if (!local.length) opts.push({ label: `Install Ollama and ${RECOMMENDED_LOCAL} (local, free, asks before it runs anything)`, run: async () => {
    const ok = await io.confirm(`Run Ollama's installer, then "ollama pull ${RECOMMENDED_LOCAL}"?`); if (ok === null) return null; if (!ok) return undefined;
    const run = install ?? ((cmd: string) => (Bun.spawnSync(["sh", "-c", cmd], { stdio: ["inherit", "inherit", "inherit"] }).exitCode ?? 1));
    if (run(process.platform === "darwin" ? "brew install ollama || true" : "curl -fsSL https://ollama.com/install.sh | sh") !== 0) { console.log(`  ${mark.warn()} Ollama didn't install. See https://ollama.com/download`); return undefined; }
    if (run(`ollama pull ${RECOMMENDED_LOCAL}`) !== 0) { console.log(`  ${mark.warn()} The pull didn't finish. Later: ollama pull ${RECOMMENDED_LOCAL}`); return undefined; }
    await a.probeLocal(3000); return a.connected("ollama") ? pickModel(a, io, "ollama", `ollama/${RECOMMENDED_LOCAL}`) : undefined; } });
  for (const p of keyed) opts.push({ label: `${p.name} (your key is saved)`, run: () => pickModel(a, io, p.id) });
  opts.push({ label: "Your own key: OpenAI, Anthropic, OpenRouter, Groq, Google and more", run: async () => {
    const id = await pickProvider(a, io); if (!id) return id;
    const res = await loginProvider(a, id, "default", q => io.secret(q)).catch((e: any) => ({ ok: false, line: String(e.message ?? e) }));
    console.log(`  ${res.ok ? mark.ok() : mark.warn()} ${res.line}`); return res.ok ? pickModel(a, io, id) : undefined; } });
  if (!io.interactive) { if (!now) console.log(`  ${mark.warn()} no brain yet. Start Ollama or LM Studio, or: elakyn auth login <provider>`); return now; }
  opts.forEach((x, i) => console.log(`    ${c.madder(String(i + 1))}  ${x.label}`));
  const ans = await io.ask(now ? "Change it? (number, Enter keeps it)" : "Which one?", now ? "" : "1"); if (ans === null) return null;
  if (!ans) return now; const o = opts[Number(ans) - 1]; if (!o) { console.log(`  No option ${ans}.`); return now; }
  return o.run();
}
/** OpenCode-style provider search: type to filter, popular first. */
async function pickProvider(a: Accounts, io: IO): Promise<string | undefined | null> {
  const all = a.providers().filter(p => !p.local).sort((x, y) => (y.popular ?? 0) - (x.popular ?? 0));
  for (;;) { const q = await io.ask("Search providers (Enter for the popular ones)", ""); if (q === null) return null;
    const hits = all.filter(p => !q || `${p.id} ${p.name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 9);
    if (!hits.length) { console.log(`  Nothing matches ${q}.`); continue; }
    hits.forEach((p, i) => console.log(`    ${c.madder(String(i + 1))}  ${p.name.padEnd(20)}${c.dim(p.id)}`));
    const n = await io.ask("Which one? (number, or search again)", ""); if (n === null) return null;
    if (/^\d+$/.test(n) && hits[Number(n) - 1]) return hits[Number(n) - 1].id; if (!n) return undefined; }
}
async function pickModel(a: Accounts, io: IO, id: string, def?: string): Promise<string | undefined | null> {
  const ms = (await a.models(id).catch(() => [] as string[])).slice(0, 12); if (!ms.length) { console.log(`  ${mark.warn()} ${id} lists no models yet.`); return undefined; }
  ms.forEach((m, i) => console.log(`    ${c.madder(String(i + 1))}  ${m}`));
  const n = await io.ask("Which model?", String(Math.max(1, ms.indexOf(def ?? "") + 1))); if (n === null) return null;
  const m = /^\d+$/.test(n) ? ms[Number(n) - 1] : ms.find(x => x === n || x.endsWith("/" + n)); if (!m) return undefined;
  a.setDefault(m); console.log(`  ${mark.ok()} thinking with ${m}`);
  // a local model gets a live tool-call check (small ones often fake calls). Only for models on this machine, the same
  // hosts probeLocal already asks; a hosted model is never called from setup.
  if (a.provider(id)?.local && process.env.ELAKYN_NO_TOOLCHECK !== "1") {
    console.log(`  ${c.dim("checking that it can really use tools (one short private question)…")}`);
    const route = a.route(m), r = await checkToolUse(brainFor(route), { signal: AbortSignal.timeout(120_000) });
    console.log(`  ${r.ok ? mark.ok() : mark.warn()} ${describeToolCheck(m, r)}`);
    // kept where hand_off reads it: without this a small local model never qualified, and every hand-off stayed with Kin
    await keepToolCheck(a.home, m, route, r, { local: true }).catch(() => {});
  }
  return m;
}

export async function setupCommand(argv: string[]): Promise<number> {
  const non = hasFlag(argv, "--non-interactive", "-y") || !process.stdin.isTTY;
  return setup({ io: ttyIO(!non), name: flagValue(argv, "--name") });
}
