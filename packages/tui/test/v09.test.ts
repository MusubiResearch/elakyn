// v0.9 "Threaded": elakyn doctor, elakyn setup (non-interactive and scripted), spool add, and fence-first.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { doctor } from "../src/cli/doctor.ts";
import { setup } from "../src/cli/setup.ts";
import { spoolAdd } from "../src/cli/spool.ts";
import type { IO } from "../src/cli/term.ts";
import { VERSION } from "../src/version.ts";
import { openCode, DevCore, detectSandbox, FenceError } from "../../kin/src/index.ts";

const MAIN = resolve(import.meta.dir, "../src/main.ts");
let dir = "", home = "", bin = "", proj = "", tools = "", saved: Record<string, string | undefined> = {};
const keep = ["ELAKYN_SANDBOX_BACKEND", "ELAKYN_SANDBOX", "ELAKYN_KEYRING", "PATH", "ELAKYN_HOME"];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "elakyn-v09-")); home = join(dir, ".elakyn"); bin = join(dir, "agents"); mkdirSync(bin); proj = join(dir, "proj"); mkdirSync(proj);
  tools = join(dir, "tools"); mkdirSync(tools); symlinkSync("/bin/sh", join(tools, "sh"));
  // Decoys sit on the real PATH for the whole file. Doctor and setup must not see them unless a test puts them on the PATH it injects.
  const decoy = join(dir, "decoy"); mkdirSync(decoy);
  for (const name of ["hermes", "opencode"]) writeFileSync(join(decoy, name), `#!/bin/sh\necho "${name} 9.9.9"\n`, { mode: 0o755 });
  saved = Object.fromEntries(keep.map(k => [k, process.env[k]])); process.env.ELAKYN_KEYRING = "file"; process.env.ELAKYN_HOME = home;
  process.env.PATH = `${decoy}${saved.PATH ? `:${saved.PATH}` : ""}`;
});
const cwd0 = process.cwd();
afterEach(() => { process.chdir(cwd0); for (const k of keep) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]); detectSandbox(true); });
const agentBin = (name: string, version: string) => writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} ${version}"\n`, { mode: 0o755 });
/** PATH is only the stubs this test made, plus a sh. Never the machine's PATH, so a real hermes or opencode can't leak in. */
const env = (extra: Record<string, string> = {}) => ({ HOME: dir, PATH: `${bin}:${tools}`, ...extra });
const check = (r: ReturnType<typeof doctor>, id: string) => r.checks.find(c => c.id === id)!;
const silent = <T>(f: () => Promise<T>) => async () => { const log = console.log; console.log = () => {}; try { return await f(); } finally { console.log = log; } };

// ---- doctor
test("doctor: every check is ok, warn or fail with a fix; no sandbox is a fail and the CLI exits 1", () => {
  process.env.ELAKYN_SANDBOX_BACKEND = "none";
  const r = doctor({ home, env: env(), cwd: proj });
  expect(r.version).toBe(VERSION); expect(r.checks.map(c => c.id)).toEqual(["version", "path", "fence", "keychain", "providers", "agents", "home", "disk"]);
  for (const c of r.checks) { expect(["ok", "warn", "fail"]).toContain(c.status); if (c.status !== "ok") expect(c.fix ?? "").not.toBe(""); }
  expect(check(r, "fence").status).toBe("fail"); expect(r.ok).toBe(false);
  expect(check(r, "path").status).toBe("warn"); expect(check(r, "providers").status).toBe("warn"); expect(check(r, "agents").status).toBe("warn");
  expect(check(r, "agents").detail).not.toContain("9.9.9");
  const cli = spawnSync(process.execPath, [MAIN, "doctor", "--json"], { encoding: "utf8", env: { ...env(), ELAKYN_HOME: home, ELAKYN_SANDBOX_BACKEND: "none", ELAKYN_KEYRING: "file" } });
  expect(cli.status).toBe(1); const j = JSON.parse(cli.stdout); expect(j.ok).toBe(false); expect(j.checks.find((c: any) => c.id === "fence").status).toBe("fail");
  expect(j.checks.find((c: any) => c.id === "agents").detail).not.toContain("9.9.9");
  const txt = spawnSync(process.execPath, [MAIN, "doctor"], { encoding: "utf8", env: { ...env(), ELAKYN_HOME: home, ELAKYN_SANDBOX_BACKEND: "none", ELAKYN_KEYRING: "file", NO_COLOR: "1" } });
  expect(txt.status).toBe(1); expect(txt.stdout).toContain("✗ fence"); expect(txt.stdout).toContain("→ ");
});

