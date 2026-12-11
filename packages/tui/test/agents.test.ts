// Agents at a glance: the sidebar lists the organs Kin drives with a live state, and a click, /agent or the picker opens
// a read-only view of one at work. Driven the way the app drives it: setAgents from the registry, agentStep per step.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
import { Body, kinTurn, stepThread, toolSummary } from "../src/body.ts";
import { OrganRegistry, DevCore, Gate, type Organ, type OrganTool, type OrganStep } from "../../kin/src/index.ts";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const rows = () => [
  { id: "hermes", name: "Hermes Agent", state: "up" as const, fence: "fenced (bwrap)" },
  { id: "opencode", name: "OpenCode", state: "down" as const, why: "it stopped answering" },
];

// the sidebar's column: everything left of its right border, one string per screen row
const side = (f: string) => f.split("\n").map(l => l.slice(0, Math.max(0, l.indexOf("│")))).filter(Boolean);

test("the sidebar lists each agent; a working one gets one short line on its task, idle adds nothing", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 });
  const app = new App(t.renderer, { onSubmit: () => {} });
  await t.flush(); expect(t.captureCharFrame()).toContain("AGENTS".toLowerCase());
  expect(t.captureCharFrame()).toContain("start on first use");
  app.setAgents([...rows(), { id: "helpers", name: "Hermes helpers", state: "missing", why: "not installed" }]); await t.flush();
  let f = t.captureCharFrame(), col = side(f);
  expect(f).toContain("Hermes Agent"); expect(f).toContain("OpenCode"); expect(f).toContain("down"); expect(f).toContain("not installed");
  expect(app.agentState("hermes")).toBe("idle"); expect(app.agentState("opencode")).toBe("down");
  const at = col.findIndex(l => l.includes("Hermes Agent")); expect(col[at + 1]).toContain("OpenCode"); // idle: nothing under it
  const s = app.agentStep("hermes", { label: "run", detail: "npm test", thread: "main" }); await t.flush();
  f = t.captureCharFrame(); col = side(f); expect(app.agentState("hermes")).toBe("working");
  let i = col.findIndex(l => l.includes("Hermes Agent"));
  expect(col[i + 1].trim()).toBe("run npm test"); expect(col[i + 2]).toContain("OpenCode"); // one line, and "· main" doesn't fit
  expect(f).not.toContain("in main"); // no separate thread line
  s.done(true, "exit 0", "");
  const short = app.agentStep("hermes", { label: "run", detail: "ls", thread: "main" }); await t.flush();
  col = side(t.captureCharFrame()); i = col.findIndex(l => l.includes("Hermes Agent"));
  expect(col[i + 1].trim()).toBe("run ls · main"); // the thread fits, so it joins the same line
  short.done(true, "exit 0", "");
  const again = app.agentStep("hermes", { label: "run", detail: "npm test", thread: "main" }); await t.flush();
  // a long task is cut to the sidebar's width with an ellipsis, and the thread is left off rather than wrapped
  const long = app.agentStep("hermes", { label: "edit", detail: "packages/tui/src/some/really/long/path/AGENTS.md", thread: "docs" }); await t.flush();
  col = side(t.captureCharFrame()); const j = col.findIndex(l => l.includes("Hermes Agent"));
  expect(col[j + 1]).toContain("edit packages/"); expect(col[j + 1]).toContain("…"); expect(col[j + 1]).not.toContain("docs");
  expect(col[j + 2]).not.toContain("tui/src"); // still one line
  long.done(true, "edited", "");
  again.output("\x1b[31mok 12 tests\x1b[0m\n"); again.done(true, "exit 0", "via Hermes Agent, fenced (bwrap), 1.2s · journal #42"); await t.flush();
  f = t.captureCharFrame(); expect(app.agentState("hermes")).toBe("idle"); expect(f).not.toContain("run npm test");
  app.stop(); await t.dispose();
});

