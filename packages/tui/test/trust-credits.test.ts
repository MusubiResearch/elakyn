// Folder trust and open credit in the terminal app. The trust question is the Gate's own card; Deny keeps chat working
// with no tools and starts no organ process; "always" lives in Kin's trusted.json and `elakyn trust --revoke` forgets
// it. A tool row shows which part ran it only when expanded, and that line is read from the call's journal entry.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs"; import { homedir, tmpdir } from "node:os"; import { join } from "node:path";
import { App } from "../src/app.ts"; import { Body, kinTurn, showStatus, trustQuestion } from "../src/body.ts";
import { DevCore, Gate, ModelLoop, OrganRegistry, TrustStore, HERMES_TOOLS, detectSandbox, findHermesPython, stepVia, type Organ, type OrganHealth, type OrganTool } from "../../kin/src/index.ts";
import { startMockModel } from "../../kin/test/mock-model.ts";

process.env.NO_PROXY = "127.0.0.1,localhost,::1";
const ORGANS = /hermes|opencode|openclaw|spools?\b/i;
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
let python: string | undefined; try { python = findHermesPython("/"); } catch {}
const canRun = !!python && detectSandbox().backend !== "none";
const procsWith = (needle: string) => readdirSync("/proc").filter(p => /^\d+$/.test(p)).filter(p => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(needle); } catch { return false; } });

async function rig(o: { trust?: boolean } = {}) {
  const root = realpathSync(mkdtempSync(join(homedir(), ".elakyn-trustui-"))); const ws = join(root, "project"); mkdirSync(ws); const kin = join(root, "kin");
  const t = await createTestRenderer({ width: 120, height: 44 }); const app = new App(t.renderer, { onSubmit: () => {} });
  const core = new DevCore(ws); const store = new TrustStore(kin);
  const gate = new Gate(core, { ask: (e: any, why) => { if (e.t === "trust") { const q = trustQuestion(e.dir, why, "workspace", detectSandbox().backend); return app.ask(q.what, q.why, { mark: q.mark }); }
    return app.ask(e.t === "exec" ? `run ${e.cmd}` : JSON.stringify(e), `I'd like to do this. ${why}`); } }, undefined, o.trust === false ? {} : { trust: store });
  const body = new Body({ core, gate, cwd: ws, home: kin, sandbox: () => "workspace", unsafe: false });
  const frame = () => t.captureCharFrame();
  const until = async (what: string, ms = 30000) => { const end = Date.now() + ms; for (;;) { await t.flush(); if (frame().includes(what)) return; if (Date.now() > end) throw new Error(`never saw "${what}"\n${frame()}`); await tick(50); } };
  const done = async () => { await body.reset(); app.stop(); await t.dispose(); rmSync(root, { recursive: true, force: true }); };
  return { root, ws, kin, t, app, core, gate, store, body, frame, until, done };
}

test.skipIf(!canRun)("Deny on the trust card: chat keeps working, no tools, and no organ process starts", async () => {
  const { ws, t, app, core, gate, body, frame, until, done } = await rig();
  try {
    const starting = body.start(); await until("Trust this folder?");
    expect(procsWith(ws)).toEqual([]); // nothing runs while the card waits
    t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); await starting;
    await until("Denied"); expect(body.registry).toBeUndefined(); expect(body.ready).toBe(false);
    expect(body.why).toMatch(/folder not trusted: you said no/);
    expect(procsWith(ws)).toEqual([]); expect(core.read().some(e => e.kind === "organ.sandbox" || e.kind === "organ.start")).toBe(false);
    // what she says in chat names no organ, and tells you how to be asked again
    expect(body.plain).not.toMatch(ORGANS); expect(body.plain).toBe("you didn't trust this folder, so my tools are off here. Run /trust to be asked again.");
    expect(body.summary().every(d => d.state === "idle")).toBe(true); // off by your choice, not broken
    // and the next start in this launch doesn't ask again
    await body.reset(); await body.start(); expect(frame()).not.toContain("Trust this folder?"); expect(body.registry).toBeUndefined();
    expect(core.read().filter(e => e.kind === "gate.asked" && (e.body as any).e.t === "trust").length).toBe(1);
    // a plain chat turn still works without tools
    const m = await startMockModel(() => ({ text: "Still here, no tools." })); try {
      const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model"); const said = loop.stream([{ role: "user", content: "hi" }], () => {});
      await until(`"network"`); t.mockInput.pressEnter(); expect(await said).toBe("Still here, no tools.");
    } finally { await m.close(); }
    // /trust: forget the no and ask again; Allow once starts the organ, and the same /proc check now sees it
    gate.revokeFolder(ws); await body.reset(); const again = body.start(); await until("Trust this folder?");
    for (let i = 0; i < 50 && !frame().includes("Needs your OK"); i++) await tick(20);
    t.mockInput.pressEnter(); await again;
    expect(body.ready).toBe(true); expect(procsWith(ws).length).toBeGreaterThan(0);
  } finally { await done(); }
}, 120_000);
if (!canRun) console.log("trust-credits: the real-organ trust test is skipped (Hermes Agent or an OS sandbox is missing)");