test("doctor: finds agents with versions, keys from the environment, and a healthy PATH", () => {
  agentBin("opencode", "1.4.2"); agentBin("claude", "2.1.0");
  mkdirSync(join(home, "bin"), { recursive: true, mode: 0o700 }); chmodSync(home, 0o700); writeFileSync(join(dir, "elakyn-real"), "#!/bin/sh\n", { mode: 0o755 });
  symlinkSync(join(dir, "elakyn-real"), join(home, "bin/elakyn"));
  const r = doctor({ home, env: env({ PATH: `${join(home, "bin")}:${bin}:${tools}`, ANTHROPIC_API_KEY: "sk-ant-test" }), cwd: proj, escape: false });
  expect(check(r, "agents").status).toBe("ok"); expect(check(r, "agents").detail).toContain("opencode 1.4.2"); expect(check(r, "agents").detail).toContain("claude 2.1.0");
  expect(check(r, "agents").detail).not.toContain("9.9.9");
  expect(check(r, "providers").status).toBe("ok"); expect(check(r, "providers").detail).toContain("anthropic (env)");
  expect(check(r, "path").status).toBe("ok");
  // an older elakyn earlier on PATH is called out
  mkdirSync(join(dir, ".local/bin"), { recursive: true }); writeFileSync(join(dir, ".local/bin/elakyn"), "#!/bin/sh\n", { mode: 0o755 });
  const r2 = doctor({ home, env: env({ PATH: `${join(dir, ".local/bin")}:${join(home, "bin")}:${tools}` }), cwd: proj, escape: false });
  expect(check(r2, "path").status).toBe("warn"); expect(check(r2, "path").fix).toContain("0.8 launcher");
});

test("doctor: loose permissions in ~/.elakyn are a fail; sandbox off in config is a warning", () => {
  mkdirSync(home, { mode: 0o700 }); chmodSync(home, 0o700); writeFileSync(join(home, "memory.json"), "[]", { mode: 0o644 }); chmodSync(join(home, "memory.json"), 0o644);
  writeFileSync(join(home, "tui.json"), JSON.stringify({ sandbox: "off" }), { mode: 0o600 });
  process.env.ELAKYN_SANDBOX_BACKEND = "none"; delete process.env.ELAKYN_SANDBOX;
  const r = doctor({ home, env: env(), cwd: proj, escape: false });
  expect(check(r, "home").status).toBe("fail"); expect(check(r, "home").fix).toContain("go-rwx");
  // with a sandbox present the off switch is the warning; without one it's the missing fence that fails
  expect(check(r, "fence").status).toBe("fail");
  chmodSync(home, 0o755); expect(check(doctor({ home, env: env(), cwd: proj, escape: false }), "home").fix).toContain("chmod 700");
  // where a sandbox exists (CI installs bubblewrap), turning it off in config is the warning
  delete process.env.ELAKYN_SANDBOX_BACKEND;
  if (detectSandbox(true).backend !== "none") { const f = check(doctor({ home, env: env(), cwd: proj, escape: false }), "fence"); expect(f.status).toBe("warn"); expect(f.detail).toContain("off in your config"); }
});