test("an MCP server's step never shows in the agents sidebar", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setAgents(rows()); await t.flush();
  const s = app.agentStep("mcp:github", { label: "github list issues", tool: "github_list_issues", thread: "main" }); await t.flush();
  const col = side(t.captureCharFrame()).join("\n");
  expect(col).not.toContain("github"); expect(app.agentRows.map(a => a.id)).toEqual(["hermes", "opencode"]);
  expect(app.openAgent("github")).toBe(false); // /agent is for agents only
  s.done(true, "", ""); app.stop(); await t.dispose();
});

test("a double-click opens the read-only view, it follows the step live, and esc closes it", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setAgents(rows()); await t.flush();
  const s = app.agentStep("hermes", { label: "edit", detail: "AGENTS.md", thread: "docs" }); await t.flush();
  // find Hermes Agent's row on screen and double-click it
  const lines = t.captureCharFrame().split("\n"), y = lines.findIndex(l => l.includes("Hermes Agent")), x = lines[y].indexOf("Hermes Agent");
  expect(y).toBeGreaterThan(0);
  await t.mockMouse.doubleClick(x + 2, y); await t.flush();
  expect(app.agentOpen).toBe("hermes");
  let f = t.captureCharFrame();
  expect(f).toContain("watching Hermes Agent"); expect(f).toContain("read-only"); expect(f).toContain("Kin holds the keys");
  expect(f).toContain("edit AGENTS.md"); expect(f).toContain("in docs"); expect(f).toContain("fenced (bwrap)");
  // typing goes nowhere: the view is read-only and the composer stays empty
  await t.mockInput.typeText("rm -rf"); await t.flush(); expect(app.agentOpen).toBe("hermes");
  s.output("--- a/AGENTS.md\n+++ b/AGENTS.md\n+one line\n"); s.done(true, "edited", "via Hermes Agent, fenced (bwrap), 0.3s · journal #7"); await t.flush();
  f = t.captureCharFrame(); expect(f).toContain("journal #7"); expect(f).toContain("+one line"); expect(f).toContain("edited");
  t.mockInput.pressEscape(); await wait(80); await t.flush();
  expect(app.agentOpen).toBeUndefined(); f = t.captureCharFrame(); expect(f).not.toContain("watching Hermes Agent"); expect(f).not.toContain("rm -rf");
  app.stop(); await t.dispose();
});

test("one click only selects; /agent by name opens it; a Gate question closes the view first", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setAgents(rows()); await t.flush();
  const lines = t.captureCharFrame().split("\n"), y = lines.findIndex(l => l.includes("OpenCode"));
  await t.mockMouse.click(lines[y].indexOf("OpenCode"), y); await t.flush(); expect(app.agentOpen).toBeUndefined();
  expect(app.openAgent("nobody")).toBe(false);
  expect(app.openAgent("hermes")).toBe(true); await t.flush(); expect(t.captureCharFrame()).toContain("Nothing yet this launch");
  expect(app.openAgent("opencode")).toBe(true); await t.flush(); expect(app.agentOpen).toBe("opencode"); expect(t.captureCharFrame()).toContain("it stopped answering");
  const p = app.ask("run npm publish", "I'd like to run a command."); await t.flush();
  expect(app.agentOpen).toBeUndefined(); expect(t.captureCharFrame()).toContain("Needs your OK");
  t.mockInput.pressKey("d"); expect(await p).toBe("deny");
  app.stop(); await t.dispose();
});

test("the dashboard tags a working thread with the agent running its step", async () => {
  const t = await createTestRenderer({ width: 120, height: 30 }); const gates: (() => void)[] = [];
  const app: App = new App(t.renderer, { onSubmit: (_s, th) => new Promise<void>(res => gates.push(res)) });
  app.setAgents(rows()); app.send("run the tests", "tests"); await wait(10); app.busy("run npm test", "tests");
  const s = app.agentStep("hermes", { label: "run", detail: "npm test", thread: "tests" });
  app.openDash(); await wait(20); await t.flush();
  expect(t.captureCharFrame()).toMatch(/run npm test · Hermes Agent/);
  s.done(true, "exit 0", ""); app.closeDash(); for (const g of gates) g(); await wait(10); app.stop(); await t.dispose();
});

