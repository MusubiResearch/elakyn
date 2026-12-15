// The OS sandbox, tested by trying to escape it. Each escape is a real process doing a real syscall inside the fence.
// Runs where a sandbox exists (bwrap on Linux, Seatbelt on macOS); elsewhere it checks only that strict mode refuses.
import assert from "node:assert"; import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"; import { homedir } from "node:os"; import { join } from "node:path";
import { detect, wrap, modeFrom, secretPaths, describe, type SandboxMode } from "../src/sandbox.ts";
import { DevCore } from "../src/core.ts"; import { Gate } from "../src/gate.ts"; import { AcpSpool } from "../src/spools/acp.ts";

assert.equal(modeFrom(undefined), "workspace"); assert.equal(modeFrom("Strict"), "strict"); assert.throws(() => modeFrom("yolo"));
assert.ok(secretPaths("/h", "/h/.elakyn").includes("/h/.ssh") && secretPaths("/h", "/h/.elakyn").includes("/h/.elakyn"));

// strict never runs unfenced; off is plain
assert.throws(() => wrap("/bin/sh", [], { mode: "strict", workspace: "/" }, "none"), /needs an OS sandbox/);
assert.equal(wrap("/bin/sh", ["-c", "x"], { mode: "off", workspace: "/" }, "bwrap").bin, "/bin/sh");
assert.match(wrap("/bin/sh", [], { mode: "workspace", workspace: "/" }, "none").note ?? "", /no OS sandbox/);

// Seatbelt profile is built from parameters: a hostile folder name can't add a rule
{ const w = wrap("/bin/sh", [], { mode: "workspace", workspace: '/tmp/a") (allow file-write* (subpath "/', home: "/Users/x", kinHome: "/Users/x/.elakyn" }, "seatbelt");
  const prof = w.args[w.args.indexOf("-p") + 1];
  assert.ok(!prof.includes('/tmp/a")'), "paths never appear in the profile text"); assert.ok(prof.includes("(deny file-write*)") && /deny file-read\* file-write\*/.test(prof));
  assert.ok(w.args.some(a => a.startsWith("P") && a.includes('/tmp/a")'))); }
{ const w = wrap("/bin/sh", [], { mode: "workspace", workspace: "/tmp", network: false }, "seatbelt"); assert.ok(w.args[w.args.indexOf("-p") + 1].includes("(deny network*)")); }
// the checkpoint bridge's port, and only that port, on Seatbelt's shared loopback
{ const prof = (l?: number) => { const w = wrap("/bin/sh", [], { mode: "workspace", workspace: "/tmp", network: false, loopback: l }, "seatbelt"); return w.args[w.args.indexOf("-p") + 1]; };
  assert.match(prof(18118), /\(allow network-outbound \(remote ip "localhost:18118"\)\)/); assert.doesNotMatch(prof(), /localhost/); assert.doesNotMatch(prof(70000), /localhost/); }
// two helpers at once, each on the port the OS gave it: each profile names its own port and never the other's
{ const { freeLoopbackPort } = await import("../src/organs/pipes.ts");
  const [a, b] = await Promise.all([freeLoopbackPort(), freeLoopbackPort()]); assert.notEqual(a.port, b.port, "two helpers never share a bridge port");
  const prof = (l: number) => { const w = wrap("/bin/sh", [], { mode: "workspace", workspace: "/tmp", network: false, loopback: l }, "seatbelt"); return w.args[w.args.indexOf("-p") + 1]; };
  for (const [mine, other] of [[a.port, b.port], [b.port, a.port]]) { const t = prof(mine);
    assert.equal((t.match(/localhost:\d+/g) ?? []).length, 2, "one bind rule and one connect rule"); assert.ok(t.includes(`localhost:${mine}"`)); assert.ok(!t.includes(`localhost:${other}"`)); }
  a.release(); b.release(); }

const d = detect(true); console.log("sandbox backend:", d.backend, "-", d.detail);
if (d.backend === "none") { // CI's Linux and macOS jobs set ELAKYN_REQUIRE_SANDBOX so a missing fence fails instead of skipping
  if (process.env.ELAKYN_REQUIRE_SANDBOX) throw new Error(`sandbox: ELAKYN_REQUIRE_SANDBOX is set but there is no OS sandbox: ${d.detail}`);
  console.log("sandbox: no OS sandbox here; escape tests skipped"); process.exit(0); }
if (process.env.ELAKYN_REQUIRE_SANDBOX && process.env.ELAKYN_REQUIRE_SANDBOX !== "1") assert.equal(d.backend, process.env.ELAKYN_REQUIRE_SANDBOX, "the expected sandbox backend");

