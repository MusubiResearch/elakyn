// elakyn setup: a short first run in the terminal. Your name, a provider key into the keychain, the fence, and what
// Kin is underneath (one assistant driving open-source agents' tools), with each one's install state.
// Re-runnable (it shows what's already set and Enter keeps it), and Esc at any question skips the rest.
// Without a terminal (or with --non-interactive) it asks nothing: it saves --name if given and reports the rest.
import { Accounts, defaultHome, defaultKeyring, detectSandbox, escapeTest, fenceFix, findHermesPython, modeFrom, type SandboxMode } from "../../../kin/src/index.ts";
import { VERSION } from "../version.ts";
import { AGENTS, findAgents } from "./agents.ts";
import { loginProvider } from "./auth.ts";
import { loadPrefs, savePrefs } from "./prefs.ts";
import { spoolAdd } from "./spool.ts";
import { c, flagValue, hasFlag, mark, say, ttyIO, type IO } from "./term.ts";

export interface SetupOptions { io?: IO; home?: string; name?: string; cwd?: string; escape?: boolean; accounts?: Accounts; install?: (cmd: string) => number }

export async function setup(o: SetupOptions = {}): Promise<number> {
  const io = o.io ?? ttyIO(), home = o.home ?? defaultHome(); let prefs = loadPrefs(home);
  const save = () => savePrefs(prefs = { ...prefs, setup: { at: new Date().toISOString(), version: VERSION } }, home);
  const skipped = () => { save(); say("Skipped the rest. Run elakyn setup whenever you like."); return 0; };

  say(prefs.name ? `Hi again, ${prefs.name}. Let's check you're set.` : "Hi, I'm Kin. A few quick things and you're set.");
  if (io.interactive) console.log(c.dim("  Enter keeps what's there. Esc skips the rest.\n"));

  // 1. your name
  const before = prefs.name;
  if (o.name) prefs = { ...prefs, name: o.name.trim().slice(0, 60) };
  else if (io.interactive) { const n = await io.ask("What should I call you?", prefs.name); if (n === null) return skipped(); if (n) prefs = { ...prefs, name: n.slice(0, 60) }; }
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

  // 4. one assistant: what's underneath, and what's installed
  console.log(`\n${c.madder("◆")} ${c.bold("One assistant")}`);
  console.log("  Kin is one assistant, and you only ever talk to her. Underneath, she drives tools from open-source");
  console.log("  agents as parts of herself: every call goes through her Gate and runs inside the fence. Here's what");
  console.log("  each one gives her on this machine:");
  const cwd = o.cwd ?? process.cwd(), found = findAgents(cwd);
  // Hermes counts as installed when Kin can find the Python it lives in (ELAKYN_HERMES_PYTHON, or the hermes command)
  const hermesPy = (() => { try { return findHermesPython(cwd); } catch { return undefined; } })();
  for (const f of found) if (f.id === "hermes" && !f.path && hermesPy) { f.path = hermesPy; f.version = "installed"; }
  const order = [...found].sort((x, y) => Number(!!AGENTS.find(a => a.id === y.id)?.drives) - Number(!!AGENTS.find(a => a.id === x.id)?.drives));
  for (const f of order) { const a = AGENTS.find(x => x.id === f.id)!, who = `${a.name}${a.license ? ` (${a.license})` : ""}`;
    const role = a.drives ? (f.path ? `provides ${a.drives}` : `would provide ${a.drives}`) : "installable; Kin doesn't drive it yet";
    console.log(`  ${f.path ? mark.ok() : mark.none()} ${f.id.padEnd(9)} ${(f.path ? f.version ?? "installed" : "not installed").padEnd(14)} ${c.dim(`${who}: ${role}`)}`); }
  const missing = found.filter(f => !f.path).map(f => f.id);
  if (missing.length && io.interactive) {
    const ans = await io.ask(`Add one? (${missing.join(", ")})`, ""); if (ans === null) return skipped();
    if (ans) { if (AGENTS.some(x => x.id === ans.toLowerCase())) await spoolAdd(ans, io, o.install); else console.log(`  No agent called ${ans}. Later: elakyn spool add <agent>`); }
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
  a.setDefault(m); console.log(`  ${mark.ok()} thinking with ${m}`); return m;
}

export async function setupCommand(argv: string[]): Promise<number> {
  const non = hasFlag(argv, "--non-interactive", "-y") || !process.stdin.isTTY;
  return setup({ io: ttyIO(!non), name: flagValue(argv, "--name") });
}