// ---- end to end: a real registry's watch events, through kinTurn's thread tagging, drive the row
class Slow implements Organ {
  readonly id = "hermes"; fence = { backend: "bwrap", mode: "workspace" }; release?: () => void;
  async start() {} async stop() {}
  async health() { return { ok: true, fenced: true, why: "ok", tools: ["terminal"] }; }
  async list_tools(): Promise<OrganTool[]> { return [{ name: "terminal", description: "run", parameters: { type: "object" }, capability: "shell",
    plan: (a: Record<string, unknown>) => ({ args: a, effects: [{ t: "read", path: "/ws" }] }) }]; }
  async call_tool() { await new Promise<void>(r => { this.release = r; }); return { ok: true, text: JSON.stringify({ exit_code: 0, output: "12 pass \x1b]52;c;aGk=\x07" }) }; }
}
test("a real step: registry watch → thread → sidebar row, then the view shows its journal entry", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 });
  const app = new App(t.renderer, { onSubmit: () => {} });
  const core = new DevCore("/ws"), gate = new Gate(core, { async ask() { return "once"; } }), organ = new Slow();
  const reg = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); reg.add(organ, { shell: 10 }); await reg.start();
  app.setAgents([{ id: "hermes", name: "Hermes Agent", state: "up", fence: "fenced (bwrap)" }]);
  const handles = new Map<number, ReturnType<App["agentStep"]>>();
  reg.watch((e: OrganStep) => { if (e.kind === "start") handles.set(e.id, app.agentStep(e.organ, { label: "run", detail: String(e.args.command), thread: stepThread.get(e.tag as object) }));
    else { const h = handles.get(e.id)!, v = toolSummary(e.tool, { ok: e.ok, text: e.text }); h.output(v.output); h.done(v.ok, v.summary, `journal #${e.entry?.seq}`); } });
  let turn = 0; const brain = { source: "test", async chat() { turn++; return turn === 1
    ? { content: "", toolCalls: [{ id: "c1", name: "terminal", arguments: JSON.stringify({ command: "npm test" }) }], finish: "tool_calls" }
    : { content: "All green.", toolCalls: [], finish: "stop" }; } };
  const loop = { act: async (h: any, r: any, ev: any, signal: any) => (await import("../../kin/src/act.ts")).act({ brain: brain as any, messages: h, registry: r, core, events: ev, signal }) } as any;
  const done = kinTurn({ app, thread: "build", loop, registry: reg, history: [{ role: "user", content: "test it" }] });
  for (let i = 0; i < 50 && !organ.release; i++) await wait(5);
  await t.flush(); expect(app.agentState("hermes")).toBe("working"); let f = t.captureCharFrame(); expect(side(f).find(l => l.includes("run npm test"))?.trim()).toBe("run npm test");
  app.openAgent("Hermes Agent"); organ.release!(); await done; await wait(30); await t.flush();
  f = t.captureCharFrame(); expect(app.agentState("hermes")).toBe("idle"); expect(f).toMatch(/journal #\d+/); expect(f).toContain("12 pass"); expect(f).not.toContain("\x1b"); expect(f).not.toContain("52;c");
  app.closeAgent(); await reg.stop(); app.stop(); await t.dispose();
});

test("Body lists the agents it looked for: a missing Hermes and OpenCode say not installed", async () => {
  const core = new DevCore("/tmp"), gate = new Gate(core, { async ask() { return "once"; } });
  const b = new Body({ core: core as any, gate, cwd: "/tmp", home: "/tmp/kin-agents-home-none", sandbox: () => "workspace", unsafe: false,
    env: { PATH: "/nonexistent", ELAKYN_LSP: "off", ELAKYN_HELPERS: "off" } });
  expect(b.agents()).toEqual([]); // nothing until her tools start
  await b.start();
  const a = b.agents(); expect(a.map(x => x.id)).toEqual(["hermes", "opencode"]); expect(a.every(x => x.state === "missing")).toBe(true);
  expect(a[0].name).toBe("Hermes Agent"); expect(a[1].name).toBe("OpenCode");
});
