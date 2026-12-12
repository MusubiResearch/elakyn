// Open credit: /status's "Built on" section, /status details (the tools behind each ability) and a step's provenance.
// Every value has to come from a live read, so these tests feed in installs, organs and journal entries whose values
// no one would hard-code (a Hermes 1.2.3 under Apache-2.0 from a fork, an OpenCode 9.8.7 under 0BSD, an organ called
// stub-organ in Seatbelt that takes 250 ms) and check the output carries exactly those. Then, where the real parts are
// installed, the values are checked against independent reads (Python's importlib, git, bwrap --version).
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { HERMES_TOOLS, findHermes } from "../src/organs/hermes.ts";
import type { Capability, Organ, OrganHealth, OrganTool, ToolOutput } from "../src/organs/organ.ts";
import { abilitySkills, builtOn, fenceInfo, hermesInstall, noticeLicense, opencodeInstall, stepVia, NOTICE_PATH } from "../src/credits.ts";
import { plainWhy } from "../src/status.ts";
import { detect } from "../src/sandbox.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "elakyn-credits-")));
const w = (p: string, s: string) => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, s); };
const APACHE = "\n                                 Apache License\n                           Version 2.0, January 2004\n";
const MIT = "MIT License\n\nCopyright (c) 2025 Someone\n\nPermission is hereby granted, free of charge, to any person\n";
/** A Hermes install laid out as pip lays it out. */
function fakeHermes(name: string, meta: string, o: { license?: string; direct?: unknown } = {}) {
  const venv = join(root, name), py = join(venv, "bin", "python"); w(py, "#!/bin/sh\nexit 0\n"); chmodSync(py, 0o755);
  const info = join(venv, "lib", "python3.12", "site-packages", `hermes_agent-x.dist-info`);
  w(join(info, "METADATA"), meta + "\n\nlong description\nLicense: not-a-header-anymore\n");
  if (o.license) w(join(info, "licenses", "LICENSE"), o.license);
  if (o.direct) w(join(info, "direct_url.json"), JSON.stringify(o.direct));
  return { ELAKYN_HERMES_PYTHON: py, PATH: "/usr/bin:/bin" } as NodeJS.ProcessEnv;
}

