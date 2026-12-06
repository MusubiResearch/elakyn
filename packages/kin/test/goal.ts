// /goal: parsing, the judge's verdicts (and failing open), the stop rules (done, blocked, budget, stall) and the judge
// call itself against the MOCK model server (labelled: it answers from a script, it is not a model).
import assert from "node:assert";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { ModelLoop } from "../src/loop.ts";
import { Goals, parseGoal, readVerdict, judgePrompt, JUDGE_SYSTEM, describeGoal, continuation, driveGoal, type GoalEvent } from "../src/goal.ts";
import { startMockModel } from "./mock-model.ts";

// parsing: an objective, control words, -- for text that starts with one, --turns
assert.deepEqual(parseGoal(""), { op: "show" });
assert.deepEqual(parseGoal("Fix the auth tests until npm test passes"), { op: "set", text: "Fix the auth tests until npm test passes", max: undefined });
assert.deepEqual(parseGoal("pause"), { op: "pause", arg: "" });
assert.deepEqual(parseGoal("add keep public endpoints"), { op: "add", arg: "keep public endpoints" });
assert.deepEqual(parseGoal("-- pause the nightly job"), { op: "set", text: "pause the nightly job", max: undefined });
assert.deepEqual(parseGoal("ship it --turns 5"), { op: "set", text: "ship it", max: 5 });

// verdicts: JSON, a bare word, and anything else fails open to continue
assert.deepEqual(readVerdict('{"verdict":"done","reason":"tests pass: 12 passed"}'), { verdict: "done", reason: "tests pass: 12 passed" });
assert.deepEqual(readVerdict("Sure! ```{\"verdict\": \"BLOCKED\", \"reason\": \"needs a password\"}```"), { verdict: "blocked", reason: "needs a password" });
assert.equal(readVerdict("continue: run the suite").verdict, "continue");
assert.equal(readVerdict("I think it went well").verdict, "continue");
assert.equal(readVerdict(null).verdict, "continue");

// the judge sees the goal, the criteria and only the last 4 KB of the reply
{ const dir = mkdtempSync(join(tmpdir(), "goal-")); const gs = new Goals(dir); const g = gs.set("s1", "make the tests pass"); gs.save("s1", { ...g, criteria: ["no new deps"] });
  const p = judgePrompt(gs.get("s1")!, "x".repeat(9000) + "END"); assert.ok(p.includes("make the tests pass") && p.includes("1. no new deps") && p.endsWith("END") && p.length < 4300);
  assert.equal(statSync(join(dir, "s1.json")).mode & 0o777, 0o600); }

// stop rules
{ const gs = new Goals(mkdtempSync(join(tmpdir(), "goal-")));
  gs.set("a", "g"); let r = gs.step("a", { verdict: "continue", reason: "run tests" }); assert.equal(r.next, "continue"); assert.ok(r.next === "continue" && r.prompt.includes("turn 2 of 20"));
  r = gs.step("a", { verdict: "done", reason: "12 passed" }); assert.equal(r.next, "stop"); assert.equal(r.g.status, "done"); assert.equal(r.g.turns, 2);
  assert.equal(gs.step("a", { verdict: "continue", reason: "x" }).next, "stop", "a finished goal never continues");
  gs.set("b", "g"); assert.equal(gs.step("b", { verdict: "blocked", reason: "needs your OK" }).g.status, "blocked");
  gs.set("c", "g", 3); gs.step("c", { verdict: "continue", reason: "a" }); gs.step("c", { verdict: "continue", reason: "b" });
  r = gs.step("c", { verdict: "continue", reason: "c" }); assert.equal(r.g.status, "paused"); assert.match(r.g.why!, /all 3 turns/);
  gs.set("d", "g"); for (let i = 0; i < 2; i++) assert.equal(gs.step("d", { verdict: "continue", reason: "Same gap" }).next, "continue");
  r = gs.step("d", { verdict: "continue", reason: "same gap" }); assert.equal(r.g.status, "paused"); assert.match(r.g.why!, /stuck/);
  gs.set("e", "g"); gs.save("e", { ...gs.get("e")!, status: "paused" }); assert.equal(gs.step("e", { verdict: "continue", reason: "x" }).next, "stop", "a paused goal never continues");
  assert.throws(() => gs.set("f", "  "));
  assert.match(describeGoal(undefined), /No goal/); assert.match(describeGoal(gs.get("a")), /^Done: g\n2\/20 turns/);
  gs.clear("a"); assert.equal(gs.get("a"), undefined); }

