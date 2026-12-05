// Sprint 3: Kin's tool loop (act.ts) with stand-in organs and a MOCK model server: routing by capability, one Gate,
// results fed back to the model, bad arguments, unknown tools, a denied call, the step limit and esc.
import assert from "node:assert";
import { startMockModel } from "./mock-model.ts";
import { DevCore, type Effect } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts"; import { ModelLoop } from "../src/loop.ts";
import { OrganRegistry } from "../src/organs/registry.ts"; import type { Capability, Organ, OrganHealth, OrganTool, ToolOutput } from "../src/organs/organ.ts";
import { act, toolSpecs } from "../src/act.ts"; import { OpenAICompatBrain } from "../src/brain/openai.ts";

class Stand implements Organ {
  calls: string[] = []; readonly id: string; private t: { name: string; capability: Capability; effects: (a: any) => Effect[] }[];
  constructor(id: string, t: Stand["t"]) { this.id = id; this.t = t; }
  async start() {} async stop() {}
  async list_tools(): Promise<OrganTool[]> { return this.t.map(x => ({ name: x.name, description: `${x.name} (${this.id})`, parameters: { type: "object", properties: {} }, capability: x.capability, plan: (a: any) => ({ args: a, effects: x.effects(a) }) })); }
  async call_tool(name: string, args: any): Promise<ToolOutput> { this.calls.push(`${name}:${JSON.stringify(args)}`); return { ok: true, text: `${this.id} did ${name} ${args.path ?? args.command ?? ""}` }; }
  async health(): Promise<OrganHealth> { return { ok: true, fenced: true, why: "ok", tools: this.t.map(x => x.name) }; }
}
const core = new DevCore("/ws"); const answers: Answer[] = []; const asked: Effect[] = [];
const gate = new Gate(core, { async ask(e) { asked.push(e); return answers.shift() ?? "deny"; } });
const hermesLike = new Stand("organ-a", [{ name: "write_file", capability: "edit", effects: a => [{ t: "write", path: `/ws/${a.path}` }] }, { name: "search_files", capability: "search", effects: () => [{ t: "read", path: "/ws" }] },
  { name: "terminal", capability: "shell", effects: a => [{ t: "exec", cmd: a.command }] }]);
const other = new Stand("organ-b", [{ name: "write_file", capability: "edit", effects: a => [{ t: "write", path: `/ws/${a.path}` }] }]);
const reg = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); reg.add(other); reg.add(hermesLike, { edit: 10, search: 10, shell: 10 }); await reg.start();

// the model sees tools by name, never which organ offers them; one write_file even though two organs have it
assert.deepEqual(toolSpecs(reg).map(t => t.name).sort(), ["search_files", "terminal", "write_file"]);
assert.ok(toolSpecs(reg).every(t => !JSON.stringify(t).includes("organ-b")), "the better-ranked organ's tool is the one offered");

const m = await startMockModel(body => {
  const msgs = body.messages; const last = msgs.at(-1); const user = msgs.filter((x: any) => x.role === "user").at(-1).content;
  if (/limit/.test(user)) return { toolCalls: [{ name: "search_files", arguments: { pattern: "x" } }] };
  if (last.role === "tool") {
    const results = msgs.filter((x: any) => x.role === "tool").map((x: any) => x.content);
    if (/bad args/.test(user) && results.length === 1) return { toolCalls: [{ name: "nope", arguments: {} }] };
    if (/plan/.test(user) && results.length === 1) return { text: "Now running it.", toolCalls: [{ name: "terminal", arguments: { command: "cat plan.md" } }] };
    return { text: `Finished. Results: ${results.join(" | ")}` };
  }
  if (/bad args/.test(user)) return { toolCalls: [{ name: "write_file", arguments: "{not json" }] };
  return { text: "Writing the plan.", toolCalls: [{ name: "write_file", arguments: { path: "plan.md", content: "1. weave" } }] };
});
const brain = new OpenAICompatBrain({ provider: "mock", model: "mock", base: m.url, source: "free" });

