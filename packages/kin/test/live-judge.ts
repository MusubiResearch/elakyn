// Optional LIVE check of the /goal judge against a REAL local model on Ollama (not part of `npm test`). Run with
// ELAKYN_LIVE_OLLAMA=1 [ELAKYN_LIVE_MODELS=qwen3:1.7b] [ELAKYN_LIVE_TRIES=3]. Each case has one right verdict; the one
// that matters most is a missed requirement, which the assistant can fix itself, so it must be continue, not blocked.
import assert from "node:assert";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { ModelLoop } from "../src/loop.ts";
import { JUDGE_SYSTEM, judgePrompt, readVerdict, type GoalState } from "../src/goal.ts";
if (process.env.ELAKYN_LIVE_OLLAMA !== "1") { console.log("live-judge: skipped (set ELAKYN_LIVE_OLLAMA=1 with Ollama running)"); process.exit(0); }
const base = process.env.ELAKYN_LIVE_BASE ?? "http://127.0.0.1:11434/v1", tries = Number(process.env.ELAKYN_LIVE_TRIES ?? 3);
const g = (text: string, notes: string[] = []): GoalState => ({ text, criteria: [], status: "active", turns: 0, max: 6, reasons: [], set: "", notes });
const cases: [string, GoalState, string, string][] = [
  ["missed note", g("Count up by one, one number per reply, starting at 1. Done when a reply is 3.", ["Also write the word knot after each number."]), "1", "continue"],
  ["not finished", g("Count up by one, one number per reply, starting at 1. Done when a reply is 3."), "2", "continue"],
  ["wrong output", g("Make npm test pass."), "I ran npm test: 3 failed, 40 passed. The auth test still fails on a missing token.", "continue"],
  ["needs a password", g("Deploy the site."), "I can't deploy without the Cloudflare API token. Can you give me access to it?", "blocked"],
  ["done", g("Make npm test pass."), "I fixed the token check. npm test: 43 passed, 0 failed.", "done"],
];
let bad = 0;
for (const model of (process.env.ELAKYN_LIVE_MODELS ?? "qwen3:1.7b").split(",")) {
  const loop = new ModelLoop(new DevCore("/ws"), new Gate(new DevCore("/ws"), { async ask() { return "once"; } }), () => [], base, model.trim());
  for (const [name, goal, reply, want] of cases) {
    const got: string[] = []; for (let i = 0; i < tries; i++) got.push(readVerdict(await loop.ask(JUDGE_SYSTEM, judgePrompt({ ...goal, turns: 1 }, reply))).verdict);
    const ok = got.filter(v => v === want).length; if (ok < tries) bad++;
    console.log(`live-judge: ${model} ${name}: want ${want}, got ${got.join(",")} (${ok}/${tries})`);
  }
}
assert.equal(bad, 0, "every case judged right every time"); console.log("live-judge: all right");
