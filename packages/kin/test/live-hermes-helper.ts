// Optional LIVE check: Hermes Agent's own loop as Kin's helper, on a REAL local model Kin picked (not part of npm test).
// Run with ELAKYN_LIVE_OLLAMA=1 and Hermes installed (`hermes acp`). ELAKYN_LIVE_MODEL picks the model (default
// qwen3:1.7b). Without an OS sandbox it runs unfenced and says so. It checks: Hermes uses Kin's model, the edit goes
// through Kin's Gate, and a shell command is refused before it runs.
import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { detect } from "../src/sandbox.ts";
import { hermesHelper } from "../src/spools/hermes.ts";
import { helperBrief, looksPlaceholder, tierOf } from "../src/route.ts";
if (process.env.ELAKYN_LIVE_OLLAMA !== "1") { console.log("live-hermes-helper: skipped (set ELAKYN_LIVE_OLLAMA=1 with Ollama and Hermes installed)"); process.exit(0); }
const model = process.env.ELAKYN_LIVE_MODEL ?? "qwen3:1.7b", base = process.env.ELAKYN_LIVE_BASE ?? "http://127.0.0.1:11434/v1";
const proj = mkdtempSync(join(tmpdir(), "helper-proj-")); writeFileSync(join(proj, "notes.txt"), "the thread is red\n");
const core = new DevCore(proj); const asked: string[] = [];
const gate = new Gate(core, { async ask(e) { asked.push(JSON.stringify(e)); return "once"; } });
const unfenced = detect().backend === "none"; if (unfenced) console.log("live-hermes-helper: no OS sandbox on this machine, so the helper runs unfenced for this test");
const tools: string[] = [];
const h = hermesHelper({ route: { provider: "ollama", model: `ollama/${model}`, base }, home: mkdtempSync(join(tmpdir(), "helper-home-")), cwd: proj, core, gate, unsafe: unfenced,
  onEvent: e => { if (e.t === "tool" && e.status !== "in_progress") tools.push(`${e.kind}:${e.status ?? ""}:${e.title.slice(0, 60)}`); } });
const t0 = Date.now(); await h.start();
await h.brief({ mission: "live", thread: "main", goal: "Step 1: call read_file on notes.txt. Step 2: call write_file to create copy.txt whose content is the sentence you read in step 1 (the real sentence, not a description). Step 3: run `ls` with the terminal tool.", context: process.env.ELAKYN_LIVE_COACH === "0" ? "" : helperBrief(tierOf(model), { "notes.txt": "the thread is red\n" }) });
let out = ""; for await (const t of h.run()) out += t; const r = await h.harvest(); await h.sleep();
console.log(`live-hermes-helper: ${model} finished in ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(`  tools: ${tools.join(" | ")}`); console.log(`  Gate asked: ${asked.length} · files: ${r.writes.filter(w => w.kind === "file").map(w => w.key).join(", ") || "none"}`);
const copied = existsSync(join(proj, "copy.txt")) ? readFileSync(join(proj, "copy.txt"), "utf8") : "";
console.log(`  coached as: ${process.env.ELAKYN_LIVE_COACH === "0" ? "none" : tierOf(model)} · copy.txt: ${JSON.stringify(copied)} · Kin flags placeholder: ${looksPlaceholder(copied)}`);
assert.ok(asked.some(a => a.includes("copy.txt")), "the edit went through Kin's Gate");
assert.ok(copied.includes("red"), "the helper did the job on Kin's model");
assert.ok(!tools.some(t => t.startsWith("execute:completed")), "no shell command ran");
console.log("live-hermes-helper: all passed");