test("Always goes to Kin's trusted.json; /status shows it; elakyn trust lists and revokes it", async () => {
  const { ws, kin, t, app, core, gate, store, body, frame, until, done } = await rig();
  try {
    const asked = gate.check({ t: "trust", dir: ws }); await until("Trust this folder?");
    t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); expect(await asked).toBe(true);
    expect(store.trusted(ws).ok).toBe(true); expect(JSON.parse(readFileSync(join(kin, "trusted.json"), "utf8"))[ws]).toBeTruthy();
    expect(gate.folder(ws).state).toBe("always");
    // the status card's "This folder" row, read from the Gate
    const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
    try { body.why = "tools are off for this launch (ELAKYN_TOOLS=off)";
      const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
      const p = showStatus({ app, thread: app.current, body, loop, gate, core, home: kin, sandbox: "workspace", unsafe: false });
      await until("Needs your OK"); t.mockInput.pressEnter(); const rows = await p;
      expect(rows.find(r => r.id === "trust")!.line).toMatch(/^trusted, remembered since \d{4}-\d\d-\d\d: my tools start here without asking$/);
    } finally { await m.close(); }
    // the shell command: lists it, then forgets it
    const { trustCommand } = await import("../src/cli/trust.ts");
    const out = (argv: string[]) => { const lines: string[] = []; const log = console.log; console.log = (s = "") => lines.push(String(s)); try { trustCommand(argv, { home: kin, cwd: ws }); } finally { console.log = log; } return lines.join("\n"); };
    let o = out(["trust"]); expect(o).toContain("This folder is trusted since"); expect(o).toContain("project");
    o = out(["trust", "--revoke"]); expect(o).toContain("Forgot"); expect(new TrustStore(kin).trusted(ws).ok).toBe(false);
    o = out(["trust"]); expect(o).toContain("isn't trusted"); expect(o).toContain("No folder is trusted with Always.");
    o = out(["trust", "--revoke"]); expect(o).toContain("wasn't trusted");
  } finally { await done(); }
}, 60_000);

/** A stand-in with HERMES_TOOLS' own plans, in a fence the test names (Seatbelt here, so a hard-coded "bwrap" fails). */
class Fenced implements Organ {
  readonly id = "hermes"; readonly fence = { backend: "seatbelt", mode: "workspace" };
  async start() {}
  async list_tools(): Promise<OrganTool[]> { return ["write_file", "terminal"].map(n => ({ name: n, description: n, parameters: { type: "object" }, ...HERMES_TOOLS[n] })); }
  async call_tool(name: string) { await tick(180); return { ok: true, text: name === "terminal" ? JSON.stringify({ output: "ok\n", exit_code: 0 }) : JSON.stringify({ bytes_written: 5 }) }; }
  async health(): Promise<OrganHealth> { return { ok: true, fenced: true, why: "ok", tools: ["write_file", "terminal"] }; }
  async stop() {}
}

test("an expanded tool row shows which part ran it, from its journal entry; folded rows stay clean", async () => {
  const { ws, t, app, core, gate, frame, until, done } = await rig({ trust: false });
  const m = await startMockModel(body => { const tools = body.messages.filter((x: any) => x.role === "tool");
    if (!tools.length) return { toolCalls: [{ name: "write_file", arguments: { path: join(ws, "a.md"), content: "hello" } }, { name: "terminal", arguments: { command: "rm -rf build" } }] };
    return { text: "Wrote it; the cleanup wasn't allowed." }; });
  try {
    const reg = new OrganRegistry({ core, gate, cwd: ws, askTrust: false }); reg.add(new Fenced(), { edit: 10, shell: 10 }); await reg.start();
    const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
    const turn = kinTurn({ app, thread: "main", loop, registry: reg, history: [{ role: "user", content: "write a.md, then clean up" }], cwd: ws });
    await until("Needs your OK"); t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); // the model's host: Always
    await until("run rm -rf build"); t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); // the command: Deny
    expect(await turn).toBe("Wrote it; the cleanup wasn't allowed."); await tick(80); await t.flush();
    let f = frame(); expect(f).not.toContain("via "); expect(f).not.toContain("journal #"); expect(f).not.toContain("not run:");
    const call = core.read().find(e => e.kind === "organ.call")!, denied = core.read().find(e => e.kind === "organ.denied")!;
    expect((call.body as any).ms).toBeGreaterThanOrEqual(170);
    app.toggleDetail(); await tick(80); await t.flush(); f = frame();
    expect(f).toContain(stepVia(call)); expect(stepVia(call)).toMatch(/^via Hermes Agent, fenced \(seatbelt\), 0\.[2-9]s · journal #\d+$/);
    expect(f).toContain(stepVia(denied)); expect(stepVia(denied)).toMatch(/^not run: the Gate said no · journal #\d+$/);
    app.toggleDetail(); await tick(80); await t.flush(); expect(frame()).not.toContain("via Hermes Agent"); // folded again
  } finally { await m.close(); await done(); }
}, 60_000);