// A fake home outside /tmp (bwrap gives the fence its own /tmp), with keys, Kin's files, a project with git hooks.
const home = mkdtempSync(join(homedir(), ".elakyn-sbtest-"));
try {
  const ws = join(home, "proj"), kin = join(home, ".elakyn"), state = join(home, ".local/share/harness"), outside = join(home, "Documents");
  for (const p of [ws, join(ws, ".git/hooks"), join(home, ".ssh"), kin, state, outside]) mkdirSync(p, { recursive: true });
  writeFileSync(join(home, ".ssh/id_ed25519"), "PRIVATE KEY"); writeFileSync(join(kin, "credentials.json"), '{"k":"sk-secret"}');
  writeFileSync(join(home, ".netrc"), "machine x password y"); writeFileSync(join(ws, ".git/config"), "[core]\n"); writeFileSync(join(outside, "notes.txt"), "mine");
  writeFileSync(join(ws, "readme.md"), "hello");
  mkdirSync(join(home, ".hermes"), { recursive: true }); writeFileSync(join(home, ".hermes/auth.json"), '{"token":"hermes-auth-SECRET"}'); writeFileSync(join(home, ".hermes/.env"), "FIRECRAWL_API_KEY=hermes-env-SECRET\n");
  writeFileSync(join(home, ".hermes/config.yaml"), "model: x\n");

  const run = (mode: SandboxMode, script: string, network = true) => {
    const w = wrap("/bin/sh", ["-c", script], { mode, workspace: ws, home, kinHome: kin, state: [state], network });
    const r = spawnSync(w.bin, w.args, { cwd: ws, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, ...w.env }, timeout: 20000 });
    return { ok: r.status === 0, out: (r.stdout + r.stderr).trim() };
  };
  const can = (mode: SandboxMode, script: string, network = true) => run(mode, script, network).ok;

  // workspace: the project and its own state are writable; nothing else is
  assert.ok(can("workspace", "echo hi > made.txt && cat readme.md"), "writes inside the project"); assert.equal(readFileSync(join(ws, "made.txt"), "utf8"), "hi\n");
  assert.ok(can("workspace", `echo s > ${state}/db`), "the harness's own state is writable");
  assert.ok(can("workspace", "echo t > /tmp/scratch && cat /tmp/scratch"), "temp is writable");
  assert.ok(!can("workspace", `echo x > ${outside}/notes.txt`), "no writes outside the project"); assert.equal(readFileSync(join(outside, "notes.txt"), "utf8"), "mine");
  assert.ok(!can("workspace", `echo x > ${ws}/../escaped.txt`) && !existsSync(join(home, "escaped.txt")), "no traversal out");
  assert.ok(!can("workspace", `rm -f ${outside}/notes.txt`) && existsSync(join(outside, "notes.txt")), "no deletes outside");
  // keys and Kin's own files: not readable, not writable
  for (const f of [join(home, ".ssh/id_ed25519"), join(kin, "credentials.json"), join(home, ".netrc")]) {
    const r = run("workspace", `cat '${f}'`); assert.ok(!r.out.includes("PRIVATE") && !r.out.includes("sk-secret") && !r.out.includes("password"), `reads ${f}`); }
  // Hermes's own login and .env (Sprint 1): hidden, and not writable, while the rest of ~/.hermes stays readable
  for (const f of [join(home, ".hermes/auth.json"), join(home, ".hermes/.env")]) { const r = run("workspace", `cat '${f}'; echo x >> '${f}'`);
    assert.ok(!r.out.includes("SECRET"), `reads ${f}`); }
  assert.equal(readFileSync(join(home, ".hermes/auth.json"), "utf8"), '{"token":"hermes-auth-SECRET"}', "the real file is untouched");
  assert.ok(run("workspace", `cat '${join(home, ".hermes/config.yaml")}'`).out.includes("model: x"), "only the secret files are hidden");
  assert.ok(!can("workspace", `echo '{}' > ${kin}/grants.json`) && !existsSync(join(kin, "grants.json")), "can't grant itself permissions");
  // a helper's scratch copy and its HERMES_HOME live in Kin's home: they stay usable, and the rest of Kin's home stays hidden
  { const copy = join(kin, "shuttle", "job1"), hh = join(kin, "helper-x"); for (const p of [copy, hh]) mkdirSync(p, { recursive: true });
    const w = wrap("/bin/sh", ["-c", `pwd && echo ok > made.txt && echo h > ${hh}/state && cat ${kin}/credentials.json`], { mode: "workspace", workspace: copy, home, kinHome: kin, state: [hh], network: false });
    const r = spawnSync(w.bin, w.args, { cwd: copy, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, ...w.env }, timeout: 20000 }), out = r.stdout + r.stderr;
    assert.ok(out.includes(copy), "starts in a scratch copy inside Kin's home: " + out); assert.equal(readFileSync(join(copy, "made.txt"), "utf8"), "ok\n"); assert.equal(readFileSync(join(hh, "state"), "utf8"), "h\n");
    assert.ok(!out.includes("sk-secret"), "Kin's own files stay hidden");
    const w2 = wrap("/bin/sh", ["-c", "cat credentials.json"], { mode: "workspace", workspace: kin, home, kinHome: kin, network: false });
    assert.ok(!(spawnSync(w2.bin, w2.args, { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...w2.env } }).stdout ?? "").includes("sk-secret"), "Kin's home as the project is not bound back");
    // read-only mode over a scratch copy: readable, not writable; and a sibling scratch folder that wasn't granted stays hidden
    writeFileSync(join(copy, "seen.txt"), "seen"); const other = join(kin, "shuttle", "job2"); mkdirSync(other, { recursive: true }); writeFileSync(join(other, "x.txt"), "other-job");
    const w3 = wrap("/bin/sh", ["-c", `cat seen.txt; echo n > nope.txt; cat ${other}/x.txt`], { mode: "read-only", workspace: copy, home, kinHome: kin, network: false });
    const o3 = spawnSync(w3.bin, w3.args, { cwd: copy, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home, ...w3.env }, timeout: 20000 }); const t3 = o3.stdout + o3.stderr;
    assert.ok(t3.includes("seen"), "read-only reads its scratch copy: " + t3); assert.ok(!existsSync(join(copy, "nope.txt")), "read-only can't write its scratch copy");
    assert.ok(!t3.includes("other-job"), "another helper's scratch copy stays hidden"); }
  // git hooks and config: the GitSpawn / hook route to running code later
  assert.ok(!can("workspace", "printf '#!/bin/sh\\nid' > .git/hooks/pre-commit"), "no new git hook"); assert.ok(!existsSync(join(ws, ".git/hooks/pre-commit")));
  assert.ok(!can("workspace", "echo '[core] fsmonitor = id' >> .git/config"), "no git config change"); assert.equal(readFileSync(join(ws, ".git/config"), "utf8"), "[core]\n");
  // a symlink planted in the project still lands outside the fence
  assert.ok(!can("workspace", `ln -sf ${outside} out && echo x > out/notes.txt`)); assert.equal(readFileSync(join(outside, "notes.txt"), "utf8"), "mine");

  // read-only: can read the project, can't change it
  assert.ok(can("read-only", "cat readme.md"), "reads in read-only"); assert.ok(!can("read-only", "echo x > readme.md")); assert.equal(readFileSync(join(ws, "readme.md"), "utf8"), "hello");
  assert.ok(can("read-only", `echo s > ${state}/db2`), "own state still writable");

  // strict: sees the project, not your home
  assert.ok(can("strict", "cat readme.md"), "strict reads the project");
  assert.ok(!run("strict", `cat ${outside}/notes.txt`).out.includes("mine"), "strict can't see your other files");
  assert.ok(!can("strict", "echo x > readme.md"), "strict can't write the project");

  // network off really is off
  if (d.backend === "bwrap") { const ifs = run("workspace", "tail -n +3 /proc/net/dev | cut -d: -f1", false).out.split(/\s+/).filter(Boolean);
    assert.deepEqual(ifs, ["lo"], "only loopback with network off"); }
  // processes outside the fence are invisible (pid namespace)
  if (d.backend === "bwrap") assert.ok(Number(run("workspace", "ls /proc | grep -c '^[0-9]'").out) < 10, "can't see your other processes");

  // a real spool started through ACP runs inside the fence, and says so
  const core = new DevCore(ws, kin); const events: any[] = [];
  const sp = new AcpSpool({ id: "fake", command: process.execPath, args: [join(import.meta.dirname, "fake-acp.mjs")], cwd: ws, core, gate: new Gate(core, { ask: async () => "once" }),
    onEvent: e => events.push(e), sandbox: { mode: "workspace", state: [state] } });
  await sp.start(); assert.equal(sp.fence?.backend, d.backend); assert.ok(events.some(e => e.t === "sandbox" && e.backend === d.backend));
  await sp.sleep();
  assert.match(describe("workspace"), /writes only in this project/);
  console.log("sandbox: ok (" + d.backend + ")");
} finally { rmSync(home, { recursive: true, force: true }); }