try {
  // ---- 1. Hermes, from its own install: a released version under a licence and source nobody would hard-code
  { const env = fakeHermes("rel", "Metadata-Version: 2.4\nName: hermes-agent\nVersion: 1.2.3\nLicense-Expression: Apache-2.0\nProject-URL: Source, https://example.org/fork/hermes.git", { license: APACHE });
    const i = hermesInstall(root, env);
    assert.equal(i.version, "1.2.3"); assert.equal(i.license, "Apache-2.0"); assert.equal(i.licenseFrom, "its package metadata and LICENSE file agree");
    assert.equal(i.source, "https://example.org/fork/hermes");
    const [h] = await builtOn({ cwd: root, env, notice: "" });
    assert.equal(h.title, "Hermes Agent"); assert.deepEqual(h.lines.slice(0, 2), ["Apache-2.0 · 1.2.3", "https://example.org/fork/hermes"]);
    assert.ok(!/MIT/.test(h.lines.join(" ")), "nothing about Hermes is assumed"); }
  // metadata and LICENSE disagree: said plainly, not smoothed over
  { const env = fakeHermes("odd", "Name: hermes-agent\nVersion: 2.0.0\nLicense-Expression: MIT", { license: APACHE });
    assert.equal(hermesInstall(root, env).license, "MIT (its LICENSE file reads Apache-2.0)"); }
  // ---- 2. an editable install at 0.0.0: the source commit, branch and remote, read from the checkout's .git files
  for (const packed of [false, true]) {
    const src = join(root, packed ? "src-packed" : "src-loose"), sha = packed ? "0123456789abcdef0123456789abcdef01234567" : "fedcba9876543210fedcba9876543210fedcba98";
    w(join(src, ".git", "HEAD"), "ref: refs/heads/trial\n"); w(join(src, ".git", "config"), '[core]\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:someone/hermes-fork.git\n');
    if (packed) w(join(src, ".git", "packed-refs"), `# pack-refs\n${sha} refs/heads/trial\n`); else w(join(src, ".git", "refs", "heads", "trial"), sha + "\n");
    const env = fakeHermes(packed ? "ed2" : "ed1", "Name: hermes-agent\nVersion: 0.0.0\nLicense-Expression: MIT", { license: MIT, direct: { url: `file://${src}`, dir_info: { editable: true } } });
    const [h] = await builtOn({ cwd: root, env, notice: "" });
    assert.deepEqual(h.lines.slice(0, 2), [`MIT · source @ ${sha.slice(0, 8)} (trial), editable install`, "https://github.com/someone/hermes-fork"]); }
  // not installed: said, with the reason
  { const [h] = await builtOn({ cwd: root, env: { PATH: "/nonexistent" }, notice: "" });
    assert.match(h.lines[0], /^not found \(hermes isn't installed/); assert.equal(h.state, "off"); }

  // ---- 3. OpenCode: installed (version and licence from its own package) or not (NOTICE, labelled; or nothing)
  { const pkg = join(root, "oc", "node_modules", "opencode-ai"), bin = join(pkg, "bin", "opencode");
    w(join(pkg, "package.json"), JSON.stringify({ name: "opencode-ai", license: "0BSD" })); w(bin, "#!/bin/sh\necho 'opencode 9.8.7'\n"); chmodSync(bin, 0o755);
    const pathDir = join(root, "oc", "bin"); mkdirSync(pathDir, { recursive: true }); symlinkSync(bin, join(pathDir, "opencode"));
    const env = { PATH: `${pathDir}:/usr/bin:/bin` };
    const proj = join(root, "proj"); mkdirSync(proj); // the binary must live outside the project, or it's refused
    const i = opencodeInstall(proj, env, ""); assert.equal(i.found, true, JSON.stringify(i)); assert.equal(i.version, "9.8.7"); assert.equal(i.license, "0BSD");
    const oc = (await builtOn({ cwd: proj, env, notice: "" })).find(p => p.id === "opencode")!;
    assert.deepEqual(oc.lines, ["0BSD (its package.json (opencode-ai))", `9.8.7 at ${realpathSync(bin)}`, "installed, not started this launch"]); }
  { const notice = "OpenCode (https://opencode.ai)\n  MIT License. Kin's OpenCode spool speaks ACP.\n\nbubblewrap (x)\n  LGPL-2.0-or-later. Used as an external program.\n";
    const oc = (await builtOn({ cwd: root, env: { PATH: "/nonexistent" }, notice })).find(p => p.id === "opencode")!;
    assert.deepEqual(oc.lines, ["MIT (from NOTICE: not installed)", "not installed (elakyn spool add opencode installs it)"]);
    const none = (await builtOn({ cwd: root, env: { PATH: "/nonexistent" }, notice: "" })).find(p => p.id === "opencode")!;
    assert.match(none.lines[0], /^licence not read/, "no install and no NOTICE: no licence is made up"); }
  // the NOTICE this repository ships, read now
  assert.equal(noticeLicense("OpenCode"), "MIT"); assert.equal(noticeLicense("bubblewrap"), "LGPL-2.0-or-later"); assert.equal(noticeLicense("Hermes Agent"), "MIT");
  assert.equal(noticeLicense("Nonexistent Part"), undefined); assert.ok(NOTICE_PATH.endsWith("/NOTICE"));

  // ---- 4. the fence: its version from the binary itself
  { const d = detect();
    if (d.backend === "bwrap") {
      const v = spawnSync("bwrap", ["--version"], { encoding: "utf8" }).stdout.trim().split(/\s+/)[1];
      const f = fenceInfo(process.env, d, undefined, root); assert.equal(f.version, v, "bwrap's own --version");
      const row = (await builtOn({ cwd: root, env: process.env, detected: d })).find(p => p.id === "fence")!;
      assert.equal(row.title, "bubblewrap"); assert.ok(new RegExp(`^${v.replace(/\./g, "\\.")} · LGPL-2\\.[01]-or-later`).test(row.lines[0]), row.lines[0]); // Debian lists 2.0+ or 2.1+ by release
      assert.equal(fenceInfo({ PATH: "/nonexistent" }, d, "", root).version, "not found on PATH");
    }
    const none = (await builtOn({ cwd: root, env: { PATH: "/nonexistent" }, detected: { backend: "none", detail: "bubblewrap isn't installed" }, notice: "" })).find(p => p.id === "fence")!;
    assert.equal(none.lines[0], "no OS sandbox here: bubblewrap isn't installed"); assert.equal(none.state, "down"); }
  // ELAKYN line: the package's own version and licence, and where the credits are
  { const e = (await builtOn({ cwd: root, env: { PATH: "/nonexistent" }, notice: "" })).find(p => p.id === "elakyn")!;
    const pkg = JSON.parse((await import("node:fs")).readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    assert.equal(e.title, "ELAKYN"); assert.deepEqual(e.lines, [`${pkg.version} · ${pkg.license} · credits: NOTICE`, "https://github.com/MusubiResearch/elakyn/blob/main/NOTICE"]); }

  // ---- 5. a step's provenance, from the journal entry the call left
  class Stub implements Organ {
    alive = true; calls = 0; tools: string[]; readonly id: string; readonly fence: { backend: string; mode: string } | undefined; private fenced: boolean; private ms: number;
    constructor(id: string, fence: { backend: string; mode: string } | undefined, fenced: boolean, ms: number, tools = ["write_file", "patch", "read_file", "terminal"]) {
      this.id = id; this.fence = fence; this.fenced = fenced; this.ms = ms; this.tools = tools; }
    async start() {}
    async list_tools(): Promise<OrganTool[]> { return this.tools.map(n => ({ name: n, description: n, parameters: {}, ...(HERMES_TOOLS[n] ?? { capability: "other" as Capability, plan: (a: any) => ({ args: a, effects: [{ t: "read" as const, path: join(root, "x") }] }) }) })); }
    async call_tool(): Promise<ToolOutput> { this.calls++; await new Promise(r => setTimeout(r, this.ms)); return { ok: true, text: '{"bytes_written": 3}' }; }
    async health(): Promise<OrganHealth> { return this.alive ? { ok: true, fenced: this.fenced, why: "ok", tools: this.tools } : { ok: false, fenced: this.fenced, why: "stub stopped (exit 9)", tools: [] }; }
    async stop() {}
  }
  { const core = new DevCore(root), gate = new Gate(core, { async ask() { return "deny"; } });
    const reg = new OrganRegistry({ core, gate, cwd: root, askTrust: false }); const s = new Stub("stub-organ", { backend: "seatbelt", mode: "workspace" }, true, 250); reg.add(s); await reg.start();
    const t0 = performance.now(); const r = await reg.call("write_file", { path: "a.txt", content: "abc" }); const wall = performance.now() - t0;
    const e = r.entry!; assert.deepEqual(core.read()[e.seq], e, "the row reads the journal's own entry");
    const ms = (e.body as any).ms; assert.ok(ms >= 240 && ms <= wall + 5, `recorded ${ms} ms for a 250 ms call (wall ${wall.toFixed(0)})`);
    assert.equal(stepVia(e), `via stub-organ, fenced (seatbelt), ${(ms / 1000).toFixed(1)}s · journal #${e.seq}`);
    // denied: the organ never ran, and the row says so
    const d = await reg.call("terminal", { command: "ls" }); assert.equal(s.calls, 1); assert.equal(stepVia(d.entry), `not run: the Gate said no · journal #${d.entry!.seq}`);
    // unfenced, in read-only mode, slower
    const core2 = new DevCore(root), r2 = new OrganRegistry({ core: core2, gate: new Gate(core2, { async ask() { return "once"; } }), cwd: root, askTrust: false });
    r2.add(new Stub("hermes", { backend: "none", mode: "off" }, false, 1200)); await r2.start();
    const u = await r2.call("write_file", { path: "b.txt", content: "x" }); assert.match(stepVia(u.entry), /^via Hermes Agent, unfenced, 1\.[2-9]s · journal #\d+$/, stepVia(u.entry));
    const core3 = new DevCore(root), r3 = new OrganRegistry({ core: core3, gate: new Gate(core3, { async ask() { return "once"; } }), cwd: root, askTrust: false });
    r3.add(new Stub("hermes", { backend: "bwrap", mode: "read-only" }, true, 10)); await r3.start();
    assert.match(stepVia((await r3.call("read_file", { path: "c" })).entry), /^via Hermes Agent, fenced \(bwrap, read-only\), 0\.0s · journal #\d+$/);
    assert.equal(stepVia(undefined), "not recorded"); }

  // ---- 6. the tools behind each ability: live from the registry, with the audit's verdict
  { const core = new DevCore(root), gate = new Gate(core, { async ask() { return "once"; } });
    const reg = new OrganRegistry({ core, gate, cwd: root, askTrust: false }); const s = new Stub("hermes", { backend: "bwrap", mode: "workspace" }, true, 0); reg.add(s, { edit: 10, search: 10, shell: 10 }); await reg.start();
    const k = abilitySkills(reg, undefined, r => plainWhy(r));
    assert.deepEqual(k.find(x => x.title === "Edit files")!.lines, ["write_file · kept as it is · Hermes Agent", "patch · kept as it is · Hermes Agent"]);
    assert.deepEqual(k.find(x => x.title === "Search the project")!.lines, ["read_file · kept as it is · Hermes Agent"]);
    assert.match(k.find(x => x.title === "Run commands")!.lines[0], /^terminal · adapted: every command asks the Gate; background, pty and notify are removed/);
    assert.deepEqual(k.find(x => x.title === "Web search")!.lines, ["nothing right now"]);
    // a part that offers fewer tools: the view follows it
    const core2 = new DevCore(root), r2 = new OrganRegistry({ core: core2, gate, cwd: root, askTrust: false }); r2.add(new Stub("hermes", undefined, true, 0, ["read_file"])); await r2.start();
    const k2 = abilitySkills(r2); assert.deepEqual(k2.find(x => x.title === "Edit files")!.lines, ["nothing right now"]);
    assert.deepEqual(abilitySkills(undefined, "folder not trusted: you said no, so my tools didn't start", r => plainWhy(r)), [{ title: "My tools", lines: ["not running: you didn't trust this folder, so my tools are off here"] }]);
    // Built on, Hermes's live state: running and fenced, then stopped
    const env = fakeHermes("live", "Name: hermes-agent\nVersion: 3.1.4\nLicense-Expression: MIT", { license: MIT });
    let h = (await builtOn({ cwd: root, env, registry: reg, plainWhy: r => plainWhy(r), notice: "" }))[0];
    assert.deepEqual(h.lines.slice(1), ["source not recorded by its install", "gives me: edit files, search the project, run commands", "running, fenced (bubblewrap, workspace)"]); assert.equal(h.state, "ok");
    assert.equal(h.lines[0], "MIT · 3.1.4", "a running organ that reports no version: its install's own version");
    s.alive = false; h = (await builtOn({ cwd: root, env, registry: reg, plainWhy: r => plainWhy(r), notice: "" }))[0];
    assert.deepEqual(h.lines.slice(2), ["not running: stopped working"]); assert.equal(h.state, "down"); }

  // ---- 7. the real Hermes install, where there is one: versus independent reads
  let py: string | undefined, site: string | undefined; try { ({ python: py, site } = findHermes(tmpdir())); } catch {}
  const pre = site ? `import site; site.addsitedir(${JSON.stringify(site)}); ` : ""; // Hermes 1.0 keeps its packages apart
  if (!py) console.log("credits: the real-install check is skipped (Hermes Agent isn't installed; set ELAKYN_HERMES_PYTHON)");
  else {
    const i = hermesInstall(root);
    const ver = spawnSync(py, ["-c", pre + "import importlib.metadata as m; print(m.version('hermes-agent'))"], { encoding: "utf8" }).stdout.trim();
    assert.equal(i.version, ver, "the version Python itself reports");
    const lic = spawnSync(py, ["-c", pre + "import importlib.metadata as m; d=m.metadata('hermes-agent'); print(d.get('License-Expression') or d.get('License'))"], { encoding: "utf8" }).stdout.trim();
    assert.equal(i.license, lic);
    if (i.editable) {
      const head = spawnSync("git", ["-C", i.src!, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
      const remote = spawnSync("git", ["-C", i.src!, "config", "--get", "remote.origin.url"], { encoding: "utf8" }).stdout.trim().replace(/\.git$/, "");
      if (head) assert.equal(i.commit, head, "the commit git reports"); if (remote) assert.equal(i.source, remote);
      const [h] = await builtOn({ cwd: root }); assert.ok(h.lines[0].includes(`source @ ${head.slice(0, 8)}`), h.lines[0]); if (remote) assert.equal(h.lines[1], remote);
    }
    console.log(`credits: real Hermes install matches importlib and git (${i.license} · ${i.editable ? `source @ ${i.commit?.slice(0, 8)}` : i.version})`);
  }
  console.log("credits: Built on, the tools behind each ability and step provenance are read live: all passed");
} finally { rmSync(root, { recursive: true, force: true }); }
