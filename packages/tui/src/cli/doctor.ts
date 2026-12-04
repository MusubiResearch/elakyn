// elakyn doctor: is this install healthy? Each check is ✓, ⚠ or ✗ with one line on how to fix it. Exits 1 on any ✗.
// Offline: it reads files, looks at PATH, runs the agents' --version and a fenced escape test. Nothing leaves the machine.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, statfsSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { defaultHome, defaultKeyring, detectSandbox, modeFrom, escapeTest, fenceFix, Catalog, type SandboxMode } from "../../../kin/src/index.ts";
import { VERSION, TARGET } from "../version.ts";
import { findAgents } from "./agents.ts";
import { loadInstall, loadPrefs } from "./prefs.ts";
import { c, mark } from "./term.ts";

export type Status = "ok" | "warn" | "fail";
export interface Check { id: string; status: Status; title: string; detail: string; fix?: string; data?: unknown }
export interface Report { version: string; channel: string; target: string; ok: boolean; checks: Check[] }
export interface DoctorOptions { home?: string; env?: NodeJS.ProcessEnv; cwd?: string; escape?: boolean }

const tilde = (p: string, env: NodeJS.ProcessEnv) => { const h = env.HOME ?? homedir(); return h && p.startsWith(h + "/") ? "~" + p.slice(h.length) : p; };
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const mb = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`;
const which = (bin: string, env: NodeJS.ProcessEnv) => (env.PATH ?? "").split(delimiter).filter(d => d && isAbsolute(d)).map(d => join(d, bin))
  .filter(p => { try { return statSync(p).isFile(); } catch { return false; } });

export function doctor(o: DoctorOptions = {}): Report {
  const env = o.env ?? process.env, home = o.home ?? defaultHome(), bin = join(home, "bin"), checks: Check[] = [];
  const inst = loadInstall(home), prefs = loadPrefs(home), channel = inst.channel ?? "stable", t = (p: string) => tilde(p, env);
  const add = (c: Check) => checks.push(c);

  // 1. version and channel
  add({ id: "version", status: "ok", title: "version", detail: `elakyn ${VERSION} (${TARGET === "source" ? "from source" : `${channel}, ${TARGET}`})`,
    data: { version: VERSION, channel, target: TARGET, installed: inst.version } });

  // 2. PATH: our bin folder on it, and nothing older in front of it
  { const link = join(bin, "elakyn"), first = which("elakyn", env)[0], onPath = (env.PATH ?? "").split(delimiter).some(d => real(d) === real(bin));
    if (!existsSync(link)) add({ id: "path", status: "warn", title: "PATH", detail: `no installed binary at ${t(link)}${TARGET === "source" ? " (this is a source run)" : ""}`,
      fix: "Install it: curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash" });
    else if (!onPath) add({ id: "path", status: "warn", title: "PATH", detail: `${t(bin)} isn't on your PATH`, fix: `Open a new terminal, or run: export PATH="${t(bin).replace(/^~/, "$HOME")}:$PATH"` });
    else if (first && real(first) !== real(link)) add({ id: "path", status: "warn", title: "PATH", detail: `another elakyn comes first: ${t(first)}`,
      fix: first.endsWith("/.local/bin/elakyn") ? `That's the old 0.8 launcher. Remove it: rm ${t(first)}` : `Remove it, or put ${t(bin)} earlier in PATH.` });
    else add({ id: "path", status: "ok", title: "PATH", detail: `${t(bin)}/elakyn` }); }

  // 3. the fence: a sandbox exists, the config doesn't switch it off, and a real escape attempt fails
  { let mode: SandboxMode = "workspace"; try { mode = modeFrom(env.ELAKYN_SANDBOX ?? prefs.sandbox); } catch {}
    const d = detectSandbox(true), name = d.backend === "bwrap" ? "bubblewrap" : d.backend === "seatbelt" ? "Seatbelt" : "none";
    if (d.backend === "none") add({ id: "fence", status: "fail", title: "fence", detail: `no OS sandbox: ${d.detail.replace(/\s*\(.*\)$/, "")}. Spools won't start.`, fix: fenceFix(d.detail), data: { backend: d.backend, mode } });
    else if (mode === "off") add({ id: "fence", status: "warn", title: "fence", detail: `${name} is here, but the sandbox is off in your config`, fix: 'Turn it on with /sandbox workspace in the app, or set "sandbox": "workspace" in ~/.elakyn/tui.json', data: { backend: d.backend, mode } });
    else if (o.escape === false) add({ id: "fence", status: "ok", title: "fence", detail: `${name} (${mode})`, data: { backend: d.backend, mode } });
    else { const e = escapeTest(d.backend);
      add({ id: "fence", status: e.ok ? "ok" : "fail", title: "fence", detail: `${name} (${mode}): ${e.detail}`, fix: e.ok ? undefined : "Run elakyn doctor --json and file an issue with the output; spools won't start until this passes.", data: { backend: d.backend, mode, escape: e.ok } }); } }

  // 4. keychain
  { const ring = defaultKeyring(home), cred = join(home, "credentials.json");
    if (ring.name.startsWith("file")) {
      let loose = false; try { loose = (statSync(cred).mode & 0o077) !== 0; } catch {}
      if (loose) add({ id: "keychain", status: "fail", title: "keychain", detail: `${t(cred)} is readable by others`, fix: `chmod 600 ${t(cred)}` });
      else if (process.platform === "linux" && env.DBUS_SESSION_BUS_ADDRESS && !which("secret-tool", env).length)
        add({ id: "keychain", status: "warn", title: "keychain", detail: "keys sit in an owner-only file; this desktop has a keychain I can't reach", fix: "Install secret-tool (apt install libsecret-tools), then log in again." });
      else add({ id: "keychain", status: "ok", title: "keychain", detail: `owner-only file ${t(cred)}${env.ELAKYN_KEYRING === "file" ? " (ELAKYN_KEYRING=file)" : " (no desktop keychain here)"}` });
    } else add({ id: "keychain", status: "ok", title: "keychain", detail: ring.name }); }

  // 5. provider keys: saved accounts (metadata only, no secret is read) and keys in the environment
  { let saved: string[] = []; try { saved = [...new Set((JSON.parse(readFileSync(join(home, "accounts.json"), "utf8")).accounts ?? []).map((a: any) => String(a.provider)))]; } catch {}
    const cat = Catalog.cached(join(home, "cache", "models.json"));
    const fromEnv = cat.all().filter(p => !p.local && p.env.some(v => env[v])).map(p => p.id).filter(id => !saved.includes(id));
    if (env.ELAKYN_API_KEY && env.ELAKYN_BASE_URL) fromEnv.push("ELAKYN_BASE_URL");
    const all = [...saved, ...fromEnv.map(p => `${p} (env)`)];
    add(all.length ? { id: "providers", status: "ok", title: "providers", detail: all.join(", "), data: { saved, env: fromEnv } }
      : { id: "providers", status: "warn", title: "providers", detail: "no provider keys yet", fix: "elakyn auth login anthropic (or openai, openrouter…), or start Ollama", data: { saved, env: [] } }); }

  // 6. agents on PATH
  { const found = findAgents(o.cwd ?? process.cwd(), env), have = found.filter(f => f.path);
    const detail = found.map(f => f.path ? `${f.id} ${f.version ?? ""}`.trim() : `${f.id} –`).join(" · ");
    add(have.length ? { id: "agents", status: "ok", title: "agents", detail, data: found }
      : { id: "agents", status: "warn", title: "agents", detail: "none found (opencode, claude, codex, grok, hermes)", fix: "elakyn spool add opencode", data: found }); }

  // 7. ~/.elakyn permissions: folders 0700, your data 0600
  if (!existsSync(home)) add({ id: "home", status: "warn", title: "~/.elakyn", detail: `${t(home)} doesn't exist yet`, fix: "It's made on first run, or run the installer." });
  else { const bad: string[] = []; let dirMode = statSync(home).mode & 0o777;
    const walk = (dir: string, depth: number) => { if (depth > 3 || bad.length > 20) return;
      for (const n of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, n.name);
        if (depth === 0 && (n.name === "bin" || n.name === "versions" || n.name === "src")) continue; // programs, not your data
        if (n.isSymbolicLink()) continue; const m = statSync(p).mode & 0o777;
        if (m & 0o077) bad.push(t(p)); if (n.isDirectory()) walk(p, depth + 1); } };
    try { walk(home, 0); } catch {}
    if (dirMode & 0o077) add({ id: "home", status: "fail", title: "~/.elakyn", detail: `${t(home)} is open to others (mode ${dirMode.toString(8)})`, fix: `chmod 700 ${t(home)}` });
    else if (bad.length) add({ id: "home", status: "fail", title: "~/.elakyn", detail: `readable by others: ${bad.slice(0, 3).join(", ")}${bad.length > 3 ? ` and ${bad.length - 3} more` : ""}`, fix: `chmod -R go-rwx ${t(home)}` });
    else add({ id: "home", status: "ok", title: "~/.elakyn", detail: `${t(home)} is yours alone (0700/0600)` }); }

  // 8. disk
  try { const s = statfsSync(existsSync(home) ? home : (env.HOME ?? homedir())), free = Number(s.bavail) * Number(s.bsize);
    let used = 0; const du = (d: string, depth: number) => { if (depth > 4) return; try { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name);
      if (n.isDirectory()) du(p, depth + 1); else if (n.isFile()) used += statSync(p).size; } } catch {} };
    if (existsSync(home)) du(home, 0);
    add({ id: "disk", status: free < 200e6 ? "fail" : free < 1e9 ? "warn" : "ok", title: "disk", detail: `${mb(free)} free · ~/.elakyn uses ${mb(used)}`,
      fix: free < 1e9 ? "Free some space; old versions live in ~/.elakyn/versions and can go." : undefined, data: { free, used } });
  } catch { add({ id: "disk", status: "warn", title: "disk", detail: "couldn't read free space" }); }

  return { version: VERSION, channel, target: TARGET, ok: !checks.some(x => x.status === "fail"), checks };
}

export function printReport(r: Report): void {
  console.log(`${c.madder("◆")} ${c.bold("Elakyn doctor")}`);
  for (const x of r.checks) {
    console.log(`  ${mark[x.status]()} ${x.title.padEnd(11)} ${x.detail}`);
    if (x.fix && x.status !== "ok") console.log(`  ${" ".repeat(13)}${c.dim("→ " + x.fix)}`);
  }
  const f = r.checks.filter(x => x.status === "fail").length, w = r.checks.filter(x => x.status === "warn").length;
  console.log(`${c.madder("◆")} ${f ? `${f} problem${f > 1 ? "s" : ""} to fix${w ? `, ${w} to look at` : ""}.` : w ? `Healthy, with ${w} thing${w > 1 ? "s" : ""} to look at.` : "All good."}`);
}

export async function doctorCommand(argv: string[]): Promise<number> {
  const r = doctor({ escape: !argv.includes("--no-escape-test") });
  if (argv.includes("--json")) console.log(JSON.stringify(r, null, 2)); else printReport(r);
  return r.ok ? 0 : 1;
}
