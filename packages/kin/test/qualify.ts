// Setup's tool check is kept where hand_off reads it, stamped with its address; a new address doesn't inherit it. And
// Ollama's real context: read from Ollama's own API (a stub here, never a real model), told to Hermes as it is, and a
// window under Hermes's floor keeps Hermes off that model and shows up in /status.
import assert from "node:assert";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { HelpersOrgan } from "../src/organs/helpers.ts";
import { currentProfile, ownProfile, route } from "../src/route.ts";
import { keepToolCheck } from "../src/toolcheck.ts";
import { ollamaContext, ollamaContextFix } from "../src/ollama.ts";
import { hermesHelper, hermesHelperConfig } from "../src/spools/hermes.ts";
import { abilities } from "../src/status.ts";
import { OpenAICompatBrain } from "../src/brain/openai.ts";

process.env.NO_PROXY = "127.0.0.1,localhost";

// ---- a stand-in Ollama: what's loaded (/api/ps), the Modelfile (/api/show), a load (/api/generate), and /v1/models ----
const st = { loaded: {} as Record<string, number>, params: {} as Record<string, string>, onLoad: {} as Record<string, number>, hits: [] as string[] };
const srv = createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => { st.hits.push(`${q.method} ${q.url}`);
  const body = b ? JSON.parse(b) : {}, json = (x: unknown) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(x)); };
  if (q.url === "/api/ps") return json({ models: Object.entries(st.loaded).map(([name, context_length]) => ({ name, model: name, context_length })) });
  if (q.url === "/api/show") return json({ parameters: st.params[body.model] ?? "" });
  if (q.url === "/api/generate") { if (st.onLoad[body.model]) st.loaded[body.model] = st.onLoad[body.model]; return json({ done: true }); }
  if (q.url === "/v1/models") return json({ data: [{ id: "qwen3:1.7b" }, { id: "qwen3:8b" }] });
  r.statusCode = 404; r.end(); }); });
