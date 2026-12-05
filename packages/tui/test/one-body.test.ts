// One Body in the terminal app: the user sees one Kin. No organ names in the sidebar, the chat or the Gate cards; no
// per-organ slash command; and /status, whose rows come from live checks and flip when an organ or the brain goes down.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"; import { homedir } from "node:os"; import { join, resolve } from "node:path";
import { App } from "../src/app.ts"; import { Body, showStatus } from "../src/body.ts"; import { SLASH } from "../src/commands.ts";
import { DevCore, Gate, ModelLoop, OrganRegistry, detectSandbox, findHermesPython, type Capability, type Organ, type OrganHealth, type OrganTool } from "../../kin/src/index.ts";
import { startMockModel } from "../../kin/test/mock-model.ts";

process.env.NO_PROXY = "127.0.0.1,localhost,::1";
const ORGANS = /hermes|opencode|openclaw|spools?\b/i;
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
let python: string | undefined; try { python = findHermesPython("/"); } catch {}
const canRun = !!python && detectSandbox().backend !== "none";

/** A stand-in organ with the real organ's id (so a leak of the id is caught), whose health the test flips. */
class StandIn implements Organ {
  readonly id = "hermes"; alive = true;
  async start() {}
  async list_tools(): Promise<OrganTool[]> {
    const t = (name: string, capability: Capability): OrganTool => ({ name, description: name, parameters: { type: "object" }, capability, plan: a => ({ args: a, effects: [{ t: "read", path: "/ws/x" }] }) });
    return [t("write_file", "edit"), t("search_files", "search"), t("terminal", "shell")];
  }
  async call_tool() { return { ok: true, text: "" }; }
  async health(): Promise<OrganHealth> { return this.alive ? { ok: true, fenced: true, why: "ok", tools: ["write_file"] } : { ok: false, fenced: true, why: "Hermes tools stopped (exit 137)", tools: [] }; }
  async stop() {}
}

async function rig() {
  const root = mkdtempSync(join(homedir(), ".elakyn-onebody-")); const ws = join(root, "project"); mkdirSync(ws);
  const t = await createTestRenderer({ width: 130, height: 44 }); const app = new App(t.renderer, { onSubmit: () => {} });
  const core = new DevCore(ws); const gate = new Gate(core, { ask: async () => "always" });
  const body = new Body({ core, gate, cwd: ws, home: join(root, "kin"), sandbox: () => "workspace", unsafe: false });
  const frame = async () => { await tick(); await t.flush(); return t.captureCharFrame(); };
  const done = async () => { await body.reset(); app.stop(); await t.dispose(); rmSync(root, { recursive: true, force: true }); };
  return { root, ws, t, app, core, gate, body, frame, done };
}

