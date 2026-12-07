// LIVE: Kin's hand_off tool end to end. Real Hermes (`hermes acp`) on a real local model, inside bubblewrap with no
// network, reaching its model only through Kin's checkpoint; a real check; the diff back through the Gate.
// Run with ELAKYN_LIVE_OLLAMA=1, Hermes installed, Ollama serving ELAKYN_LIVE_MODEL (default qwen3:1.7b).
import assert from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { HelpersOrgan, hermesRunner } from "../src/organs/helpers.ts";
import { profileOf } from "../src/route.ts";
import { detect } from "../src/sandbox.ts";
import { Pool } from "../src/pool.ts";
if (process.env.ELAKYN_LIVE_OLLAMA !== "1") { console.log("live-hand-off: skipped (set ELAKYN_LIVE_OLLAMA=1)"); process.exit(0); }
const model = process.env.ELAKYN_LIVE_MODEL ?? "qwen3:1.7b", base = process.env.ELAKYN_LIVE_BASE ?? "http://127.0.0.1:11434/v1", ref = `ollama/${model}`;
const proj = mkdtempSync(join(tmpdir(), "lho-")), home = mkdtempSync(join(tmpdir(), "lhoh-"));
writeFileSync(join(proj, "notes.txt"), "the thread is red\n");
const core = new DevCore(proj), asked: string[] = []; const gate = new Gate(core, { async ask(e) { asked.push(JSON.stringify(e)); return "once"; } });
const backend = detect(true).backend; console.log(`live-hand-off: ${model}, fence ${backend}`);
const own = profileOf(ref, { local: true, context: 40_960, check: { ok: true, ms: 7000 } }), pool = new Pool(join(home, "pool.jsonl"));
const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
reg.add(new HelpersOrgan({ cwd: proj, home, core, gate, pool, own: () => own, models: () => [], have: () => ({ hermes: true }), baseOf: () => base, backend,
  run: hermesRunner({ core, home, route: r => ({ provider: "ollama", model: r, base }), sandboxMode: () => "workspace", unsafe: backend === "none" }) }), { other: 10 });
await reg.start();
const t0 = Date.now();
const r = await reg.call("hand_off", { job: "Step 1: call read_file on notes.txt. Step 2: call write_file to create copy.txt whose content is the sentence you read in step 1 (the real sentence, not a description).", check: "grep -qx 'the thread is red' copy.txt", network: "locked" });
console.log(`  ${Math.round((Date.now() - t0) / 1000)} s\n${r.text.split("\n").slice(0, 6).map(l => "  " + l).join("\n")}`);
const all = core.read(); console.log(`  journal: ${all.map(e => e.kind).join(", ")}`);
const wr = all.find(e => e.kind === "wild.run"); console.log(`  wild.run: ${JSON.stringify(wr?.body).slice(0, 600)}`);
console.log(`  pool: ${[...pool.lessons.values()].map(l => `${l.kind}: ${l.text.slice(0, 60)}`).join(" | ") || "empty"}`);
assert.match(asked[0] ?? "", /hand off to helpers/); assert.match(r.text, /probation/);
// the pipeline's promises hold whatever the model does: only passing work reaches the project
const got = existsSync(join(proj, "copy.txt")) ? readFileSync(join(proj, "copy.txt"), "utf8").trim() : undefined;
if (/passed the check/.test(r.text)) assert.equal(got, "the thread is red", "passing work came back"); else assert.equal(got, undefined, "failing work stayed out");
assert.ok(core.read().some(e => e.kind === "spool.permission"), "the helper's edit went through Kin's Gate");
console.log(`  model result: ${/passed the check/.test(r.text) ? "passed" : "failed the check (held back)"}`);
console.log("live-hand-off: all passed");
