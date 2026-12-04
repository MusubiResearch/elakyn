// elakyn setup: a short first run in the terminal. Your name, a provider key into the keychain, the fence, the agents.
// Re-runnable (it shows what's already set and Enter keeps it), and Esc at any question skips the rest.
// Without a terminal (or with --non-interactive) it asks nothing: it saves --name if given and reports the rest.
import { Accounts, defaultHome, defaultKeyring, detectSandbox, escapeTest, fenceFix, modeFrom, type SandboxMode } from "../../../kin/src/index.ts";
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

  // 2. a provider, through the same path as `elakyn auth login` (key hidden, into the keychain, then checked)
  const a = o.accounts ?? new Accounts({ home, keyring: defaultKeyring(home) });
  const connected = a.providers().filter(p => !p.local && a.connected(p.id)).map(p => p.name);
  console.log(`\n${c.madder("◆")} ${c.bold("A model to think with")}`);
  if (connected.length) console.log(`  ${mark.ok()} connected: ${connected.join(", ")}`);
  if (io.interactive) {
    const pick = a.providers().filter(p => !p.local).slice(0, 8);
    pick.forEach((p, i) => console.log(`    ${c.madder(String(i + 1))}  ${p.name.padEnd(16)}${a.connected(p.id) ? c.green(" ✓") : ""}`));
    console.log(c.dim("    or type any provider id · Enter to skip · Ollama and LM Studio are found on their own"));
    const ans = await io.ask("Which one?"); if (ans === null) return skipped();
    const p = /^\d+$/.test(ans) ? pick[Number(ans) - 1] : ans ? a.catalog.find(ans) ?? a.provider(ans) : undefined;
    if (ans && !p) console.log(`  No provider called ${ans}. Later: elakyn auth login`);
    if (p) { try { const r = await loginProvider(a, p.id, "default", q => io.secret(q)); console.log(`  ${r.ok ? mark.ok() : mark.warn()} ${r.line}`); }
      catch (e: any) { console.log(`  ${mark.warn()} ${e.message ?? e}`); } }
  } else if (!connected.length) console.log(`  ${mark.warn()} none yet. Connect one: elakyn auth login <provider>`);

  // 3. the fence
  console.log(`\n${c.madder("◆")} ${c.bold("The fence")}`);
  let mode: SandboxMode = "workspace"; try { mode = modeFrom(process.env.ELAKYN_SANDBOX ?? prefs.sandbox); } catch {}
  const d = detectSandbox(true);
  if (mode === "off") console.log(`  ${mark.warn()} The sandbox is off in your config, so spools run with your full access. /sandbox workspace turns it back on.`);
  else if (d.backend === "none") console.log(`  ${mark.fail()} No OS sandbox here (${d.detail.replace(/\s*\(.*\)$/, "")}). I won't start a spool until there is one.\n    ${c.dim("→ " + fenceFix(d.detail))}`);
  else { const e = o.escape === false ? { ok: true, detail: "escape test skipped" } : escapeTest(d.backend);
    console.log(`  ${e.ok ? mark.ok() : mark.fail()} ${d.backend === "bwrap" ? "bubblewrap" : "Seatbelt"}: ${e.ok ? "commands a spool runs stay in the project and can't read your keys" : e.detail}${e.ok ? c.dim(` (${e.detail})`) : ""}`); }

  // 4. agents
  console.log(`\n${c.madder("◆")} ${c.bold("Agents on this machine")}`);
  const found = findAgents(o.cwd ?? process.cwd());
  for (const f of found) console.log(`  ${f.path ? mark.ok() : mark.none()} ${f.id.padEnd(9)} ${f.path ? f.version ?? "" : c.dim("not installed")}`);
  const missing = found.filter(f => !f.path).map(f => f.id);
  if (missing.length && io.interactive) {
    const ans = await io.ask(`Add one? (${missing.join(", ")})`, ""); if (ans === null) return skipped();
    if (ans) { if (AGENTS.some(x => x.id === ans.toLowerCase())) await spoolAdd(ans, io, o.install); else console.log(`  No agent called ${ans}. Later: elakyn spool add <agent>`); }
  } else if (missing.length === AGENTS.length) console.log(`  Add one when you like: elakyn spool add opencode`);

  save();
  console.log(""); say(`All set${prefs.name ? `, ${prefs.name}` : ""}. Open a project folder and type elakyn. If something feels off, elakyn doctor will say what.`);
  return 0;
}

export async function setupCommand(argv: string[]): Promise<number> {
  const non = hasFlag(argv, "--non-interactive", "-y") || !process.stdin.isTTY;
  return setup({ io: ttyIO(!non), name: flagValue(argv, "--name") });
}
