// One Body in the terminal app: the user talks to one Kin. No organ names in the sidebar, the chat or the Gate cards; no
// per-organ slash command; and /status, whose rows come from live checks and flip when an organ or the brain goes down.
// Organ names are allowed in /status's "Built on" section and its details, and in an expanded tool row; the ability
// rows themselves still name abilities only.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"; import { homedir } from "node:os"; import { join, resolve } from "node:path";
import { App } from "../src/app.ts"; import { Body, showStatus } from "../src/body.ts"; import { SLASH } from "../src/commands.ts";
import { DevCore, Gate, ModelLoop, OrganRegistry, detectSandbox, findHermesPython, type Capability, type Organ, type OrganHealth, type OrganTool } from "../../kin/src/index.ts";
import { startMockModel } from "../../kin/test/mock-model.ts";

process.env.NO_PROXY = "127.0.0.1,localhost,::1";
const ORGANS = /hermes|opencode|openclaw|spools?\b/i;
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));
/** The ability rows of a status card: everything above its "Built on" section, right of the sidebar. The sidebar's agents
 *  section names the agents on purpose (who is working on what); the ability rows and "can do" never do. */
const rowsPart = (f: string) => f.split("Built on")[0].split("\n").map(l => l.includes("│") ? l.slice(l.indexOf("│") + 1) : l).join("\n");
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

async function rig(height = 44) {
  const root = mkdtempSync(join(homedir(), ".elakyn-onebody-")); const ws = join(root, "project"); mkdirSync(ws);
  const t = await createTestRenderer({ width: 130, height }); const app = new App(t.renderer, { onSubmit: () => {} });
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
    for (const s of ["What I can do", "Brain", "Edit files", "Search the project", "Run commands", "Web search", "Sandbox", "Memory", "This folder", "reachable at 127.0.0.1"]) expect(f).toContain(s);
    expect(rowsPart(f)).not.toMatch(ORGANS);
    // Built on is shown by default and names the parts plainly
    expect(f).toContain("Built on"); expect(f).toContain("Hermes Agent"); expect(f).toContain("OpenCode"); expect(f).toContain("ELAKYN");
    // details: the tools behind each ability, read from the registry (this stand-in's tools carry no audit verdict)
    await run(true); f = await frame(); expect(f).toContain("via Hermes Agent, running fenced"); expect(f).toContain("Tools behind each ability");
    expect(f).toContain("write_file · not in the audit · Hermes Agent");
    app.thread("organ-down"); // a clean pane for the next card
    organ.alive = false; m.server.closeAllConnections?.(); await m.close();
    rows = await run(); f = await frame();
    for (const id of ["edit", "search", "shell"]) { expect(rows.find(r => r.id === id)!.status).toBe("down"); }
    expect(rows.find(r => r.id === "brain")!.status).toBe("down");
    expect(f).toContain("stopped working"); expect(f).toContain("can't reach 127.0.0.1"); expect(f).toContain("✗"); expect(f).toContain("→ ");
    expect(rowsPart(f)).not.toMatch(ORGANS); expect(f).toContain("not running: stopped working");
  } finally { await done(); }
}, 30_000);