// a full turn: edit (no question, inside the project) -> shell (asked, allowed once) -> final answer
answers.push("once"); const tokens: string[] = []; const tools: string[] = []; const ends: boolean[] = [];
{ const r = await act({ brain, core, registry: reg, messages: [{ role: "user", content: "write the plan, then show it" }],
    events: { onToken: (t, s) => tokens.push(`${s}:${t}`), onTool: s => { tools.push(`${s.capability}:${s.name}`); return res => ends.push(res.ok); } } });
  assert.equal(r.stopped, "done"); assert.equal(r.steps, 3); assert.equal(r.calls, 2);
  assert.deepEqual(tools, ["edit:write_file", "shell:terminal"]); assert.deepEqual(ends, [true, true]);
  assert.deepEqual(hermesLike.calls, ['write_file:{"path":"plan.md","content":"1. weave"}', 'terminal:{"command":"cat plan.md"}'], "routed to the better organ by capability"); assert.deepEqual(other.calls, []);
  assert.deepEqual(asked, [{ t: "exec", cmd: "cat plan.md" }], "one Gate: the edit inside the project passed, the command asked");
  assert.match(r.content, /Finished\. Results: organ-a did write_file plan\.md \| organ-a did terminal cat plan\.md/);
  assert.ok(tokens.some(t => t.startsWith("0:")) && tokens.some(t => t.startsWith("2:")), "tokens are tagged by step");
  const sent = m.seen.at(-1)!.body.messages; assert.equal(sent.filter((x: any) => x.role === "tool").length, 2, "both results went back to the model"); assert.match(sent[0].content ?? "", /./); }

// denied: the organ never runs and the model is told plainly
{ hermesLike.calls = []; answers.push("deny");
  const r = await act({ brain, core, registry: reg, messages: [{ role: "user", content: "write the plan, then show it" }] });
  assert.deepEqual(hermesLike.calls, ['write_file:{"path":"plan.md","content":"1. weave"}']); assert.match(r.content, /Gate didn't allow this/); }
// bad JSON and an unknown tool: nothing runs, the model is told, the turn carries on
{ hermesLike.calls = []; const r = await act({ brain, core, registry: reg, messages: [{ role: "user", content: "bad args please" }] });
  assert.deepEqual(hermesLike.calls, []); assert.match(r.content, /weren't a JSON object/); assert.match(r.content, /no tool called nope/); }
// a model that never stops asking: the step limit ends it
{ const r = await act({ brain, core, registry: reg, messages: [{ role: "user", content: "limit test" }], maxSteps: 3 }); assert.equal(r.stopped, "limit"); assert.equal(r.calls, 3); }
// capabilities can be narrowed: a shell tool isn't offered, and a call to it is refused without running
{ hermesLike.calls = []; answers.push("once");
  const r = await act({ brain, core, registry: reg, capabilities: ["edit", "search"], messages: [{ role: "user", content: "write the plan, then show it" }] });
  assert.ok(!m.seen.at(-1)!.body.tools.some((t: any) => t.function.name === "terminal")); assert.match(r.content, /no tool called terminal/); assert.equal(hermesLike.calls.length, 1); answers.length = 0; }
// esc before the model answers
{ const stop = new AbortController(); stop.abort(); const r = await act({ brain, core, registry: reg, messages: [{ role: "user", content: "x" }], signal: stop.signal }); assert.equal(r.stopped, "aborted"); }

// through ModelLoop: the model's host is checked once per turn, the system prompt carries the tool guide
{ const loop = new ModelLoop(core, gate, () => [], m.url, "mock"); const before = asked.length; answers.push("always", "once");
  const r = await loop.act([{ role: "user", content: "write the plan, then show it" }], reg); assert.equal(r.stopped, "done");
  assert.deepEqual(asked.slice(before), [{ t: "network", url: m.url }, { t: "exec", cmd: "cat plan.md" }]);
  assert.match(m.seen.at(-1)!.body.messages[0].content, /every action goes through the user's Gate/i); }
assert.ok(core.verifyJournal()); assert.ok(core.read().some(e => e.kind === "act.tool") && core.read().some(e => e.kind === "act.limit"));
await m.close(); console.log("act: all passed");
