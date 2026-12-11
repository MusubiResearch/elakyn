import assert from "node:assert"; import { DevCore } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts";
const c = new DevCore("/ws"); const replies: Answer[] = ["deny", "always", "always", "deny"]; let asked = 0;
const g = new Gate(c, { async ask() { asked++; return replies.shift()!; } });
assert.equal(await g.check({ t: "write", path: "/ws/a" }), true); assert.equal(asked, 0);   // workspace: no question
assert.equal(await g.check({ t: "network", url: "http://x.io/v1" }), false);              // denied
assert.equal(await g.check({ t: "network", url: "http://x.io/v1" }), true);               // always
assert.equal(await g.check({ t: "network", url: "http://x.io/other" }), true); assert.equal(asked, 2); // remembered
assert.equal(await g.check({ t: "spend", cents: 100 }), true);
assert.equal(await g.check({ t: "spend", cents: 100 }), false); assert.equal(asked, 4); // spend always re-asks
g.revoke(); assert.deepEqual(g.list(), []); assert.ok(c.verifyJournal());
// "Allow once" for a host: the next check still asks (once means once), but /status's read-only ping may see that you
// allowed it this launch instead of showing a second card. It grants nothing and isn't saved.
{ const c2 = new DevCore("/ws"); const r2: Answer[] = ["once", "deny"]; let n = 0; const g2 = new Gate(c2, { async ask() { n++; return r2.shift()!; } });
  const net = { t: "network" as const, url: "https://opencode.ai/inference/openai/v1" };
  assert.equal(g2.allowedOnceThisLaunch(net), false);
  assert.equal(await g2.check(net), true); assert.equal(g2.allowedOnceThisLaunch(net), true); assert.equal(g2.allowedOnceThisLaunch({ t: "network", url: "https://other.example/" }), false);
  assert.equal(await g2.check(net), false); assert.equal(n, 2, "check() still asks each time"); assert.deepEqual(g2.list(), [], "nothing was granted"); }
console.log("gate: all passed");
