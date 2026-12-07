// The Shuttle: private copies, one diff, keep-the-winner, Kin as coordinator, and a remote helper's command line.
import assert from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { profileOf } from "../src/route.ts";
import { applyChanges, bestOf, coordinate, diffTrees, dropScratch, lineDiff, makeScratch, summarize, winRate, type Worker } from "../src/shuttle.ts";
import { remoteHelper } from "../src/spools/hermes.ts";

const proj = mkdtempSync(join(tmpdir(), "proj-")), root = mkdtempSync(join(tmpdir(), "scratch-"));
writeFileSync(join(proj, "a.txt"), "one\ntwo\nthree\n"); writeFileSync(join(proj, ".env"), "KEY=secret"); mkdirSync(join(proj, ".git")); writeFileSync(join(proj, ".git", "HEAD"), "x");
mkdirSync(join(proj, "node_modules")); writeFileSync(join(proj, "node_modules", "big.js"), "x");
const core = new DevCore(proj); const asked: string[] = []; let answer: "once" | "deny" = "once";
const gate = new Gate(core, { async ask(e) { asked.push(JSON.stringify(e)); return answer; } });

// 1. a private copy: no secrets, no .git, no dependencies
const s = makeScratch(proj, root, "hermes");
assert.ok(existsSync(join(s, "a.txt")) && !existsSync(join(s, ".env")) && !existsSync(join(s, ".git")) && !existsSync(join(s, "node_modules")));
writeFileSync(join(s, "a.txt"), "one\n2\nthree\n"); writeFileSync(join(s, "b.txt"), "new\n"); symlinkSync("/etc/passwd", join(s, "leak"));
// 2. one diff
const ch = diffTrees(proj, s);
assert.deepEqual(ch.map(c => [c.kind, c.path]), [["changed", "a.txt"], ["added", "b.txt"]], "symlinks and secrets never show up");
assert.equal(ch[0].added, 1); assert.equal(ch[0].removed, 1); assert.match(ch[0].diff, /^-two$/m); assert.match(ch[0].diff, /^\+2$/m);
assert.equal(summarize(ch), "changed a.txt (+1 -1)\nadded b.txt (+1 -0)"); assert.equal(lineDiff("a", "a").added, 0);
// nothing touched your project yet
assert.equal(readFileSync(join(proj, "a.txt"), "utf8"), "one\ntwo\nthree\n");
// you changed b.txt? (no, a.txt) meanwhile: that file is skipped, the rest lands through the Gate
writeFileSync(join(proj, "a.txt"), "one\ntwo\nthree\nmine\n");
const r = await applyChanges(proj, ch, gate, core);
assert.deepEqual(r.applied, ["b.txt"]); assert.equal(r.skipped[0].path, "a.txt"); assert.match(r.skipped[0].why, /you changed it/);
assert.equal(readFileSync(join(proj, "b.txt"), "utf8"), "new\n"); writeFileSync(join(proj, "a.txt"), "one\ntwo\nthree\n");
dropScratch(s, root); assert.ok(!existsSync(s)); dropScratch("/etc", root); // only ever inside the scratch root

// 3. keep the winner: two try, one breaks the check, the passing one with the smaller diff wins
const work: Worker = async (dir, a) => {
  if (a.model === "bad") { writeFileSync(join(dir, "a.txt"), "broken\n"); return { output: "done" }; }
  if (a.model === "wordy") { writeFileSync(join(dir, "a.txt"), "one\nTWO\nthree\nextra\nextra\n"); return { output: "done" }; }
  if (a.model === "boom") throw new Error("model went away");
  writeFileSync(join(dir, "a.txt"), "one\nTWO\nthree\n"); return { output: "done" };
};
const tries = ["bad", "wordy", "tight", "boom"].map(model => ({ helper: "hermes" as const, model, job: "", coach: "large" as const, why: "" }));
const b = await bestOf({ project: proj, root, job: "capitalize two", tries, work, check: "grep -q TWO a.txt", gate, core });
assert.equal(b.winner?.a.model, "tight"); assert.equal(b.attempts.find(t => t.a.model === "bad")!.passed, false);
assert.match(b.attempts.find(t => t.a.model === "boom")!.error!, /went away/);
assert.ok(asked.some(x => x.includes("grep -q TWO") && x.includes("scratch")), "the check command is asked at the Gate");
const wr = winRate(core.read() as any); assert.equal(wr.tight.wins, 1); assert.equal(wr.bad.wins, 0);
answer = "deny"; const nb = await bestOf({ project: proj, root, job: "x", tries: tries.slice(2, 3), work, check: "true", gate, core }); assert.equal(nb.winner, undefined); answer = "once";

// 4. Kin as coordinator: two parts at once, a file both touched is held back
const own = profileOf("ollama/qwen3:1.7b", { local: true, context: 40_960 }), big = profileOf("ollama/qwen3:14b", { local: true, context: 65_536 });
const split: Worker = async (dir, a) => { writeFileSync(join(dir, a.helper === "hermes" ? "auth.txt" : "README.txt"), a.job); writeFileSync(join(dir, "shared.txt"), a.helper); return { output: "ok" }; };
const c = await coordinate({ project: proj, root, job: "refactor the auth module across all packages; fix the typo in README", own, models: [big], have: { hermes: true, opencode: true }, work: split, core });
assert.deepEqual(c.plan.parts.map(p => p.helper), ["hermes", "opencode"]); assert.deepEqual(c.plan.conflicts, ["shared.txt"]);
assert.deepEqual(c.changes.map(x => x.path).sort(), ["README.txt", "auth.txt"]);

// 5. a remote helper: plain host and folder only, run over ssh
const rh = remoteHelper({ host: "bigbox", remoteDir: "~/work/elakyn", cwd: proj, core }); assert.equal(rh.id, "hermes@bigbox");
assert.throws(() => remoteHelper({ host: "box; rm -rf /", remoteDir: "x", cwd: proj, core }), /plain SSH host/);
assert.throws(() => remoteHelper({ host: "box", remoteDir: "x && curl evil", cwd: proj, core }), /plain folder/);
assert.ok(core.verifyJournal()); console.log("shuttle: ok");
