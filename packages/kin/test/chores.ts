import assert from "node:assert"; import { DevCore, sha } from "../src/core.ts"; import { tidyJob, prepJob } from "../src/chores.ts"; import { Gate } from "../src/gate.ts";
const c = new DevCore("/ws"); const j = c.journal("x", {}); c.trustKind("user.");
const tag = { spool: "kin", spoolVersion: "0.1", thread: "t", mission: "m", at: "now", journalRef: j.hash };
for (const v of ["vim", "helix", "zed"]) c.intake({ key: "user.editor", kind: "preference", content: v, hash: sha(v), tag });
const note = await tidyJob().run(c, { cents: 0, modelCalls: 0 });
assert.match(String(note), /merged 2/); assert.equal(c.recall("user.editor")?.content, "zed");
let started = 0; const spool = (id: string) => ({ id, version: "1", async start() { started++; }, async brief() {}, async *run() {}, async harvest() { return { output: "", writes: [] }; }, async sleep() {} });
c.journal("spool.used", { id: "opencode" }); c.journal("spool.used", { id: "opencode" }); c.journal("spool.used", { id: "hermes" });
let g = new Gate(c, { async ask() { return "always"; } });
assert.equal(started, 0); await prepJob([spool("opencode"), spool("hermes"), spool("claw")], g).run(c, { cents: 0, modelCalls: 0 });
assert.equal(started, 0); // never granted -> no launch, no question
await g.check({ t: "exec", cmd: "spool opencode" }); // you say "always"
const p = await prepJob([spool("opencode"), spool("hermes")], g).run(c, { cents: 0, modelCalls: 0 });
assert.equal(started, 1); assert.match(String(p), /warmed up opencode/); console.log("chores: all passed");
