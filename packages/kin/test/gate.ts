import assert from "node:assert"; import { DevCore } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts";
const c = new DevCore("/ws"); const replies: Answer[] = ["deny", "always", "always", "deny"]; let asked = 0;
const g = new Gate(c, { async ask() { asked++; return replies.shift()!; } });
assert.equal(await g.check({ t: "write", path: "/ws/a" }), true); assert.equal(asked, 0);   // workspace: no question
assert.equal(await g.check({ t: "network", url: "http://x.io/v1" }), false);              // denied
assert.equal(await g.check({ t: "network", url: "http://x.io/v1" }), true);               // always
assert.equal(await g.check({ t: "network", url: "http://x.io/other" }), true); assert.equal(asked, 2); // remembered
assert.equal(await g.check({ t: "spend", cents: 100 }), true);
assert.equal(await g.check({ t: "spend", cents: 100 }), false); assert.equal(asked, 4); // spend always re-asks
g.revoke(); assert.deepEqual(g.list(), []); assert.ok(c.verifyJournal()); console.log("gate: all passed");
