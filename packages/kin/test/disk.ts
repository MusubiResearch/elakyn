import assert from "node:assert"; import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { sha } from "../src/core.ts"; import { DiskCore } from "../src/disk.ts"; import { Gate } from "../src/gate.ts";
const dir = mkdtempSync(join(tmpdir(), "elakyn-"));
let c = new DiskCore("/ws", dir); const j = c.journal("spool.wrote", {});
c.intake({ key: "user.name", kind: "fact", content: "Pablo", hash: sha("Pablo"), tag: { spool: "kin", spoolVersion: "0.1", thread: "t", mission: "m", at: "now", journalRef: j.hash } });
c.trustKind("user.");
let g = new Gate(c, { async ask() { return "always"; } }, join(dir, "grants.json")); await g.check({ t: "network", url: "http://m.io/v1" });
// restart
c = new DiskCore("/ws", dir); assert.equal(c.recall("user.name")?.content, "Pablo"); assert.ok(c.verifyJournal());
g = new Gate(c, { async ask() { throw new Error("should not ask"); } }, join(dir, "grants.json"));
assert.equal(await g.check({ t: "network", url: "http://m.io/v1" }), true);
// tamper
const jf = join(dir, "journal.jsonl"); writeFileSync(jf, readFileSync(jf, "utf8").replace("spool.wrote", "spool.forged"));
assert.throws(() => new DiskCore("/ws", dir), /altered/);
console.log("disk: all passed");
