import assert from "node:assert"; import { DevCore } from "../src/core.ts"; import { wake, Idle } from "../src/boot.ts";
class T extends DevCore { get all() { return this.entries; } }
const c = new T("/ws"); c.journal("user.said", { said: "hi" }); c.journal("task.start", { id: "a" }); c.journal("task.start", { id: "b" }); c.journal("task.end", { id: "b" });
c.journal("decision.waiting", { id: "d1" });
const ran: string[] = [];
const idle = new Idle(c).add({ name: "dedupe", tier: "tidy", async run() { ran.push("tidy"); return "Tidied memory."; } })
  .add({ name: "practice", tier: "dream", async run() { ran.push("dream"); return "Practised 3 old tasks; 1 skill proposed."; } });
await idle.tick(0.5); await idle.tick(0.6); assert.deepEqual(ran, ["tidy"]);          // each tier once
await idle.tick(7); assert.deepEqual(ran, ["tidy", "dream"]);
const r = wake(c, c.all, Date.now() + 7 * 3.6e6);
assert.ok(r.ok && r.gapHours > 6.9); assert.deepEqual(r.unfinished, ["a"]); assert.equal(r.pending, 1);
assert.ok(r.brief.some(b => b.includes("Practised"))); console.log("boot: all passed");