// the judge call: loop.ask sends JUDGE_SYSTEM and the prompt, no skills, through the Gate (MOCK model)
{ const m = await startMockModel(() => ({ text: '{"verdict":"done","reason":"suite green"}' }));
  try {
    const core = new DevCore("/ws"); const gate = new Gate(core, { async ask() { return "once"; } });
    const loop = new ModelLoop(core, gate, () => ["a learned skill"], m.url, "mock-model");
    const gs = new Goals(mkdtempSync(join(tmpdir(), "goal-"))); const g = gs.set("s", "make it green");
    const v = readVerdict(await loop.ask(JUDGE_SYSTEM, judgePrompt(g, "ran npm test: 40 passed")));
    assert.deepEqual(v, { verdict: "done", reason: "suite green" });
    const sent = m.seen.find(s => s.path.endsWith("/chat/completions"))!.body.messages;
    assert.equal(sent[0].content, JUDGE_SYSTEM); assert.ok(!JSON.stringify(sent).includes("a learned skill")); assert.ok(sent[1].content.includes("40 passed"));
    const denied = new ModelLoop(core, new Gate(core, { async ask() { return "deny"; } }), () => [], "http://127.0.0.1:9/v1", "x");
    assert.equal(readVerdict(await denied.ask(JUDGE_SYSTEM, "x")).verdict, "continue", "a refused brain fails open; the budget is the backstop");
  } finally { await m.close(); } }

assert.ok(continuation({ text: "t", criteria: ["c1"], status: "active", turns: 0, max: 20, reasons: [], set: "" }, "next: run it").includes("Also required: c1"));
// what you say mid-goal joins it: the next step and the judge both see it; a paused goal takes no notes
{ const gs = new Goals(mkdtempSync(join(tmpdir(), "goal-"))); gs.set("n", "ship the docs");
  assert.ok(gs.note("n", "also cover Windows")); const g = gs.get("n")!; assert.deepEqual(g.notes, ["also cover Windows"]);
  assert.ok(judgePrompt(g, "done").includes("- also cover Windows"));
  assert.ok(continuation(g, "next: write it", ["also cover Windows"]).includes("take it into account, then keep going"));
  gs.save("n", { ...g, status: "paused" }); assert.equal(gs.note("n", "x"), false); }
// driveGoal, the loop the app runs, with a scripted turn and judge (MOCK: no model). A note said after turn 1 reaches
// turn 2's prompt and the judge; it ends on done; a preempt (pause/clear/esc) ends it without judging.
{ const gs = new Goals(mkdtempSync(join(tmpdir(), "goal-"))); gs.set("L", "write the doc");
  const turns: string[] = [], judged: string[] = [], ev: GoalEvent["kind"][] = []; let inbox: string[] = [];
  const end = await driveGoal({ goals: gs, session: "L", first: "write the doc",
    turn: async said => { turns.push(said); if (turns.length === 1) { gs.note("L", "mention Windows"); inbox.push("mention Windows"); } return `draft ${turns.length}`; },
    judge: async (_s, u) => { judged.push(u); return judged.length < 3 ? '{"verdict":"continue","reason":"step ' + judged.length + '"}' : '{"verdict":"done","reason":"doc written"}'; },
    preempted: () => false, takeNotes: () => { const f = inbox; inbox = []; return f; }, on: e => ev.push(e.kind) });
  assert.equal(end?.status, "done"); assert.equal(end?.turns, 3); assert.equal(turns.length, 3);
  assert.ok(turns[1].includes("- mention Windows") && !turns[2].includes("- mention Windows"), "a note is folded in once, on the next step");
  assert.ok(judged[1].includes("- mention Windows"), "the judge sees the note");
  assert.deepEqual(ev.filter(k => k === "stop").length, 1);
  gs.set("P", "g"); let n = 0; const r = await driveGoal({ goals: gs, session: "P", first: "g", turn: async () => "x", judge: async () => { n++; return null; }, preempted: () => true, takeNotes: () => [] });
  assert.equal(r, undefined); assert.equal(n, 0, "a preempted goal isn't judged");
  gs.set("B", "g", 2); const b = await driveGoal({ goals: gs, session: "B", first: "g", turn: async () => "x", judge: async () => "garbage", preempted: () => false, takeNotes: () => [] });
  assert.equal(b?.status, "paused"); assert.match(b!.why!, /all 2 turns/, "an unreadable judge fails open and the budget stops it"); }
console.log("goal: ok");
