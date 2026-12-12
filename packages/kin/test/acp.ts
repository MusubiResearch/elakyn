import assert from "node:assert"; import { DevCore } from "../src/core.ts"; import { Gate } from "../src/gate.ts"; import { AcpSpool, rpcMessage } from "../src/spools/acp.ts";
const core = new DevCore("/ws"); const asked: string[] = []; let answer: "once" | "deny" = "once";
const gate = new Gate(core, { async ask(e) { asked.push(JSON.stringify(e)); return answer; } });
const events: string[] = [];
const s = new AcpSpool({ id: "fake", command: process.execPath, args: [new URL("./fake-acp.mjs", import.meta.url).pathname], sandbox: { unsafe: true }, cwd: "/tmp", core, gate, model: "fake/b", onEvent: e => events.push(e.t) });
await s.start(); assert.equal(s.version, "9.9"); assert.deepEqual(s.models, ["fake/a", "fake/b"]);
await s.brief({ mission: "m", thread: "main", goal: "fix the test", context: "ctx" });
let text = ""; for await (const t of s.run()) text += t;
assert.equal(text, "On it. ran tests: once. Did: fix the test");           // child-session chatter stays out of her reply
assert.equal(asked.length, 1); assert.ok(asked[0].includes("npm test"));      // the command went through Kin's gate
const h = await s.harvest(); assert.deepEqual(h.writes.map(w => w.key), ["file:/ws/a.txt", "result:m:main"]);
assert.ok(h.writes.every(w => w.tag.spool === "fake" && w.tag.spoolVersion === "9.9"));
assert.equal(core.intake(h.writes[0]).v, "committed"); assert.ok(events.includes("tool"));
answer = "deny"; await s.brief({ mission: "m2", thread: "main", goal: "again", context: "" }); text = ""; for await (const t of s.run()) text += t;
assert.ok(text.includes("ran tests: reject"));                                 // "deny" reaches the harness as reject, never "always"
await s.sleep(); assert.ok(core.verifyJournal());
// a harness's uncaught exception: the reason in data.details is kept (found live: Hermes 1.0's 64K floor read as "Internal error")
assert.equal(rpcMessage({ message: "Internal error", data: { details: "Model x has a context window of 32,768 tokens,\n below the minimum" } }),
  "Internal error: Model x has a context window of 32,768 tokens, below the minimum");
assert.equal(rpcMessage({ message: "Invalid params", data: { errors: [] } }), "Invalid params"); assert.equal(rpcMessage({}), "error");
assert.equal(rpcMessage({ message: "boom", data: "boom" }), "boom");
console.log("acp: all passed");
