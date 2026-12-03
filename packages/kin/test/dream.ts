import assert from "node:assert"; import { DevCore } from "../src/core.ts"; import { dream, dreamJob, type Case } from "../src/dream.ts";
const c = new DevCore("/ws");
const cases: Case[] = [
  { id: "add", prompt: "2+2", check: o => o === "4" },
  { id: "caps", prompt: "shout hi", check: o => o === "HI" },
  { id: "rev", prompt: "reverse abc", check: o => o === "cba" },
];
// fake solver: skills change behaviour
const solver = { async solve(p: string, skills: string[]) {
  if (p === "2+2") return skills.includes("BREAK MATH") ? "5" : "4";
  if (p === "shout hi") return skills.includes("uppercase when asked to shout") ? "HI" : "hi";
  return "abc";
} };
const src = { cases: () => cases, activeSkills: () => [],
  proposals: () => [{ name: "shout", text: "uppercase when asked to shout", reason: "failed shout task" }, { name: "bad", text: "BREAK MATH", reason: "test" }] };
const t = await dream(c, src, solver, { cents: 0, modelCalls: 50 });
assert.equal(t[0].verdict, "keep"); assert.equal(t[1].verdict, "drop"); assert.deepEqual(t[1].regressions, ["add"]);
assert.ok(c.read().some(e => e.kind === "decision.waiting"));
const short = await dream(new DevCore("/ws"), src, solver, { cents: 0, modelCalls: 4 }); // baseline 3 + 1 call left
assert.equal(short[0].verdict, "unfinished");
const note = await dreamJob(src, solver).run(new DevCore("/ws"), { cents: 0, modelCalls: 50 });
assert.match(String(note), /1 made me better/); console.log("dream: all passed");