// ---- setup
test("setup --non-interactive asks nothing, saves the name owner-only, and reports fence and agents", () => {
  agentBin("hermes", "0.6.0");
  const r = spawnSync(process.execPath, [MAIN, "setup", "--non-interactive", "--name", "Ada"], { encoding: "utf8", env: { ...env(), ELAKYN_HOME: home, ELAKYN_KEYRING: "file", ELAKYN_SANDBOX_BACKEND: "none", NO_COLOR: "1" }, timeout: 20000 });
  expect(r.status).toBe(0);
  for (const s of ["A brain to think with", "The fence", "What's on this machine", "hermes", "All set, Ada"]) expect(r.stdout).toContain(s);
  expect(r.stdout).toContain("I won't start my tools until there is one");
  // the plain explanation: one assistant, open-source agents' tools underneath, and each one's install state
  expect(r.stdout).toContain("Kin is one assistant"); expect(r.stdout).toContain("Hermes Agent (MIT): provides file editing");
  expect(r.stdout).toMatch(/hermes\s+0\.6\.0/); expect(r.stdout).not.toContain("9.9.9");
  expect(r.stdout).toMatch(/opencode\s+not installed\s+OpenCode \(MIT\): would provide code search/);
  const p = JSON.parse(readFileSync(join(home, "tui.json"), "utf8")); expect(p.name).toBe("Ada"); expect(p.setup.version).toBe(VERSION);
  expect(statSync(join(home, "tui.json")).mode & 0o777).toBe(0o600); expect(statSync(home).mode & 0o777).toBe(0o700);
  // re-runnable: it greets you back
  const again = spawnSync(process.execPath, [MAIN, "setup", "--non-interactive"], { encoding: "utf8", env: { ...env(), ELAKYN_HOME: home, ELAKYN_KEYRING: "file", NO_COLOR: "1" } });
  expect(again.status).toBe(0); expect(again.stdout).toContain("Hi again, Ada");
});

/** A scripted person at the keyboard: answers in order; null is Esc. */
const scripted = (answers: (string | null)[], confirms: (boolean | null)[] = []): IO & { asked: string[] } => {
  const asked: string[] = [];
  const next = <T>(a: T[], d: T) => a.length ? a.shift() as T : d;
  return { interactive: true, asked, ask: async q => { asked.push(q); return next(answers, ""); }, confirm: async q => { asked.push(q); return next(confirms, false); }, secret: async q => { asked.push(q); return null; } };
};

test("setup, interactively: name, skip the provider, offer an agent, and never install without a yes", silent(async () => {
  process.env.ELAKYN_SANDBOX_BACKEND = "none"; agentBin("npm", "10.0.0");
  const ran: string[] = []; const io = scripted(["Grace", "", "codex"], [false]);
  expect(await setup({ io, home, cwd: proj, escape: false, env: env(), install: c => { ran.push(c); return 0; } })).toBe(0);
  expect(JSON.parse(readFileSync(join(home, "tui.json"), "utf8")).name).toBe("Grace");
  expect(io.asked.some(q => /Run it now/.test(q))).toBe(true); expect(ran).toEqual([]);
  // and with a yes, it runs exactly the official command
  const io2 = scripted(["", "", "codex"], [true]);
  await setup({ io: io2, home, cwd: proj, escape: false, env: env(), install: c => { ran.push(c); return 0; } });
  expect(ran).toEqual(["npm install -g @openai/codex"]);
}));

test("setup: a sentence typed as the name is asked about again, kindly, and the short answer is kept", silent(async () => {
  process.env.ELAKYN_SANDBOX_BACKEND = "none";
  const io = scripted(["The test in this project fails. Find the bug, fix it, run npm test", "Pablo", null]);
  expect(await setup({ io, home, cwd: proj, escape: false, env: env() })).toBe(0);
  expect(io.asked[1]).toMatch(/looks like a sentence/); expect(JSON.parse(readFileSync(join(home, "tui.json"), "utf8")).name).toBe("Pablo");
}));

