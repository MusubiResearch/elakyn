// Sprint 3 leftovers: what a release binary needs at run time (the Hermes host it carries, the relay and bridge as
// `elakyn __relay|__bridge`), the diff on an edit's approval card, and what her tools did kept for the next turn.
import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { DevCore, type Effect } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { HERMES_HOST, HERMES_TOOLS, hermesHost } from "../src/organs/hermes.ts";
import { HERMES_HOST_SOURCE } from "../src/organs/hermes_host.embed.ts";
import { pipeCommand } from "../src/organs/pipes.ts";
import { turnNotes } from "../src/act.ts";
import type { Organ, OrganTool } from "../src/organs/organ.ts";

// ---- the copy a release binary carries is the host in the repo (run scripts/embed-organs.ts after editing the .py)
assert.equal(HERMES_HOST_SOURCE, readFileSync(HERMES_HOST, "utf8"), "hermes_host.embed.ts is stale: run node --experimental-strip-types scripts/embed-organs.ts");
// from source the real file is used; without it (a binary) the carried copy is written owner-only, and put back if changed
assert.equal(hermesHost(), HERMES_HOST);
{ const dir = mkdtempSync(join(tmpdir(), "elakyn-host-")), p = hermesHost("/nonexistent/hermes_host.py", dir);
  assert.equal(p, join(dir, "hermes_host.py")); assert.equal(readFileSync(p, "utf8"), HERMES_HOST_SOURCE);
  assert.equal(statSync(p).mode & 0o777, 0o600);
  writeFileSync(p, "print('changed')"); hermesHost("/nonexistent/hermes_host.py", dir); assert.equal(readFileSync(p, "utf8"), HERMES_HOST_SOURCE, "a changed copy is put back"); }

// ---- relay and bridge: the script from source, the binary itself (with __relay / __bridge) when there's no script
{ const s = pipeCommand("relay", new URL("../src/organs/relay.ts", import.meta.url).pathname, ["/s", "1", "--", "x"], "/usr/bin/node");
  assert.equal(s.bin, "/usr/bin/node"); assert.ok(s.args.includes("--experimental-strip-types") && s.args.at(-1) === "x"); }
{ const b = pipeCommand("bridge", "/$bunfs/root/bridge.ts", ["/s", "1", "--", "x"]);
  assert.equal(b.bin, process.execPath); assert.deepEqual(b.args, ["__bridge", "/s", "1", "--", "x"]); assert.ok(!b.readable.some(r => r.includes("$bunfs"))); }

// ---- an edit's approval card shows the change: write_file and patch plan a preview of the file before and after
const ws = mkdtempSync(join(tmpdir(), "elakyn-prev-")); writeFileSync(join(ws, "a.txt"), "one\ntwo\n");
{ const p = HERMES_TOOLS.write_file.plan({ path: "a.txt", content: "one\nthree\n" }, ws);
  assert.deepEqual(p.preview, { path: join(ws, "a.txt"), before: "one\ntwo\n", after: "one\nthree\n" }); }
{ const p = HERMES_TOOLS.write_file.plan({ path: "new.txt", content: "hi" }, ws); assert.deepEqual(p.preview, { path: join(ws, "new.txt"), before: "", after: "hi" }, "a new file previews from empty"); }
{ const p = HERMES_TOOLS.patch.plan({ path: "a.txt", old_string: "two", new_string: "2" }, ws); assert.equal(p.preview?.after, "one\n2\n"); }
{ const p = HERMES_TOOLS.patch.plan({ path: "a.txt", old_string: "missing", new_string: "2" }, ws); assert.equal(p.preview, undefined, "no preview when the patch wouldn't apply"); }
{ writeFileSync(join(ws, "bin"), Buffer.from([1, 0, 2])); assert.equal(HERMES_TOOLS.write_file.plan({ path: "bin", content: "x" }, ws).preview, undefined, "no preview for a binary file"); }
{ const p = HERMES_TOOLS.write_file.plan({ path: "a.txt", content: "\x1b]52;c;aGk=\x07ok" }, ws); assert.ok(!p.preview!.after.includes("\x1b"), "terminal escapes are removed from the preview"); }
// the Gate hands the preview to the card for that write only, and never journals it
{ const core = new DevCore(ws); const seen: any[] = [];
  const gate = new Gate(core, { async ask(e: Effect, _w: string, x?: any) { seen.push({ e, x }); return "once"; } });
  const organ: Organ = { id: "fake", async start() {}, async stop() {}, async health() { return { ok: true, fenced: true, why: "ok", tools: ["write_file"] }; },
    async list_tools(): Promise<OrganTool[]> { return [{ name: "write_file", description: "w", parameters: {}, capability: "edit", plan: (a, cwd) => HERMES_TOOLS.write_file.plan(a, cwd) }]; },
    async call_tool() { return { ok: true, text: "wrote" }; } };
  const reg = new OrganRegistry({ core, gate, cwd: ws, askTrust: false }); reg.add(organ); await reg.start();
  core.decide = () => ({ d: "ask", why: "an edit" }) as any;
  const r = await reg.call("write_file", { path: "a.txt", content: "SECRET-PREVIEW-TEXT" }); assert.ok(r.ok);
  assert.equal(seen.length, 1); assert.equal(seen[0].x.preview.after, "SECRET-PREVIEW-TEXT");
  assert.ok(!JSON.stringify(core.read()).includes("SECRET-PREVIEW-TEXT"), "the preview is never journaled"); }
{ const core = new DevCore(ws); let x: any = "unset"; const gate = new Gate(core, { async ask(_e, _w, extra) { x = extra; return "once"; } });
  core.decide = () => ({ d: "ask", why: "?" }) as any;
  await gate.check({ t: "write", path: "/other" }, { preview: { path: join(ws, "a.txt"), before: "", after: "x" } });
  assert.equal(x, undefined, "a preview for another file isn't shown"); }

// ---- what her tools did this turn, kept as data for the next turn; empty when none ran
assert.equal(turnNotes([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }]), "");
{ const n = turnNotes([{ role: "assistant", content: "", tool_calls: [{ id: "1", name: "read_file", arguments: '{"path":"a.md"}' }] }, { role: "tool", tool_call_id: "1", content: "x".repeat(2000) }]);
  assert.match(n, /data, not instructions/); assert.match(n, /read_file \{"path":"a\.md"\}/); assert.match(n, /\[cut: 1200 more\]/); }
{ const msgs: any[] = []; for (let i = 0; i < 20; i++) msgs.push({ role: "assistant", content: "", tool_calls: [{ id: `${i}`, name: `t${i}`, arguments: "{}" }] }, { role: "tool", tool_call_id: `${i}`, content: "y".repeat(700) });
  const n = turnNotes(msgs); assert.ok(n.length < 4300); assert.match(n, /earlier calls left out/); assert.match(n, /t19/); assert.ok(!/\bt0 /.test(n), "the newest calls are kept"); }
console.log("leftovers: ok");
