// End to end, Kin-loop side: Kin's ModelLoop -> MOCK model asks for tools -> the registry routes by capability to the
// real Hermes organ in bubblewrap -> the one Gate prompts -> results go back to the model -> Kin's final answer.
// Skips like organ-hermes when Hermes or a sandbox is missing.
import assert from "node:assert"; import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"; import { homedir } from "node:os"; import { join } from "node:path";
import { startMockModel } from "./mock-model.ts";
import { DevCore, type Effect } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts"; import { ModelLoop } from "../src/loop.ts"; import { detect } from "../src/sandbox.ts";
import { OrganRegistry } from "../src/organs/registry.ts"; import { HermesOrgan, findHermesPython } from "../src/organs/hermes.ts";

let python: string | undefined; try { python = findHermesPython("/"); } catch {}
if (!python) { console.log("e2e-act: skipped (Hermes Agent isn't installed; set ELAKYN_HERMES_PYTHON)"); process.exit(0); }
if (detect().backend === "none") { console.log(`e2e-act: skipped (no OS sandbox: ${detect().detail})`); process.exit(0); }

const root = mkdtempSync(join(homedir(), ".elakyn-e2e-")); const ws = join(root, "project"); mkdirSync(ws); mkdirSync(join(root, "s"));
const m = await startMockModel(body => {
  const tools = body.messages.filter((x: any) => x.role === "tool");
  if (tools.length === 0) return { text: "I'll write the note first.", toolCalls: [{ name: "write_file", arguments: { path: "notes/plan.md", content: "# Plan\n- weave the threads\n" } }] };
  if (tools.length === 1) return { text: "Now I'll check it.", toolCalls: [{ name: "search_files", arguments: { pattern: "weave" } }, { name: "terminal", arguments: { command: "wc -l notes/plan.md" } }] };
  return { text: `Done. Search said: ${tools[1].content.includes("plan.md") ? "found plan.md" : "nothing"}. The command said: ${JSON.parse(tools[2].content).output.trim()}` };
});
const core = new DevCore(ws); const asked: { e: Effect; why: string }[] = []; const answers: Answer[] = ["always", "once"];
const gate = new Gate(core, { async ask(e, why) { asked.push({ e, why }); return answers.shift() ?? "deny"; } });
const organ = new HermesOrgan({ cwd: ws, core, python, state: join(root, "s"), sandbox: { mode: "workspace" }, hermesSrc: process.env.ELAKYN_HERMES_SRC });
const reg = new OrganRegistry({ core, gate, cwd: ws }); reg.add(organ, { edit: 10, search: 10, shell: 10 });
try {
  await reg.start(); assert.ok((await reg.health()).hermes.ok);
  const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model"); const seen: string[] = []; let text = "";
  const r = await loop.act([{ role: "user", content: "Write a short plan in notes/plan.md and check it." }], reg,
    { onToken: t => { text += t; }, onTool: s => { seen.push(`${s.capability}:${s.name}`); } });
  assert.equal(r.stopped, "done", JSON.stringify(r)); assert.equal(r.calls, 3);
  assert.deepEqual(seen, ["edit:write_file", "search:search_files", "shell:terminal"], "each call routed by capability");
  assert.equal(readFileSync(join(ws, "notes/plan.md"), "utf8"), "# Plan\n- weave the threads\n", "Hermes really wrote it, in the project");
  assert.deepEqual(asked.map(a => a.e), [{ t: "network", url: m.url }, { t: "exec", cmd: "wc -l notes/plan.md" }], "one Gate: the model host, then the command; the edit and search inside the project passed");
  assert.equal(r.content, "Done. Search said: found plan.md. The command said: 2 notes/plan.md");
  assert.match(text, /I'll write the note first\.Now I'll check it\.Done\./, "streamed across all three steps");
  // the model was never told which organ answered
  const specs = JSON.stringify(m.seen.map(s => s.body.tools)); assert.ok(!/hermes/i.test(specs.replace(/HERMES_HOME/g, "")), "no organ brand in the tools the model saw");
  const calls = core.read().filter(e => e.kind === "organ.call"); assert.equal(calls.length, 3); assert.ok(calls.every(e => (e.body as any).fenced === true && (e.body as any).organ === "hermes"));
  assert.ok(core.verifyJournal());
  console.log(`e2e-act: all passed (model mock -> ${r.calls} tool calls -> Hermes in ${organ.fence?.backend} -> Gate -> answer)`);
} finally { await reg.stop(); await m.close(); rmSync(root, { recursive: true, force: true }); }
