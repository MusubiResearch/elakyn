// Rewind: snapshots before each turn, and a rewind that puts files and talk back (and can itself be undone).
import assert from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path";
import { Rewind } from "../src/rewind.ts";
import { SessionStore } from "../src/sessions.ts";

const root = mkdtempSync(join(tmpdir(), "kin-rewind-")), proj = join(root, "proj"), home = join(root, "home");
mkdirSync(join(proj, "src"), { recursive: true }); mkdirSync(join(proj, "node_modules/x"), { recursive: true });
const put = (f: string, s: string) => writeFileSync(join(proj, f), s), get = (f: string) => readFileSync(join(proj, f), "utf8");
put("src/a.ts", "a1"); put("README.md", "r1"); put(".env", "SECRET=1"); put("node_modules/x/i.js", "dep1");

const rw = new Rewind(proj, home), sid = "s1";
assert.equal(rw.snapshot(sid, 0, "first ask"), true);
// turn 1 changes a file, adds one, touches the dependency and the secret
put("src/a.ts", "a2"); put("src/new.ts", "n"); put(".env", "SECRET=2"); put("node_modules/x/i.js", "dep2");
assert.equal(rw.snapshot(sid, 1, "second ask"), true);
put("README.md", "r3");
assert.deepEqual(rw.turns(sid).map(s => s.turn), [0, 1]);
assert.ok(!Object.keys(rw.turns(sid)[0].files).some(f => f.includes(".env") || f.includes("node_modules")), "secrets and dependencies are never snapshotted");

// back to before turn 1: turn 0 changes kept, the README edit made after turn 1 undone
let r = rw.rewindTo(sid, 1);
assert.equal(r.ok, true); assert.equal(get("README.md"), "r1"); assert.equal(get("src/a.ts"), "a2"); assert.ok(existsSync(join(proj, "src/new.ts")));
// back to before turn 0: everything the turns did is gone, but .env and node_modules are left alone
r = rw.rewindTo(sid, 0);
assert.equal(r.ok, true); assert.equal(get("src/a.ts"), "a1"); assert.equal(existsSync(join(proj, "src/new.ts")), false);
assert.deepEqual(r.removed, ["src/new.ts"]); assert.equal(get(".env"), "SECRET=2"); assert.equal(get("node_modules/x/i.js"), "dep2");
// undo the rewind: back to how it was just before it
r = rw.undo(sid); assert.equal(r.ok, true); assert.equal(get("src/a.ts"), "a2"); assert.ok(existsSync(join(proj, "src/new.ts"))); assert.equal(get("README.md"), "r1");
assert.equal(rw.rewindTo(sid, 7).ok, false, "no snapshot, no change");

// unchanged files are stored once
const blobs = readdirSync(join(rw.dir, "blobs")).length; rw.snapshot(sid, 2, "again"); assert.equal(readdirSync(join(rw.dir, "blobs")).length, blobs);

// a symlinked folder is never written through
const outside = join(root, "outside"); mkdirSync(outside); symlinkSync(outside, join(proj, "link"));
rw.snapshot(sid, 3, "with link"); assert.ok(!Object.keys(rw.turns(sid).at(-1)!.files).some(f => f.startsWith("link")));

// the talk: cut keeps the first N user turns, uncut brings them back
const ss = new SessionStore(proj, home), id = ss.create("main");
for (const [u, a] of [["one", "1"], ["two", "2"], ["three", "3"]]) { ss.append(id, { role: "user", content: u }); ss.append(id, { role: "assistant", content: a }); }
ss.cut(id, 1); assert.deepEqual(ss.load(id)!.messages.map(m => m.content), ["one", "1"]);
ss.uncut(id); assert.deepEqual(ss.load(id)!.messages.map(m => m.content), ["one", "1", "two", "2", "three", "3"]);
ss.cut(id, 0); ss.append(id, { role: "user", content: "fresh" }); assert.deepEqual(ss.load(id)!.messages.map(m => m.content), ["fresh"]);
// the header title follows the talk: rewinding past the turn it came from takes it away; undo brings it back; a /rename stays
{ const t = new SessionStore(proj, home), tid = t.create("main");
  t.append(tid, { role: "user", content: "The test fails. Find the bug" }); t.append(tid, { role: "assistant", content: "ok" });
  t.append(tid, { role: "user", content: "now the docs" }); assert.equal(t.load(tid)!.title, "The test fails. Find the bug");
  t.cut(tid, 0); assert.equal(t.load(tid)!.title, "untitled", "no turn left: no stale title"); assert.equal(t.load(tid)!.turns, 0);
  t.uncut(tid); assert.equal(t.load(tid)!.title, "The test fails. Find the bug");
  t.cut(tid, 0); t.append(tid, { role: "user", content: "something else" }); assert.equal(t.load(tid)!.title, "something else", "the next turn names it");
  t.rename(tid, "My title"); t.cut(tid, 0); assert.equal(t.load(tid)!.title, "My title", "a title you set stays"); }
console.log("rewind ok");
