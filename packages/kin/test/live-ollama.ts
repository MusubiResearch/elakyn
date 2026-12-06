// Optional LIVE checks against a REAL local model on Ollama (not part of `npm test`: it needs Ollama running and a model
// pulled). Run with ELAKYN_LIVE_OLLAMA=1 [ELAKYN_LIVE_MODELS="qwen3:1.7b,qwen3:4b"] [ELAKYN_LIVE_TRIES=5]. Nothing here
// is a mock: the tool check and the /goal loop (driveGoal, the same function the terminal app runs) talk to the model.
import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OpenAICompatBrain } from "../src/brain/openai.ts";
import { checkToolUse, describeToolCheck } from "../src/toolcheck.ts";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { ModelLoop, type Msg } from "../src/loop.ts";
import { Goals, driveGoal } from "../src/goal.ts";
if (process.env.ELAKYN_LIVE_OLLAMA !== "1") { console.log("live-ollama: skipped (set ELAKYN_LIVE_OLLAMA=1 with Ollama running)"); process.exit(0); }
const base = process.env.ELAKYN_LIVE_BASE ?? "http://127.0.0.1:11434/v1";
const models = (process.env.ELAKYN_LIVE_MODELS ?? "qwen3:1.7b").split(",").map(s => s.trim()).filter(Boolean);
const tries = Number(process.env.ELAKYN_LIVE_TRIES ?? 5);
const report: Record<string, unknown> = {};
for (const model of models) {
  const brain = new OpenAICompatBrain({ provider: "ollama", model, base, source: "free" });
  // 1. tool use, several tries (small models are flaky, so one lucky call proves little)
  const runs = []; for (let i = 0; i < tries; i++) runs.push(await checkToolUse(brain, { signal: AbortSignal.timeout(240_000) }));
  const good = runs.filter(r => r.ok).length;
  console.log(`live-ollama: ${model} tool calls ${good}/${tries} real · ${runs.map(r => r.ok ? "ok" : r.why).join(",")} · ${Math.round(runs.reduce((a, r) => a + r.ms, 0) / tries)} ms avg`);
  if (good < tries) console.log(`  ${describeToolCheck(model, runs.find(r => !r.ok)!)}`);
  // 2. /goal, live: real turns, a real judge, a note said after turn 1, a small budget as the backstop
  const core = new DevCore("/ws"); const gate = new Gate(core, { async ask() { return "once"; } });
  const loop = new ModelLoop(core, gate, () => [], base, model);
  const gs = new Goals(mkdtempSync(join(tmpdir(), "live-goal-"))); const goal = "Count up by one, one number per reply, starting at 1. Each reply is only the next number. Done when a reply is 3.";
  gs.set("live", goal, 6); const history: Msg[] = []; const turns: string[] = [], verdicts: string[] = []; let inbox: string[] = [], sent = false; const t0 = Date.now();
  const end = await driveGoal({ goals: gs, session: "live", first: goal,
    turn: async said => { turns.push(said); history.push({ role: "user", content: said }); const r = await loop.turn(history); history.push({ role: "assistant", content: r });
      if (!sent) { sent = true; gs.note("live", "Also write the word knot after each number."); inbox.push("Also write the word knot after each number."); } return r; },
    judge: (s, u) => loop.ask(s, u), preempted: () => false, takeNotes: () => { const f = inbox; inbox = []; return f; },
    on: e => { if (e.kind === "judged") verdicts.push(`${e.verdict.verdict}: ${e.verdict.reason}`); } });
  console.log(`live-ollama: ${model} /goal ended ${end?.status} after ${end?.turns}/${end?.max} turns in ${Math.round((Date.now() - t0) / 1000)} s`);
  verdicts.forEach((v, i) => console.log(`  judge ${i + 1}: ${v.slice(0, 140)}`));
  assert.ok(end && ["done", "blocked", "paused"].includes(end.status), "the loop always ends");
  assert.ok(end!.turns <= 6, "the budget holds");
  if (turns.length > 1) assert.ok(turns[1].includes("knot"), "the note reached the next step");
  report[model] = { toolCalls: `${good}/${tries}`, goal: end?.status, turns: end?.turns, verdicts };
}
console.log("live-ollama: done " + JSON.stringify(report));