test("setup: Esc at any question skips the rest and still saves what was answered", silent(async () => {
  process.env.ELAKYN_SANDBOX_BACKEND = "none";
  const io = scripted([null]); expect(await setup({ io, home, cwd: proj, escape: false, env: env() })).toBe(0);
  expect(io.asked.length).toBe(1); expect(JSON.parse(readFileSync(join(home, "tui.json"), "utf8")).setup.version).toBe(VERSION);
  const io2 = scripted(["Lin", null]); expect(await setup({ io: io2, home, cwd: proj, escape: false, env: env() })).toBe(0);
  expect(io2.asked.length).toBe(2); expect(JSON.parse(readFileSync(join(home, "tui.json"), "utf8")).name).toBe("Lin");
}));

// ---- spool add
test("spool add shows the official command and runs it only after a yes", silent(async () => {
  process.chdir(proj); const ran: string[] = []; const isolated = env();
  const run = (c: string) => { ran.push(c); return 0; };
  expect(await spoolAdd("opencode", scripted([], [false]), run, isolated)).toBe(0); expect(ran).toEqual([]);
  expect(await spoolAdd("opencode", scripted([], [null]), run, isolated)).toBe(0); expect(ran).toEqual([]);           // Esc is a no
  expect(await spoolAdd("opencode", { ...scripted([]), interactive: false }, run, isolated)).toBe(0); expect(ran).toEqual([]); // no terminal: never runs
  expect(await spoolAdd("grok", scripted([], [true]), run, isolated)).toBe(0);
  expect(await spoolAdd("hermes", scripted([], [true]), run, isolated)).toBe(0);
  expect(ran).toEqual(["curl -fsSL https://x.ai/cli/install.sh | bash", "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash"]);
  expect(await spoolAdd("claude", scripted([], [true]), run, isolated)).toBe(1);                                  // npm isn't on this PATH
  agentBin("npm", "10.0.0"); expect(await spoolAdd("claude", scripted([], [true]), run, isolated)).toBe(0); expect(ran.at(-1)).toBe("npm install -g @anthropic-ai/claude-code");
  agentBin("opencode", "1.4.2"); const io = scripted([], [true]); expect(await spoolAdd("opencode", io, run, isolated)).toBe(0); expect(io.asked).toEqual([]); // already here: nothing to ask
  expect(await spoolAdd("cursor", scripted([]), run, isolated)).toBe(1);
}));

// ---- fence-first, through the OpenCode spool the TUI uses
test("fence-first: the OpenCode spool won't start unfenced, and says why and what to do", async () => {
  process.env.ELAKYN_SANDBOX_BACKEND = "none"; detectSandbox(true);
  const s = openCode({ cwd: proj, core: new DevCore(dir), bin: process.execPath, sandboxMode: "workspace" });
  let err: any; try { await s.start(); } catch (e) { err = e; }
  expect(err).toBeInstanceOf(FenceError); expect(err.code).toBe("UNFENCED");
  expect(err.message).toContain("I won't start opencode without a fence"); expect(err.message).toContain("elakyn --unsafe"); expect(err.message).toContain("/sandbox off");
  expect(s.fence).toBeUndefined();
  const strict = openCode({ cwd: proj, core: new DevCore(dir), bin: process.execPath, sandboxMode: "strict", unsafe: true });
  await expect(strict.start()).rejects.toThrow(/Strict mode needs an OS sandbox/);
});

test("--help lists the new commands; --version is the release", () => {
  const h = spawnSync(process.execPath, [MAIN, "--help"], { encoding: "utf8" }).stdout;
  for (const c of ["elakyn setup", "elakyn doctor", "elakyn spool add", "elakyn update", "elakyn uninstall", "--unsafe"]) expect(h).toContain(c);
  expect(spawnSync(process.execPath, [MAIN, "--version"], { encoding: "utf8" }).stdout.trim()).toBe(`elakyn ${VERSION}`);
  expect(existsSync(join(home, "never-made"))).toBe(false);
});
