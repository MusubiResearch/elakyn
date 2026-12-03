import assert from "node:assert"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { DevCore } from "../src/core.ts"; import { SkillStore, reflect } from "../src/reflect.ts"; import { dream } from "../src/dream.ts";
const dir = mkdtempSync(join(tmpdir(), "elakyn-")); const c = new DevCore("/ws");
c.journal("task.end", { id: "t1", prompt: "shout hi", output: "hi", ok: false, expect: { kind: "equals", value: "HI" }, feedback: "I said shout" });
c.journal("task.end", { id: "t2", prompt: "2+2", output: "4", ok: true });
let store = new SkillStore(dir);
const drafter = { async draft(t: any) { return { name: "shout", text: "uppercase when asked to shout", reason: t.feedback }; } };
assert.deepEqual(await reflect(c, store, drafter, 5), { failures: 1, drafted: 1 });
assert.deepEqual(await reflect(c, store, drafter, 5), { failures: 0, drafted: 0 }); // never re-reflects
store = new SkillStore(dir); assert.equal(store.practice.length, 1); assert.equal(store.pending.length, 1); // survived restart
const solver = { async solve(p: string, s: string[]) { return p === "shout hi" && s.includes("uppercase when asked to shout") ? "HI" : "hi"; } };
const t = await dream(c, store, solver, { cents: 0, modelCalls: 10 }); assert.equal(t[0].verdict, "keep");
assert.ok(store.adopt("shout")); assert.deepEqual(store.activeSkills(), ["uppercase when asked to shout"]); assert.equal(store.pending.length, 0);
console.log("reflect: all passed");