test("the sidebar shows what she can do, never which organ does it", async () => {
  const { app, core, gate, body, frame, done } = await rig();
  try {
    app.setAbilities(body.summary()); let f = await frame();
    expect(f).toContain("can do"); expect(f).toContain("not checked yet"); expect(f).not.toMatch(ORGANS);
    const organ = new StandIn(); const reg = new OrganRegistry({ core, gate, cwd: "/ws" }); reg.add(organ); await reg.start(); body.registry = reg;
    expect(body.summary()).toEqual([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
    app.setAbilities(body.summary()); f = await frame();
    for (const s of ["edit files", "search", "run commands", "web search"]) expect(f).toContain(s);
    expect(f).not.toMatch(ORGANS);
    // the organ goes down: the summary follows the registry, still with no names
    organ.alive = false; await reg.health();
    expect(body.summary().filter(x => x.name !== "web search").every(x => x.state === "down")).toBe(true);
    app.setAbilities(body.summary()); expect(await frame()).not.toMatch(ORGANS);
    // tools that couldn't start: what the user hears in chat names no organ
    body.registry = undefined; body.why = "I won't start Hermes tools without a fence. Bubblewrap isn't installed here.";
    expect(body.plain).not.toMatch(ORGANS); expect(body.plain).toContain("won't start without a sandbox");
    body.why = "hermes isn't installed (not found on PATH)"; expect(body.plain).not.toMatch(ORGANS); expect(body.plain).toContain("elakyn setup");
  } finally { await done(); }
});

test("no per-organ slash command: /opencode is gone and /status is there", async () => {
  const names = SLASH.map(s => s.name);
  for (const gone of ["opencode", "oc", "hermes", "openclaw", "untrust"]) expect(names).not.toContain(gone);
  expect(names).toContain("status");
  for (const s of SLASH) expect(`${s.name} ${s.hint} ${s.args ?? ""}`).not.toMatch(ORGANS);
  // the app itself: no handler, no spool code path left behind
  const src = readFileSync(resolve(import.meta.dir, "../src/tui.ts"), "utf8");
  for (const gone of ['"/opencode"', '"/oc"', "weave(", "openCode(", "setSpools"]) expect(src).not.toContain(gone);
  // and in the rendered menu: typing /open offers nothing; typing /sta offers status
  const { app, t, frame, done } = await rig();
  try {
    app.setSlash(SLASH); await t.mockInput.typeText("/open"); let f = await frame();
    expect(f).not.toContain("opencode"); expect(f).not.toContain("OpenCode");
    for (let i = 0; i < 5; i++) t.mockInput.pressBackspace(); await t.mockInput.typeText("/sta"); f = await frame();
    expect(f).toContain("status"); expect(f).toContain("what's working and what isn't");
  } finally { await done(); }
});

test("/status rows come from live checks and flip when the organ or the brain goes down", async () => {
  const { app, core, gate, body, root, frame, done } = await rig();
  const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
  try {
    const organ = new StandIn(); const reg = new OrganRegistry({ core, gate, cwd: "/ws" }); reg.add(organ); await reg.start(); body.registry = reg;
    const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
    const run = (details = false) => showStatus({ app, thread: app.current, body, loop, gate, core, home: join(root, "kin"), sandbox: "workspace", unsafe: false, details });
    let rows = await run(); let f = await frame();
    expect(rows.find(r => r.id === "brain")!.status).toBe("ok"); expect(m.seen.some(s => s.path.endsWith("/models"))).toBe(true);
    for (const id of ["edit", "search", "shell"]) expect(rows.find(r => r.id === id)!.status).toBe("ok");
    for (const s of ["What I can do", "Brain", "Edit files", "Search the project", "Run commands", "Web search", "Sandbox", "Memory", "reachable at 127.0.0.1"]) expect(f).toContain(s);
    expect(f).not.toMatch(ORGANS);
    // details: the curious user sees it's all connected underneath
    await run(true); f = await frame(); expect(f).toContain("Hermes Agent (MIT)"); expect(f).toContain("running fenced");
    app.thread("organ-down"); // a clean pane for the next card
    organ.alive = false; m.server.closeAllConnections?.(); await m.close();
    rows = await run(); f = await frame();
    for (const id of ["edit", "search", "shell"]) { expect(rows.find(r => r.id === id)!.status).toBe("down"); }
    expect(rows.find(r => r.id === "brain")!.status).toBe("down");
    expect(f).toContain("stopped working"); expect(f).toContain("can't reach 127.0.0.1"); expect(f).toContain("✗"); expect(f).toContain("→ ");
    expect(f).not.toMatch(ORGANS);
  } finally { await done(); }
}, 30_000);

test.skipIf(!canRun)("/status with the real organ in bwrap: ok while it runs, down once it's killed", async () => {
  const { app, core, gate, body, root, frame, done } = await rig();
  const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
  try {
    const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
    const run = (details = false) => showStatus({ app, thread: app.current, body, loop, gate, core, home: join(root, "kin"), sandbox: "workspace", unsafe: false, details });
    let rows = await run(true); let f = await frame(); // starts the real organ, as the app does
    for (const id of ["edit", "search", "shell"]) { const r = rows.find(x => x.id === id)!; expect(r.status).toBe("ok"); expect(r.via).toBe("Hermes Agent (MIT), running fenced"); }
    expect(rows.find(r => r.id === "fence")!.status).toBe("ok"); expect(f).toContain("Edit, search, shell: provided by Hermes Agent (MIT), running fenced");
    const proc = (body.registry as any).slots[0].organ.p; expect(proc?.pid).toBeGreaterThan(0);
    proc.kill("SIGKILL"); for (let i = 0; i < 50 && (body.registry as any).slots[0].organ.p; i++) await tick(50);
    app.thread("killed");
    rows = await run(); f = await frame();
    for (const id of ["edit", "search", "shell"]) { const r = rows.find(x => x.id === id)!; expect(r.status).toBe("down"); expect(r.line).toBe("stopped working"); }
    expect(f).toContain("stopped working"); expect(f).not.toMatch(ORGANS);
    expect(body.summary().filter(x => x.name !== "web search").every(x => x.state === "down")).toBe(true);
  } finally { await done(); await m.close(); }
}, 120_000);
if (!canRun) console.log("one-body: the real-organ /status test is skipped (Hermes Agent or an OS sandbox is missing)");

test("elakyn doctor's panel: the same live rows, organ names only under --details", async () => {
  const { doctorAbilities, printAbilities } = await import("../src/cli/doctor.ts");
  const root = mkdtempSync(join(homedir(), ".elakyn-doc-")); const home = join(root, "kin"); const ws = join(root, "p"); mkdirSync(ws);
  const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
  const env = { HOME: root, PATH: "/usr/bin:/bin", ELAKYN_BASE_URL: m.url, ELAKYN_MODEL: "mock-model", ELAKYN_KEYRING: "file", ...(python ? { ELAKYN_HERMES_PYTHON: python } : {}) };
  const out = (rows: any, under: string[], details: boolean) => { const lines: string[] = []; const log = console.log; console.log = (s = "") => lines.push(String(s)); try { printAbilities(rows, under, details); } finally { console.log = log; } return lines.join("\n"); };
  try {
    let a = await doctorAbilities({ home, env, cwd: ws });
    expect(a.rows.find(r => r.id === "brain")!.status).toBe("ok");
    if (canRun) for (const id of ["edit", "search", "shell"]) expect(a.rows.find(r => r.id === id)!.status).toBe("ok");
    expect(out(a.rows, a.underneath, false)).not.toMatch(ORGANS);
    if (canRun) expect(out(a.rows, a.underneath, true)).toContain("provided by Hermes Agent (MIT), running fenced");
    // --offline: the brain isn't pinged
    const n = m.seen.length; a = await doctorAbilities({ home, env, cwd: ws, offline: true });
    expect(m.seen.length).toBe(n); expect(a.rows.find(r => r.id === "brain")!.status).toBe("warn");
    // Hermes missing and the model gone: both rows flip to down, and still no organ named
    await m.close();
    const { ELAKYN_HERMES_PYTHON: _, ...bare } = env;
    a = await doctorAbilities({ home, env: bare, cwd: ws });
    expect(a.rows.find(r => r.id === "brain")!.status).toBe("down");
    for (const id of ["edit", "search", "shell"]) { const r = a.rows.find(x => x.id === id)!; expect(r.status).toBe("down"); expect(r.line).toBe("the part I use for this isn't installed here"); }
    expect(out(a.rows, a.underneath, false)).not.toMatch(ORGANS);
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 60_000);
