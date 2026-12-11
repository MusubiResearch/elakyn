// The organ contract, the registry, routing by capability and the Gate path, with in-process stand-in organs.
import assert from "node:assert";
import { DevCore, type Effect } from "../src/core.ts";
import { Gate, type Answer } from "../src/gate.ts";
import { OrganRegistry, MAX_RESTARTS } from "../src/organs/registry.ts";
import { CAPABILITIES, type Capability, type Organ, type OrganHealth, type OrganTool, type ToolOutput } from "../src/organs/organ.ts";
import { HERMES_TOOLS, HERMES_DEFAULT_TOOLS, HermesOrgan, findHermesPython } from "../src/organs/hermes.ts";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";

class FakeOrgan implements Organ {
  calls: { name: string; args: Record<string, unknown> }[] = []; alive = true; failStart = false; throwOnCall = false;
  readonly id: string; private specs: { name: string; capability: Capability; effects?: (a: any) => Effect[] }[];
  constructor(id: string, specs: { name: string; capability: Capability; effects?: (a: any) => Effect[] }[]) { this.id = id; this.specs = specs; }
  async start() { if (this.failStart) throw new Error(`${this.id} isn't installed (not found on PATH)`); }
  async list_tools(): Promise<OrganTool[]> {
    return this.specs.map(s => ({ name: s.name, description: `${s.name} by ${this.id}`, parameters: { type: "object" }, capability: s.capability,
      plan: (a: Record<string, unknown>) => ({ args: a, effects: s.effects ? s.effects(a) : [{ t: "read", path: "/ws/x" }] }) }));
  }
  async call_tool(name: string, args: Record<string, unknown>): Promise<ToolOutput> {
    if (this.throwOnCall) throw new Error(`${this.id} stopped`);
    this.calls.push({ name, args }); return { ok: true, text: `${this.id}:${name} \x1b]52;c;aGk=\x07key sk-${"a".repeat(24)}` };
  }
  async health(): Promise<OrganHealth> { return { ok: this.alive, fenced: true, why: this.alive ? "ok" : "gone", tools: this.alive ? this.specs.map(s => s.name) : [] }; }
  async stop() {}
}

const core = new DevCore("/ws"); const answers: Answer[] = []; const asked: Effect[] = [];
const gate = new Gate(core, { async ask(e) { asked.push(e); return answers.shift() ?? "deny"; } });

// ---- contract: six capabilities, and every kept Hermes tool has one plus a Kin-side plan
assert.deepEqual(CAPABILITIES, ["edit", "search", "shell", "web", "media", "other"]);
for (const [name, s] of Object.entries(HERMES_TOOLS)) { assert.ok(CAPABILITIES.includes(s.capability), name); assert.equal(typeof s.plan, "function"); }
assert.deepEqual(HERMES_DEFAULT_TOOLS, ["read_file", "search_files", "write_file", "patch", "terminal"]);