test.skipIf(!canRun)("/status with the real organ in bwrap: ok while it runs, down once it's killed", async () => {
  const { app, core, gate, body, root, frame, done } = await rig(100); // the details card is tall
  const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
  try {
    const loop = new ModelLoop(core, gate, () => [], m.url, "mock-model");
    const run = (details = false) => showStatus({ app, thread: app.current, body, loop, gate, core, home: join(root, "kin"), sandbox: "workspace", unsafe: false, details });
    // /status never asks the trust question itself: in an unanswered folder it starts nothing and says so
    let rows = await run(); let f = await frame(); expect(body.registry).toBeUndefined();
    expect(rows.find(r => r.id === "edit")!.line).toBe("waiting: this folder isn't trusted yet"); expect(rows.find(r => r.id === "trust")!.status).toBe("warn");
    app.thread("trusted");
    await body.start(); // the app's first message does this: the Gate asks (this rig answers Always), then the organ starts
    rows = await run(true); f = await frame();
    for (const id of ["edit", "search", "shell"]) { const r = rows.find(x => x.id === id)!; expect(r.status).toBe("ok"); expect(r.via).toBe("Hermes Agent, running fenced"); }
    expect(rows.find(r => r.id === "fence")!.status).toBe("ok"); expect(rows.find(r => r.id === "trust")!.line).toBe("trusted for this launch: I'll ask again next time");
    // Built on: Hermes's real install, read live; checked here against git and Python themselves
    const { hermesInstall } = await import("../../kin/src/index.ts"); const inst = hermesInstall(body.cwd);
    const ver = Bun.spawnSync([python!, "-c", "import importlib.metadata as m; print(m.version('hermes-agent'))"]).stdout.toString().trim();
    expect(inst.version).toBe(ver);
    if (inst.editable) { const head = Bun.spawnSync(["git", "-C", inst.src!, "rev-parse", "HEAD"]).stdout.toString().trim(); if (head) expect(f).toContain(`source @ ${head.slice(0, 8)}`); }
    else expect(f).toContain(ver);
    expect(f).toContain("running, fenced (bubblewrap, workspace)"); expect(f).toContain("terminal · adapted: every command asks the Gate");
    expect(f).toContain("write_file · kept as it is · Hermes Agent");
    const proc = (body.registry as any).slots[0].organ.p; expect(proc?.pid).toBeGreaterThan(0);
    proc.kill("SIGKILL"); for (let i = 0; i < 50 && (body.registry as any).slots[0].organ.p; i++) await tick(50);
    app.thread("killed");
    rows = await run(); f = await frame();
    for (const id of ["edit", "search", "shell"]) { const r = rows.find(x => x.id === id)!; expect(r.status).toBe("down"); expect(r.line).toBe("stopped working"); }
    expect(f).toContain("stopped working"); expect(rowsPart(f)).not.toMatch(ORGANS); expect(f).toContain("not running: stopped working");
    expect(body.summary().filter(x => x.name !== "web search").every(x => x.state === "down")).toBe(true);
  } finally { await done(); await m.close(); }
}, 120_000);
if (!canRun) console.log("one-body: the real-organ /status test is skipped (Hermes Agent or an OS sandbox is missing)");

test("elakyn doctor's panel: the same live rows, organ names only under --details", async () => {
  const { doctorAbilities, printAbilities } = await import("../src/cli/doctor.ts");
  const root = mkdtempSync(join(homedir(), ".elakyn-doc-")); const home = join(root, "kin"); const ws = join(root, "p"); mkdirSync(ws);
  // Stubs named hermes and opencode sit in front of the real PATH. Doctor is handed a private PATH, so it must not see them.
  const decoy = join(root, "decoy"); mkdirSync(decoy);
  for (const name of ["hermes", "opencode"]) writeFileSync(join(decoy, name), `#!/bin/sh\necho "${name} 9.9.9"\n`, { mode: 0o755 });
  const savedPath = process.env.PATH; process.env.PATH = `${decoy}${savedPath ? `:${savedPath}` : ""}`;
  const privatePath = join(root, "empty-path"); mkdirSync(privatePath);
  const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
  const env = { HOME: root, PATH: privatePath, ELAKYN_BASE_URL: m.url, ELAKYN_MODEL: "mock-model", ELAKYN_KEYRING: "file", ...(python ? { ELAKYN_HERMES_PYTHON: python } : {}) };
  const out = (rows: any, under: string[], details: boolean, parts?: any, skills?: any) => { const lines: string[] = []; const log = console.log; console.log = (s = "") => lines.push(String(s)); try { printAbilities(rows, under, details, parts, skills); } finally { console.log = log; } return lines.join("\n"); };
  try {
    let a = await doctorAbilities({ home, env, cwd: ws });
    expect(a.rows.find(r => r.id === "brain")!.status).toBe("ok");
    if (canRun) for (const id of ["edit", "search", "shell"]) expect(a.rows.find(r => r.id === id)!.status).toBe("ok");
    expect(out(a.rows, a.underneath, false)).not.toMatch(ORGANS); // the ability rows alone
    const all = out(a.rows, a.underneath, false, a.parts, a.skills); expect(all).toContain("Built on"); expect(all).toContain("Hermes Agent"); expect(all).toContain("ELAKYN");
    expect(all).not.toContain("Tools behind each ability");
    if (canRun) { const d = out(a.rows, a.underneath, true, a.parts, a.skills); expect(d).toContain("via Hermes Agent, running fenced"); expect(d).toContain("write_file · kept as it is · Hermes Agent"); }
    // doctor never asks the trust question and never starts tools in your folder: it reads its trust, and uses a scratch folder
    expect(a.rows.find(r => r.id === "trust")!.line).toBe("not trusted yet: I ask once before my tools start here");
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
  } finally { if (savedPath === undefined) delete process.env.PATH; else process.env.PATH = savedPath; rmSync(root, { recursive: true, force: true }); }
}, 60_000);
