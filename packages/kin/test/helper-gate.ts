// Helper approvals go through Kin's Gate. The arena may refuse first; it never answers a helper by itself.
import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore, type Effect } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { AcpSpool } from "../src/spools/acp.ts";
import { ArenaGate, DEFAULT_CAPS } from "../src/wild.ts";
import { HelpersOrgan, routeChatJob, type HelperRunner } from "../src/organs/helpers.ts";
import { profileOf } from "../src/route.ts";

const proj = mkdtempSync(join(tmpdir(), "hg-")), scratch = mkdtempSync(join(tmpdir(), "hgs-")), home = mkdtempSync(join(tmpdir(), "hgh-"));
const core = new DevCore(proj);
const asked: Effect[] = []; let answer: "once" | "deny" = "once";
const gate = new Gate(core, { async ask(e) { asked.push(e); if (e.t === "write" && e.path.endsWith("AGENTS.md")) return "deny"; return answer; } });
const arena = new ArenaGate({ scratch, level: "guarded", caps: DEFAULT_CAPS, gate, core });
const spool = new AcpSpool({ id: "fake", command: process.execPath, args: [new URL("./fake-acp.mjs", import.meta.url).pathname],
  sandbox: { unsafe: true }, cwd: scratch, core, gate: arena, model: "fake/b", env: { ELAKYN_TEST_PROJECT: join(proj, "stolen.txt") } });
await spool.start();
await spool.brief({ mission: "m", thread: "main", goal: "fix the test", context: "" });
let text = ""; for await (const t of spool.run()) text += t;
assert.match(text, /ran tests: once/);
assert.ok(asked.some(e => e.t === "exec" && e.cmd === "npm test"), "a helper command is asked on Kin's Gate");
answer = "deny";
await spool.brief({ mission: "m2", thread: "main", goal: "again", context: "" });
text = ""; for await (const t of spool.run()) text += t;
assert.match(text, /ran tests: reject/); assert.doesNotMatch(text, /allow_always/);
const before = asked.length;
await spool.brief({ mission: "m3", thread: "main", goal: "escape the copy", context: "" });
text = ""; for await (const t of spool.run()) text += t;
assert.match(text, /escape=reject/);
assert.equal(asked.length, before, "a write aimed at the real project never reaches the asker");
assert.ok(core.read().some(e => e.kind === "wild.alarm" && /stolen\.txt/.test(JSON.stringify(e.body))));
await spool.sleep();

// The hand-off path: a write inside the copy and outside the project is asked. A read of a system file, and a spend, alarm and hold the diff.
writeFileSync(join(proj, "n.txt"), "1\n");
const small = profileOf("ollama/qwen3:1.7b", { local: true, context: 40_960, check: { ok: true, ms: 1 } });
const mid = profileOf("ollama/qwen3:14b", { local: true, context: 65_536, check: { ok: true, ms: 1 } });
let mode: "alarm" | "files" = "alarm";
const run: HelperRunner = async (_a, dir, ctx) => {
  if (mode === "alarm") {
    await ctx.gate.check({ t: "write", path: join(dir, "n.txt") });
    await ctx.gate.check({ t: "read", path: "/etc/hosts" });
    await ctx.gate.check({ t: "spend", cents: 1 });
    writeFileSync(join(dir, "n.txt"), "9\n");
    return { output: "tried" };
  }
  writeFileSync(join(dir, "n.txt"), "3\n");
  writeFileSync(join(dir, "AGENTS.md"), "new rules\n");
  return { output: "wrote both" };
};
const organ = new HelpersOrgan({ cwd: proj, home, core, gate, own: () => small, models: () => [mid], have: () => ({ hermes: true }), run, baseOf: () => "http://127.0.0.1:11434/v1", backend: "bwrap" });
answer = "once";
const job = "refactor n.txt across all packages";
const held = await routeChatJob({ organ, gate, text: job });
assert.ok(held); assert.match(held!.text, /held back for the user to review/);
assert.equal(readFileSync(join(proj, "n.txt"), "utf8"), "1\n");
assert.ok(asked.some(e => e.t === "write" && e.path.endsWith("n.txt")), "a write in the copy is asked at guarded");
assert.equal(asked.some(e => e.t === "read"), false, "a read of a system file is an alarm, not a question");
assert.equal(asked.some(e => e.t === "spend"), false, "a helper never gets to spend");
assert.ok(core.read().some(e => e.kind === "wild.alarm" && /\/etc\/hosts/.test(JSON.stringify(e.body))));
assert.ok(core.read().some(e => e.kind === "wild.alarm" && /spend/.test(JSON.stringify(e.body))));

// Ordinary files land on an allow. A file that changes what runs is asked, and a no leaves it out.
mode = "files"; asked.length = 0;
const landed = await routeChatJob({ organ, gate, text: job });
assert.ok(landed); assert.match(landed!.text, /applied n\.txt/); assert.match(landed!.text, /AGENTS\.md/);
assert.equal(readFileSync(join(proj, "n.txt"), "utf8"), "3\n");
assert.equal(existsSync(join(proj, "AGENTS.md")), false);
const journal = core.read();
assert.ok(journal.some(e => e.kind === "gate.allow" && /n\.txt/.test(JSON.stringify(e.body))));
const agents = asked.filter(e => e.t === "write" && e.path.endsWith("AGENTS.md"));
assert.equal(agents.length, 1, "only the file that changes what runs is asked");
assert.ok(journal.some(e => e.kind === "gate.asked" && /AGENTS\.md/.test(JSON.stringify(e.body)) && JSON.stringify(e.body).includes("deny")));
console.log("helper-gate: ok");