// ---- Hermes plans: relative paths become absolute in the workspace; every terminal command is an exec effect
{ const p = HERMES_TOOLS.write_file.plan({ path: "src/a.ts", content: "x" }, "/ws"); assert.deepEqual(p.effects, [{ t: "write", path: "/ws/src/a.ts" }]); assert.equal(p.args.path, "/ws/src/a.ts"); }
{ const p = HERMES_TOOLS.read_file.plan({ path: "../../etc/passwd" }, "/ws/p"); assert.deepEqual(p.effects, [{ t: "read", path: "/etc/passwd" }]); }
{ const p = HERMES_TOOLS.search_files.plan({ pattern: "x" }, "/ws"); assert.deepEqual(p.effects, [{ t: "read", path: "/ws" }]); }
{ const p = HERMES_TOOLS.patch.plan({ path: "/ws/a", old_string: "a", new_string: "b" }, "/ws"); assert.deepEqual(p.effects, [{ t: "write", path: "/ws/a" }]); }
{ const p = HERMES_TOOLS.terminal.plan({ command: "echo hi", background: true, pty: true, notify: "x", heartbeat: 5, persist_on_release: true, timeout: 9999 }, "/ws");
  assert.deepEqual(p.effects, [{ t: "exec", cmd: "echo hi" }]); assert.deepEqual(p.args, { command: "echo hi", timeout: 600 }, "background, pty and friends never reach Hermes"); }
{ const p = HERMES_TOOLS.terminal.plan({ command: "ls", workdir: "/etc" }, "/ws"); assert.deepEqual(p.effects, [{ t: "exec", cmd: "ls" }, { t: "read", path: "/etc" }]); }
// with no provider chosen, web tools refuse (nothing is gated as a placeholder host); organs/web.ts plans them when one is
assert.throws(() => HERMES_TOOLS.web_search.plan({ query: "x" }, "/ws"), /no web search provider/);
assert.throws(() => HERMES_TOOLS.web_extract.plan({ urls: ["https://a.io/x"] }, "/ws"), /no web provider/);
assert.throws(() => HERMES_TOOLS.web_extract.plan({ urls: ["file:///etc/passwd"] }, "/ws"), /not a web address/);
assert.throws(() => HERMES_TOOLS.terminal.plan({}, "/ws"), /command is missing/);
{ const p = HERMES_TOOLS.vision_analyze.plan({ image_url: "shot.png", question: "?" }, "/ws"); assert.deepEqual(p.effects, [{ t: "read", path: "/ws/shot.png" }]); }

// ---- registry and routing: by capability, best rank first, never by name of organ
const a = new FakeOrgan("alpha", [{ name: "read_file", capability: "search" }, { name: "write_file", capability: "edit", effects: x => [{ t: "write", path: String(x.path) }] }]);
const b = new FakeOrgan("beta", [{ name: "read_file", capability: "search" }, { name: "run", capability: "shell", effects: x => [{ t: "exec", cmd: String(x.cmd) }] },
  { name: "noop", capability: "other", effects: () => [] }]);
