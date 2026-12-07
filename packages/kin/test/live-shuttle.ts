// Optional LIVE check: two real Hermes helpers on the same job in private copies, keep-the-winner by a real check.
// One is coached for its model's size, one isn't. Run with ELAKYN_LIVE_OLLAMA=1 and Hermes installed.
import assert from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { detect } from "../src/sandbox.ts";
import { hermesHelper } from "../src/spools/hermes.ts";
import { helperBrief, tierOf } from "../src/route.ts";
import { applyChanges, bestOf, summarize, type Worker } from "../src/shuttle.ts";
if (process.env.ELAKYN_LIVE_OLLAMA !== "1") { console.log("live-shuttle: skipped (set ELAKYN_LIVE_OLLAMA=1)"); process.exit(0); }
const model = process.env.ELAKYN_LIVE_MODEL ?? "qwen3:1.7b", base = process.env.ELAKYN_LIVE_BASE ?? "http://127.0.0.1:11434/v1";
const proj = mkdtempSync(join(tmpdir(), "shuttle-proj-")), root = mkdtempSync(join(tmpdir(), "shuttle-root-"));
writeFileSync(join(proj, "notes.txt"), "the thread is red\n");
const core = new DevCore(proj); const gate = new Gate(core, { async ask() { return "once"; } });
const unsafe = detect().backend === "none";
const work: Worker = async (dir, a) => {
  const coached = a.why === "coached";
  const h = hermesHelper({ route: { provider: "ollama", model: `ollama/${model}`, base }, home: mkdtempSync(join(tmpdir(), "hh-")), cwd: dir, core, gate, unsafe });
  await h.start(); await h.brief({ mission: "live", thread: a.why, goal: "Step 1: call read_file on notes.txt. Step 2: call write_file to create copy.txt whose content is the sentence you read in step 1.", context: coached ? helperBrief(tierOf(model), { "notes.txt": "the thread is red\n" }) : "" });
  let out = ""; for await (const t of h.run()) out += t; await h.sleep(); return { output: out };
};
const t0 = Date.now();
const tries = [{ helper: "hermes" as const, model: `${model} (coached)`, job: "", coach: tierOf(model), why: "coached" }, { helper: "hermes" as const, model: `${model} (uncoached)`, job: "", coach: "large" as const, why: "plain" }];
const r = await bestOf({ project: proj, root, job: "copy notes.txt into copy.txt", tries, work, check: "grep -qx 'the thread is red' copy.txt", gate, core });
console.log(`live-shuttle: ${Math.round((Date.now() - t0) / 1000)} s`);
for (const t of r.attempts) console.log(`  ${t.a.model}: ${t.error ?? (t.passed ? "passed" : "failed")} · ${summarize(t.changes).replace(/\n/g, "; ")} · copy.txt=${JSON.stringify(t.changes.find(c => c.path === "copy.txt")?.after ?? "")}`);
for (const t of r.attempts) console.log(`  ${t.a.model} said: ${JSON.stringify(t.output.slice(-300))}`);
console.log(`  winner: ${r.winner?.a.model ?? "none"}`);
assert.ok(r.winner, "one helper passed the check");
const ap = await applyChanges(proj, r.winner!.changes, gate, core); console.log(`  applied to project: ${ap.applied.join(", ")}`);
assert.equal(readFileSync(join(proj, "copy.txt"), "utf8").trim(), "the thread is red");
console.log("live-shuttle: all passed");
