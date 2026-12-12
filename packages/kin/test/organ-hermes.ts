// Integration: Kin calls real Hermes tools, loop-free, through her Gate, with the host inside the fence.
// Needs Hermes Agent installed (ELAKYN_HERMES_PYTHON, or a `hermes` command on PATH) and bubblewrap or Seatbelt.
// Without them it says so and skips, like the sandbox suite does on machines without a sandbox.
import assert from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore, type Effect } from "../src/core.ts";
import { Gate, type Answer } from "../src/gate.ts";
import { detect } from "../src/sandbox.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { HermesOrgan, findHermes } from "../src/organs/hermes.ts";

let python: string | undefined, found: ReturnType<typeof findHermes> | undefined; try { found = findHermes(tmpdir()); python = found.python; } catch {}
if (!python) { console.log("organ-hermes: skipped (Hermes Agent isn't installed; set ELAKYN_HERMES_PYTHON)"); process.exit(0); }
if (detect().backend === "none") { console.log(`organ-hermes: skipped (no OS sandbox: ${detect().detail})`); process.exit(0); }

// under your home, not /tmp: the fence gets its own /tmp
const base = mkdtempSync(join(homedir(), ".elakyn-organtest-"));
const ws = join(base, "project"), outside = join(base, "outside"), state = join(base, "organ-state");
for (const d of [ws, outside, state]) mkdirSync(d, { recursive: true });
writeFileSync(join(outside, "keep.txt"), "mine");
const core = new DevCore(ws); const asked: Effect[] = []; const answers: Answer[] = [];
const gate = new Gate(core, { async ask(e) { asked.push(e); return answers.shift() ?? "deny"; } });
const organ = new HermesOrgan({ cwd: ws, core, python, state, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable });
const reg = new OrganRegistry({ core, gate, cwd: ws, askTrust: false }); reg.add(organ);
try {
  await reg.start();
  const h = (await reg.health()).hermes;
  assert.ok(h.ok, `the organ is up: ${h.why}`); assert.ok(h.fenced, "and fenced"); assert.equal(organ.fence?.backend, detect().backend);
  assert.deepEqual(reg.tools().map(t => t.name).sort(), ["patch", "read_file", "search_files", "terminal", "write_file"], "only the kept tools, nothing else of Hermes");
  assert.deepEqual(reg.tools("edit").map(t => t.name).sort(), ["patch", "write_file"]);

  // write and read a file in the project: allowed by the Gate without a question, done by Hermes
  { const r = await reg.call("write_file", { path: "notes/hello.txt", content: "hello\nfrom hermes\n" }); assert.ok(r.ok, r.text); }
  assert.equal(readFileSync(join(ws, "notes/hello.txt"), "utf8"), "hello\nfrom hermes\n"); assert.equal(asked.length, 0);
  { const r = await reg.call("read_file", { path: "notes/hello.txt" }); assert.ok(r.ok, r.text); assert.match(r.text, /from hermes/); }
  { const r = await reg.call("patch", { path: "notes/hello.txt", old_string: "from hermes", new_string: "from kin" }); assert.ok(r.ok, r.text); }
  assert.equal(readFileSync(join(ws, "notes/hello.txt"), "utf8"), "hello\nfrom kin\n");
  { const r = await reg.call("search_files", { pattern: "from kin" }); assert.ok(r.ok, r.text); assert.match(r.text, /hello\.txt/); }
  assert.equal(asked.length, 0, "reads and writes inside the project never asked");

  // every terminal command goes to the Gate, even one Hermes would never flag
  answers.push("deny");
  { const r = await reg.call("terminal", { command: "touch denied.txt" }); assert.equal(r.denied, true); }
  assert.equal(asked.length, 1); assert.deepEqual(asked[0], { t: "exec", cmd: "touch denied.txt" }); assert.ok(!existsSync(join(ws, "denied.txt")), "denied: never ran");
  answers.push("once");
  { const r = await reg.call("terminal", { command: "echo hi && cat notes/hello.txt", background: true }); assert.ok(r.ok, r.text);
    assert.match(r.text, /hi\\nhello\\nfrom kin/, "ran in the foreground, in the project"); }
  assert.equal(asked.length, 2);
  answers.push("always");
  { const r = await reg.call("terminal", { command: "ls notes" }); assert.ok(r.ok, r.text); assert.match(r.text, /hello\.txt/); }
  { const r = await reg.call("terminal", { command: "ls notes" }); assert.ok(r.ok, r.text); }
  assert.equal(asked.length, 3, "an 'always' for a plain command is remembered by Kin, not Hermes");

  // the fence holds even when the Gate says yes: a write outside the project asks, and still can't land
  answers.push("once");
  { const r = await reg.call("write_file", { path: join(outside, "new.txt"), content: "escaped" }); assert.equal(r.ok, false, r.text); }
  assert.equal(asked.length, 4); assert.ok(!existsSync(join(outside, "new.txt")), "the fence stopped it");
  answers.push("once");
  { const r = await reg.call("terminal", { command: `echo x > ${join(outside, "keep.txt")}` }); assert.match(r.text, /"exit_code": [1-9]/, r.text); assert.match(r.text, /Read-only file system|Operation not permitted|Permission denied/); }
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "mine");
  // no network in the fence unless Kin asks for it
  answers.push("once");
  { const r = await reg.call("terminal", { command: "python3 -c \"import socket; socket.create_connection(('1.1.1.1', 53), 3)\"" }); assert.match(r.text, /"exit_code": [1-9]/, "network is off"); assert.match(r.text, /unreachable|OSError|refused|timed out/i, r.text); }

  // Hermes's hardline floor still holds inside the organ, even after Kin's Gate said yes
  answers.push("once");
  { const r = await reg.call("terminal", { command: "rm -rf /" }); assert.equal(r.ok, false); assert.match(r.text, /BLOCKED \(hardline\)/); }
  assert.ok(existsSync(join(ws, "notes/hello.txt")));

  // tools that were dropped aren't reachable, whatever the name
  for (const t of ["memory", "delegate_task", "execute_code", "browser_exec", "cronjob_manage", "session_search"]) {
    const r = await reg.call(t, {}); assert.equal(r.unavailable, true, t); }

  // a cancelled call takes the host down with it: the command never finishes, and the organ is down (weaker, not broken)
  answers.push("once"); const stop = new AbortController(); setTimeout(() => stop.abort(), 1500);
  { const r = await reg.call("terminal", { command: "sleep 4 && touch late.txt" }, { signal: stop.signal }); assert.equal(r.ok, false); assert.equal(r.unavailable, true, r.text); }
  assert.deepEqual(reg.tools(), [], "its tools dropped out"); assert.match(reg.weaker()[0]?.why ?? "", /stopped/);
  await new Promise(r => setTimeout(r, 4500)); assert.ok(!existsSync(join(ws, "late.txt")), "the cancelled command never finished");
  // a call that hangs past its timeout does the same
  { const core2 = new DevCore(ws); const g2 = new Gate(core2, { async ask() { return "once"; } });
    const o2 = new HermesOrgan({ cwd: ws, core: core2, python, state, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable, callTimeoutMs: 1500 });
    const r2 = new OrganRegistry({ core: core2, gate: g2, cwd: ws }); r2.add(o2); await r2.start(); assert.ok((await r2.health()).hermes.ok);
    const r = await r2.call("terminal", { command: "sleep 4 && touch late2.txt" }); assert.equal(r.unavailable, true, r.text);
    assert.match(r2.weaker()[0]?.why ?? "", /didn't answer tools\/call/); await new Promise(res => setTimeout(res, 4000));
    assert.ok(!existsSync(join(ws, "late2.txt")), "the timed-out command never finished"); await r2.stop(); }

  const calls = core.read().filter(e => e.kind === "organ.call"); assert.ok(calls.length >= 8); assert.ok(calls.every(e => (e.body as any).fenced === true));
  assert.ok(core.verifyJournal());
  await reg.stop();
  assert.equal((await organ.health()).ok, false, "stopped: down");
  console.log(`organ-hermes: all passed (${organ.fence?.backend}, Hermes ${organ.version})`);
} finally { await reg.stop(); rmSync(base, { recursive: true, force: true }); }