const gone = new FakeOrgan("gamma", [{ name: "draw", capability: "media" }]); gone.failStart = true;
const reg = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false });
reg.add(a); reg.add(b, { search: 5 }); reg.add(gone);
assert.throws(() => reg.add(new FakeOrgan("alpha", [])), /already here/);
await reg.start();
assert.deepEqual(reg.route("search").map(o => o.id), ["beta", "alpha"], "rank decides, not order or name");
assert.deepEqual(reg.route("edit").map(o => o.id), ["alpha"]);
assert.deepEqual(reg.route("media"), [], "a missing organ's tools drop out");
const view = reg.tools(); assert.deepEqual(view.map(t => t.name).sort(), ["noop", "read_file", "run", "write_file"]);
assert.ok(view.every(t => !("organ" in t)), "the view never names an organ");
assert.equal(view.find(t => t.name === "read_file")!.description, "read_file by beta", "same name twice: the better-routed one wins");
assert.deepEqual(reg.tools("shell").map(t => t.name), ["run"]);
// missing organ: weaker, not broken, and health says why
const h = await reg.health(); assert.equal(h.gamma.ok, false); assert.match(h.gamma.why, /isn't installed/); assert.equal(h.alpha.ok, true);
assert.deepEqual(reg.weaker(), [{ organ: "gamma", why: "gamma isn't installed (not found on PATH)" }]);
{ const r = await reg.call("draw", {}); assert.equal(r.ok, false); assert.equal(r.unavailable, true); assert.match(r.text, /can't draw right now/); }

// ---- the Gate path: allowed effects run without a question; asked ones run only on yes; denied ones never reach the organ
{ const r = await reg.call("read_file", { path: "/ws/x" }); assert.ok(r.ok); assert.equal(b.calls.length, 1); assert.equal(a.calls.length, 0, "routed to the better organ");
  assert.equal(asked.length, 0, "a read inside the workspace doesn't ask");
  assert.ok(!r.text.includes("\x1b") && !r.text.includes("sk-aaaa") && r.text.includes("[secret removed]"), "output is cleaned and redacted"); }
answers.push("deny");
{ const r = await reg.call("run", { cmd: "touch x" }); assert.equal(r.ok, false); assert.equal(r.denied, true); assert.equal(b.calls.length, 1, "denied: the organ never ran"); assert.equal(asked.length, 1); }
answers.push("once");
{ const r = await reg.call("run", { cmd: "echo hi" }); assert.ok(r.ok); assert.equal(b.calls.at(-1)!.args.cmd, "echo hi"); assert.equal(asked.length, 2, "every command asks"); }
answers.push("once");
{ const r = await reg.call("write_file", { path: "/elsewhere/f" }); assert.ok(r.ok); assert.equal(asked.length, 3, "a write outside the workspace asks"); }
{ const r = await reg.call("write_file", { path: "/ws/f" }, { capability: "edit" }); assert.ok(r.ok); assert.equal(asked.length, 3); }
{ const r = await reg.call("noop", {}); assert.equal(r.ok, false); assert.match(r.text, /can't check/); assert.ok(!b.calls.some(c => c.name === "noop"), "no effects, no call"); }
{ const r = await reg.call("write_file", {}, { capability: "shell" }); assert.equal(r.unavailable, true, "a capability filter that doesn't match finds nothing"); }
// a plan that throws is refused before the Gate is asked
{ const t = new FakeOrgan("delta", [{ name: "boom", capability: "other", effects: () => { throw new Error("path is missing"); } }]);
  const r2 = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); r2.add(t); await r2.start(); const n = asked.length;
  const r = await r2.call("boom", {}); assert.equal(r.ok, false); assert.match(r.text, /path is missing/); assert.equal(asked.length, n); assert.equal(t.calls.length, 0); }

// ---- an organ that breaks mid-call goes down and the next organ offering the tool answers
b.throwOnCall = true;
{ const r = await reg.call("read_file", { path: "/ws/x" }); assert.ok(r.ok); assert.equal(a.calls.at(-1)!.name, "read_file", "fell back to the other organ"); }
assert.deepEqual(reg.route("search").map(o => o.id), ["alpha"]); assert.deepEqual(reg.tools("shell"), [], "the broken organ's tools dropped out");
// the next call restarts it (it was up before), but this call isn't run again by the restart; it breaks again here
answers.push(...Array(10).fill("once"));
{ const n = core.read().filter(e => e.kind === "organ.restart").length;
  const r = await reg.call("run", { cmd: "ls" }); assert.equal(r.unavailable, true); assert.match(r.text, /half done/);
  assert.equal(core.read().filter(e => e.kind === "organ.restart").length, n + 1, "restarted once"); }
// restarts stop after MAX_RESTARTS in a launch: it stays down
for (let i = 0; i < MAX_RESTARTS + 2; i++) await reg.call("run", { cmd: "ls" });
answers.length = 0;
assert.equal(core.read().filter(e => e.kind === "organ.restart" && (e.body as any).organ === "beta").length, MAX_RESTARTS, "at most MAX_RESTARTS restarts");
// an organ that stops answering health goes down too (and its restart finds it still not answering)
a.alive = false; await reg.health(); assert.deepEqual(reg.tools(), []); assert.equal(reg.weaker().length, 3);

// ---- the Hermes organ itself: missing Python means down with a reason, never a crash
{ const r3 = new OrganRegistry({ core, gate, cwd: "/tmp", askTrust: false });
  r3.add(new HermesOrgan({ cwd: "/tmp", core, python: "/nonexistent/hermes/python", sandbox: { unsafe: true } })); await r3.start();
  const hh = await r3.health(); assert.equal(hh.hermes.ok, false); assert.match(hh.hermes.why, /isn't installed|not found/); assert.deepEqual(r3.tools(), []); }

// finding Hermes's Python: the override, else the `hermes` command's #! line (plain or through env)
{ const d = mkdtempSync(join(tmpdir(), "kin-hermes-")); const bin = join(d, "hermes");
  writeFileSync(bin, "#!/opt/hermes/venv/bin/python\nprint(1)\n"); chmodSync(bin, 0o755);
  assert.equal(findHermesPython("/ws", { PATH: d }), "/opt/hermes/venv/bin/python");
  writeFileSync(bin, "#!/usr/bin/env python3.14\n"); assert.equal(findHermesPython("/ws", { PATH: d }), "python3.14");
  assert.equal(findHermesPython("/ws", { PATH: d, ELAKYN_HERMES_PYTHON: "/x/python" }), "/x/python");
  assert.throws(() => findHermesPython("/ws", { PATH: "/nonexistent" }), /isn't installed/);
  assert.throws(() => findHermesPython(d, { PATH: d }), /inside this project/, "a hermes inside the project is refused");
  rmSync(d, { recursive: true, force: true }); }

// ---- watching: each step that runs is heard as it starts and ends, with its organ, its tag and its cleaned output.
// A denied step never starts; a broken organ ends its step with broke; a watcher that throws changes nothing.
{ const w = new FakeOrgan("watched", [{ name: "look", capability: "search" }, { name: "touch", capability: "shell", effects: x => [{ t: "exec", cmd: String(x.cmd) }] }]);
  const r4 = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); r4.add(w); r4.add(gone2()); await r4.start();
  const heard: any[] = []; const stop = r4.watch(e => heard.push(e)); r4.watch(() => { throw new Error("a bad watcher"); });
  const tag = { thread: "main" }; const ok = await r4.call("look", { q: 1 }, { tag });
  assert.equal(ok.ok, true); assert.deepEqual(heard.map(e => e.kind), ["start", "end"]);
  assert.equal(heard[0].organ, "watched"); assert.equal(heard[0].tool, "look"); assert.equal(heard[0].tag, tag); assert.deepEqual(heard[0].args, { q: 1 });
  assert.equal(heard[1].id, heard[0].id); assert.equal(heard[1].entry.seq, ok.entry!.seq, "the end carries the journal entry the row shows");
  assert.ok(!heard[1].text.includes("\x1b") && !heard[1].text.includes("sk-aaaa"), "output is cleaned and redacted before anyone hears it");
  heard.length = 0; answers.push("deny"); const no = await r4.call("touch", { cmd: "rm -rf /tmp/x" }); assert.equal(no.denied, true); assert.equal(heard.length, 0, "a denied step never starts");
  w.throwOnCall = true; await r4.call("look", {}); assert.deepEqual(heard.map(e => e.kind), ["start", "end"]); assert.equal(heard[1].broke, true); assert.equal(heard[1].ok, false);
  const parts = r4.parts(); assert.deepEqual(parts.map(p => p.id), ["watched", "gone2"]); assert.equal(parts[0].up, false); assert.equal(parts[1].up, false); assert.match(parts[1].why, /isn't installed/);
  stop(); heard.length = 0; w.throwOnCall = false; await r4.health(); await r4.call("look", {}); assert.equal(heard.length, 0, "stopped watching"); await r4.stop(); }
function gone2() { const g = new FakeOrgan("gone2", [{ name: "draw", capability: "media" }]); g.failStart = true; return g; }

// every decision and call is in the journal, and the chain holds
const kinds = core.read().map(e => e.kind);
for (const k of ["organ.up", "organ.down", "organ.call", "organ.denied", "organ.refused", "organ.unavailable", "gate.asked"]) assert.ok(kinds.includes(k), k);
assert.ok(core.verifyJournal());
await reg.stop();
console.log("organs: all passed");
