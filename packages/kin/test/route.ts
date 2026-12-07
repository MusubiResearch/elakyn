// Kin's model profiles, routing and coaching, without a network.
import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { coaching, fits, helperBrief, loadProfiles, looksPlaceholder, profileOf, route, saveProfile, sizeJob, suspectFiles, tierOf } from "../src/route.ts";
import { withCoaching } from "../src/act.ts";

assert.equal(tierOf("ollama/qwen3:1.7b"), "small"); assert.equal(tierOf("ollama/qwen3:14b"), "medium"); assert.equal(tierOf("groq/llama-3.3-70b-versatile"), "large");
assert.equal(tierOf("mistral/mixtral-8x7b"), "large"); assert.equal(tierOf("openai/gpt-4o-mini"), "medium"); assert.equal(tierOf("anthropic/claude-sonnet-4"), "large");
const small = profileOf("ollama/qwen3:1.7b", { local: true, context: 40_960, check: { ok: true, ms: 7000 } });
const mid = profileOf("ollama/qwen3:14b", { local: true, context: 65_536, check: { ok: true, ms: 9000 } });
const faker = profileOf("ollama/tinyllama:1.1b", { local: true, check: { ok: false, why: "faked", detail: "", ms: 1 } });
const cloud = profileOf("openrouter/qwen/qwen3-coder:free", { info: { id: "x", name: "x", context: 262_144, tools: true } });
assert.ok(small.free && small.local && cloud.free && !cloud.local); assert.equal(faker.tools, "faked");
assert.equal(fits(small, "hermes").ok, false); assert.match(fits(small, "hermes").why!, /too small/);
assert.equal(fits(profileOf("x/big-70b", { context: 32_000 }), "hermes").ok, false); assert.equal(fits(mid, "hermes").ok, true);

assert.equal(sizeJob("fix the typo in README").long, false); assert.equal(sizeJob("refactor the auth module across all packages").long, true);
assert.equal(sizeJob("fix the typo in README and also write a changelog entry").parts.length, 2);
// a quick job goes to OpenCode, a long one to Hermes, on the best model that fits
const have = { hermes: true, opencode: true };
assert.deepEqual(route("fix the typo in README", small, [mid], have).map(a => [a.helper, a.model]), [["opencode", "ollama/qwen3:14b"]]);
assert.deepEqual(route("refactor the auth module across all packages", small, [mid, cloud], have).map(a => [a.helper, a.model]), [["hermes", "openrouter/qwen/qwen3-coder:free"]]);
// both at once, with different jobs
const both = route("refactor the auth module across all packages; fix the typo in README", small, [mid, cloud], have);
assert.deepEqual(both.map(a => a.helper), ["hermes", "opencode"]);
// only a small model: Kin keeps the job and coaches it herself
const solo = route("refactor the auth module across all packages", small, [faker], have);
assert.equal(solo[0].helper, "kin"); assert.equal(solo[0].coach, "small"); assert.match(solo[0].why, /too small/);
assert.equal(route("fix it", mid, [], {})[0].helper, "kin"); // no helpers installed
// probation: with a check to prove the work, a small model with real tool calls may carry a helper, coached
assert.equal(fits(small, "hermes", { checked: true }).probation, true);
assert.equal(fits(faker, "hermes", { checked: true }).ok, false, "never a model that fakes tool calls");
assert.equal(fits(profileOf("ollama/qwen3:0.6b", { local: true }), "hermes", { checked: true }).ok, false, "tool calls must be proven, not unknown");
assert.equal(fits(profileOf("ollama/qwen3:1.7b", { local: true, context: 8192, check: { ok: true, ms: 1 } }), "hermes", { checked: true }).ok, false, "still needs 32K");
const pr = route("refactor the auth module across all packages", small, [faker], have, { checked: true });
assert.equal(pr[0].helper, "hermes"); assert.equal(pr[0].coach, "small"); assert.match(pr[0].why, /probation/);
assert.equal(route("refactor the auth module across all packages", small, [mid], have, { checked: true })[0].model, "ollama/qwen3:14b", "a model that fits outright still wins");

assert.match(coaching("small"), /one tool/); assert.match(coaching("small"), /placeholders/); assert.match(coaching("large"), /whole job/);
const m = withCoaching([{ role: "system", content: "You are Kin." }, { role: "user", content: "hi" }], "small");
assert.ok(m[0].content.startsWith("You are Kin.") && m[0].content.includes("tiny steps") && m.length === 2);
assert.equal(withCoaching([{ role: "user", content: "hi" }], "large")[0].role, "system");
assert.ok(looksPlaceholder("## YOUR CONTENT HERE") && looksPlaceholder("exact text from notes.txt") && !looksPlaceholder("the thread is red"));
assert.deepEqual(suspectFiles(["a", "b"], p => p === "a" ? "## YOUR CONTENT HERE" : "real"), ["a"]);
assert.match(helperBrief("small", { "notes.txt": "the thread is red" }), /the thread is red/);
assert.ok(!helperBrief("large", { "notes.txt": "the thread is red" }).includes("the thread is red"));
const path = join(mkdtempSync(join(tmpdir(), "prof-")), "models.json"); saveProfile(path, small); assert.equal(loadProfiles(path)["ollama/qwen3:1.7b"].tier, "small");
console.log("route: ok");
