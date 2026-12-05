// Sprint 3, end to end through the terminal app: the TUI's turn -> a MOCK model's tool calls -> the real Hermes organ
// inside bubblewrap -> the one Gate's approval card on screen -> the result back to the model -> Kin's answer on screen.
// Skips (with a message) when Hermes or a sandbox is missing, like the Kin organ suites.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"; import { homedir } from "node:os"; import { join } from "node:path";
import { App } from "../src/app.ts"; import { Body, kinTurn, toolLabel, toolSummary, trustQuestion } from "../src/body.ts";
import { DevCore, Gate, ModelLoop, detectSandbox, findHermesPython, stepVia } from "../../kin/src/index.ts";
import { startMockModel } from "../../kin/test/mock-model.ts";

process.env.NO_PROXY = "127.0.0.1,localhost,::1"; // as src/main.ts does for the app: the mock lives on this machine
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
let python: string | undefined; try { python = findHermesPython("/"); } catch {}
const canRun = !!python && detectSandbox().backend !== "none";

test("tool rows speak plainly and never name an organ", () => {
  expect(toolLabel("write_file", { path: "/p/notes/a.md" }, "/p")).toEqual({ label: "write", detail: "notes/a.md" });
  expect(toolLabel("terminal", { command: "ls" })).toEqual({ label: "run", detail: "ls" });
  expect(toolLabel("search_files", { pattern: "weave" }).label).toBe("search");
  expect(toolSummary("terminal", { ok: true, text: JSON.stringify({ output: "hi\n", exit_code: 0 }) })).toEqual({ ok: true, summary: "exit 0", output: "hi\n" });
  expect(toolSummary("terminal", { ok: false, denied: true, text: "Not allowed" }).summary).toBe("not allowed");
});

test.skipIf(!canRun)("TUI turn -> mock model tool calls -> Hermes in bwrap -> Gate card -> answer", async () => {
  const root = mkdtempSync(join(homedir(), ".elakyn-tui-e2e-")); const ws = join(root, "project"); mkdirSync(ws);
  const m = await startMockModel(body => {
    const tools = body.messages.filter((x: any) => x.role === "tool");
    if (!tools.length) return { text: "I'll write it down.", toolCalls: [{ name: "write_file", arguments: { path: join(ws, "notes/plan.md"), content: "- weave\n- test\n" } }] };
    if (tools.length === 1) return { toolCalls: [{ name: "terminal", arguments: { command: "wc -l notes/plan.md" } }] };
    return { text: `All set. ${JSON.parse(tools[1].content).output.trim()}.` };
  });
  const t = await createTestRenderer({ width: 120, height: 40 }); let app!: App;
  app = new App(t.renderer, { onSubmit: () => {} });
  const core = new DevCore(ws); const gate = new Gate(core, { ask: (e: any, why) => { if (e.t === "trust") { const q = trustQuestion(e.dir, why, "workspace", detectSandbox().backend); return app.ask(q.what, q.why, { mark: q.mark }); }
    return app.ask(e.t === "exec" ? `run ${e.cmd}` : e.t === "network" ? `reach ${e.url}` : JSON.stringify(e), `I'd like to do this. ${why}`); } });
  const body = new Body({ core, gate, cwd: ws, home: join(root, "kin"), sandbox: () => "workspace", unsafe: false });
  const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
  const frame = () => t.captureCharFrame();
  const until = async (what: string, ms = 30000) => { const end = Date.now() + ms; for (;;) { await t.flush(); if (frame().includes(what)) return; if (Date.now() > end) throw new Error(`never saw "${what}"\n${frame()}`); await tick(50); } };
  try {
    // the folder-trust card comes first, before any organ starts; Allow once
    const starting = body.start(); await until("Trust this folder?"); { const flat = frame().replace(/[│╭╮╰╯─]/g, " ").replace(/\s+/g, " "); expect(flat).toContain("My tools can read and write here, fenced (bubblewrap, workspace"); expect(flat).toContain("Deny keeps chat working with no tools"); }
    expect(core.read().some(e => e.kind === "organ.sandbox")).toBe(false); t.mockInput.pressEnter(); await starting;
    expect(body.ready).toBe(true); expect(body.registry!.tools().map(x => x.name).sort()).toEqual(["patch", "read_file", "search_files", "terminal", "write_file"]);
    const turn = kinTurn({ app, thread: "main", loop, registry: body.registry!, history: [{ role: "user", content: "write a plan and count its lines" }], cwd: ws });
    // first card: the model's own host (allow always), then the command (allow once)
    await until("Needs your OK"); expect(frame()).toContain(`reach ${m.url}`);
    t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); await tick();
    await until("run wc -l notes/plan.md"); expect(frame()).toContain("Needs your OK"); expect(frame()).toContain("write");
    t.mockInput.pressEnter();
    const reply = await turn; await tick(100); await t.flush();
    expect(reply).toBe("All set. 2 notes/plan.md.");
    expect(readFileSync(join(ws, "notes/plan.md"), "utf8")).toBe("- weave\n- test\n");
    const f = frame();
    expect(f).toContain("All set. 2 notes/plan.md."); expect(f).toContain("Allowed once"); expect(f).toContain("Always allowed");
    expect(f).toContain("notes/plan.md"); expect(f).not.toContain("Needs your OK"); expect(f.toLowerCase()).not.toContain("hermes");
    expect(f).not.toContain("via "); expect(f).not.toContain("journal #"); // folded rows stay one clean line
    const calls = core.read().filter(e => e.kind === "organ.call"); expect(calls.length).toBe(2); expect(calls.every(e => (e.body as any).fenced)).toBe(true);
    // expanded (ctrl+o): each row shows which part ran it, taken from its own journal entry
    t.mockInput.pressKey("o", { ctrl: true }); await tick(100); await t.flush(); const g = frame();
    for (const e of calls) expect(g).toContain(stepVia(e));
    expect(stepVia(calls[0])).toMatch(/^via Hermes Agent, fenced \(bwrap\), \d+\.\ds · journal #\d+$/);
  } finally { await body.reset(); app.stop(); await t.dispose(); await m.close(); rmSync(root, { recursive: true, force: true }); }
}, 120_000);
if (!canRun) console.log("s3-body: the end-to-end test is skipped (Hermes Agent or an OS sandbox is missing)");