await new Promise<void>(r => srv.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.address() as any).port}/v1`;
const ollama = (model: string) => ({ provider: "ollama", model, base });

// ---- Bug 2: the real context ----
st.loaded["qwen3:1.7b"] = 16_384; st.params["qwen3:1.7b"] = "num_ctx 65536\ntemperature 0.6"; // what's loaded beats what's asked
assert.deepEqual(await ollamaContext(base, "qwen3:1.7b"), { n: 16_384, source: "loaded" });
assert.deepEqual(await ollamaContext(base, "ollama/qwen3:1.7b:latest".replace(":latest", "")), { n: 16_384, source: "loaded" });
st.params["qwen3-64k"] = "stop \"<|im_end|>\"\nnum_ctx                        65536";
assert.deepEqual(await ollamaContext(base, "qwen3-64k"), { n: 65_536, source: "modelfile" }, "a Modelfile alias is read before it's loaded");
st.onLoad["qwen3:8b"] = 8_192; st.hits.length = 0;
assert.deepEqual(await ollamaContext(base, "qwen3:8b"), { source: "unknown" }, "not loaded and no num_ctx: unknown, never a guess");
assert.ok(!st.hits.some(h => h.includes("generate")), "nothing is loaded without warm");
assert.deepEqual(await ollamaContext(base, "qwen3:8b", { warm: true }), { n: 8_192, source: "loaded" }, "warm loads it and reads what Ollama chose");
assert.deepEqual(await ollamaContext("http://127.0.0.1:1/v1", "x", { warm: true }), { source: "unknown" }, "a server that isn't there is unknown, not an error");
assert.match(ollamaContextFix("qwen3:8b", 65_536), /FROM qwen3:8b.*PARAMETER num_ctx 65536.*ollama create qwen3-64k -f Modelfile.*OLLAMA_CONTEXT_LENGTH=65536/);

// Hermes is told the real number, never one Kin only asked for; under its floor the helper won't start
{ const real = hermesHelperConfig(ollama("qwen3-64k"), "guarded", true, 65_536);
  assert.match(real, /context_length: 65536/); assert.match(real, /ollama_num_ctx: 65536/);
  const unknown = hermesHelperConfig(ollama("qwen3:8b"), "guarded", true);
  assert.ok(!/context_length|ollama_num_ctx/.test(unknown), "no number is claimed when Kin doesn't know it");
  const home = mkdtempSync(join(tmpdir(), "q-"));
  assert.throws(() => hermesHelper({ route: ollama("qwen3:1.7b"), context: 16_384, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath }),
    /Ollama runs qwen3:1\.7b with 16,384 tokens of context, and Hermes needs 64,000\. Make a 64K alias/);
  hermesHelper({ route: ollama("qwen3-64k"), context: 131_072, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath });
  assert.match(readFileSync(join(home, "config.yaml"), "utf8"), /context_length: 131072/); }

// ---- Bug 1: setup's check is kept, and only for this model at this address ----
const home = mkdtempSync(join(tmpdir(), "qh-")), path = join(home, "models.json"), ref = "ollama/qwen3:1.7b";
const kept = await keepToolCheck(home, ref, ollama("qwen3:1.7b"), { ok: true, ms: 42 }, { local: true });
assert.equal(statSync(path).mode & 0o777, 0o600);
const saved = JSON.parse(readFileSync(path, "utf8"))[ref];
assert.equal(saved.tools, "real"); assert.equal(saved.base, base); assert.equal(saved.context, 16_384, "the window Ollama really loaded, not 64K"); assert.equal(kept.toolMs, 42);
// hand_off's choice reads it: a small model with real tool calls may help on probation, if its window holds 32K
const proj = mkdtempSync(join(tmpdir(), "qp-")), core = new DevCore(proj), gate = new Gate(core, { async ask() { return "deny"; } });
const organ = (baseOf: (r: string) => string) => new HelpersOrgan({ cwd: proj, home, core, gate, own: () => ownProfile(path, ref, baseOf), have: () => ({ hermes: true }),
  run: async () => ({ output: "" }), baseOf });
const job = "refactor the parser across all packages, then update the tests, then fix the docs";
assert.equal(ownProfile(path, ref, () => base).tools, "real", "Kin's own model reads setup's verdict");
assert.equal(route(job, ownProfile(path, ref, () => base), [], { hermes: true }, { checked: true })[0].helper, "kin", "16K: too small a window even on probation");
st.loaded["qwen3:1.7b"] = 40_960; await keepToolCheck(home, ref, ollama("qwen3:1.7b"), { ok: true, ms: 40 }, { local: true });
const plan = route(job, ownProfile(path, ref, () => base), [], { hermes: true }, { checked: true })[0];
assert.equal(plan.helper, "hermes", `a checked small model now qualifies: ${plan.why}`); assert.match(plan.why, /probation/);
// hand_off's own reading of models.json: a medium model setup checked, at a real 64K, takes the job
st.loaded["qwen3:14b"] = 65_536; await keepToolCheck(home, "ollama/qwen3:14b", ollama("qwen3:14b"), { ok: true, ms: 80 }, { local: true });
{ const p = organ(() => base).preview(job); assert.ok(p.go); assert.deepEqual([p.plan[0].helper, p.plan[0].model], ["hermes", "ollama/qwen3:14b"]); }
// …and the same model loaded at 16K doesn't: its measured window keeps Hermes off it
st.loaded["qwen3:14b"] = 16_384; await keepToolCheck(home, "ollama/qwen3:14b", ollama("qwen3:14b"), { ok: true, ms: 80 }, { local: true });
assert.ok(!organ(() => base).preview(job).go, "no helper fits a 16K window");
// a failed check is kept too, and it keeps the model off
await keepToolCheck(home, "ollama/qwen3:0.6b", ollama("qwen3:0.6b"), { ok: false, why: "faked", detail: "<tool_call>", ms: 9 }, { local: true });
assert.equal(ownProfile(path, "ollama/qwen3:0.6b", () => base).tools, "faked");
// a new address (another server, or ELAKYN_BASE_URL changed): the old pass doesn't count, and its context is dropped
const moved = ownProfile(path, ref, () => "http://10.0.0.9:11434/v1");
assert.equal(moved.tools, "unknown"); assert.equal(moved.context, undefined); assert.equal(moved.checked, undefined);
assert.equal(route(job, moved, [], { hermes: true }, { checked: true })[0].helper, "kin", "a stale pass can't qualify a model");
assert.equal(currentProfile(saved, base + "/").tools, "real", "a trailing slash is the same address");
assert.equal(currentProfile({ ...saved, base: undefined }, base).tools, "unknown", "a pass with no address on it doesn't count");
assert.equal(currentProfile({ ...saved, base: undefined, tools: "faked" }, base).tools, "faked", "a fail with no address still holds");
// a different model is its own entry: picking it doesn't inherit anything
assert.equal(ownProfile(path, "ollama/qwen3:8b", () => base).tools, "unknown");

// ---- /status warns when Ollama's real window is under Hermes's floor (only when a Hermes helper may use it) ----
{ st.loaded["qwen3:1.7b"] = 16_384;
  const input = (hermes: boolean) => ({ brain: () => new OpenAICompatBrain({ provider: "ollama", base, model: "qwen3:1.7b", source: "free" } as any), registry: undefined, why: "off",
    sandbox: { mode: "workspace" as const }, web: { keySaved: false }, memory: { count: () => 0, verifyJournal: () => true }, hermes });
  const brain = (await abilities(input(true))).find(r => r.id === "brain")!;
  assert.equal(brain.status, "warn"); assert.match(brain.line, /Ollama runs it with 16,384 tokens of context, and my Hermes helpers need 64,000/);
  assert.match(brain.fix ?? "", /PARAMETER num_ctx 65536/);
  assert.equal((await abilities(input(false))).find(r => r.id === "brain")!.status, "ok", "no Hermes helper: nothing to warn about");
  st.loaded["qwen3:1.7b"] = 65_536; assert.equal((await abilities(input(true))).find(r => r.id === "brain")!.status, "ok"); }

srv.close();
console.log("qualify: ok");
