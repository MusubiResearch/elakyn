// v0.6: saved sessions, parallel threads, the dashboard, resume.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { App } from "../src/app.ts"; import { SessionStore, titleFrom } from "../../kin/src/sessions.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test("sessions save as you talk, list newest first, resume by prefix, fork, rename, search, export", () => {
  const home = mkdtempSync(join(tmpdir(), "ek-")), s = new SessionStore("/tmp/proj", home);
  const a = s.create("main"); s.append(a, { role: "user", content: "Fix the login bug in @src/auth.ts please" }); s.append(a, { role: "assistant", content: "Fixed: token expiry was off by one." });
  const b = s.create("docs"); s.append(b, { role: "user", content: "write the README" });
  const empty = s.create("never-used");
  expect(s.list().map(x => x.id)).toEqual([b, a]); // empty sessions stay hidden
  expect(s.info(a)!.title).toBe("Fix the login bug in please"); expect(s.info(a)!.preview).toContain("token expiry");
  expect(s.resolveId(a.slice(0, 8))).toBe(a);
  s.rename(a, "Login bug"); expect(s.info(a)!.title).toBe("Login bug");
  const f = s.fork(a, "main-fork")!; expect(s.load(f)!.messages.length).toBe(2); expect(s.load(f)!.parent).toBe(a);
  expect(s.search("readme").map(x => x.id)).toEqual([b]); expect(s.export(a)).toContain("## Kin");
  s.remove(b); expect(s.has(b)).toBe(false); expect(empty).toBeTruthy();
  expect(new SessionStore("/tmp/other", home).list().length).toBe(0); // keyed by folder
  expect(titleFrom("x".repeat(80)).length).toBe(48);
});

const setup = async () => {
  const t = await createTestRenderer({ width: 110, height: 32 }); const gates = new Map<string, () => void>(); const sent: [string, string][] = [];
  const app: App = new App(t.renderer, { onSubmit: (s, th) => { sent.push([th, s]); app.say("you", s, th); const r = app.say("kin", "", th); app.busy("thinking", th);
    return new Promise<void>(res => gates.set(th, () => { r.append(`done: ${s}`); r.done(); app.busy(undefined, th); res(); })); },
    sessions: () => [{ id: "abc", title: "Old login fix", age: "2h", turns: 3, thread: "main" }], onResume: id => app.restore("main-2", [{ role: "user", content: "old question" }, { role: "assistant", content: "old answer" }], "Old login fix") });
  return { t, app, gates, sent };
};

test("threads run side by side; each has its own queue", async () => {
  const { t, app, gates, sent } = await setup();
  app.send("task one", "main"); app.send("task two", "docs"); app.send("follow up", "main"); await tick(20);
  expect(sent).toEqual([["main", "task one"], ["docs", "task two"]]); // both started, the follow-up waits behind main
  expect(app.stateOf("main")).toBe("working"); expect(app.stateOf("docs")).toBe("working");
  gates.get("docs")!(); await tick(20); expect(app.stateOf("docs")).toBe("done");
  gates.get("main")!(); await tick(20); expect(sent[2]).toEqual(["main", "follow up"]);
  app.stop(); await t.dispose();
});

test("the dashboard lists threads by state, peeks, replies, dispatches, and opens", async () => {
  const { t, app, gates, sent } = await setup();
  app.send("refactor auth", "main"); await tick(20); gates.get("main")!(); await tick(20); app.send("long job", "build"); await tick(20);
  app.openDash(); await tick(200); await t.flush(); let f = t.captureCharFrame();
  expect(f).toContain("threads"); expect(f).toContain("+ New thread"); expect(f).toContain("1 working"); expect(f).toContain("build");
  // dispatch a new thread from "+ New thread"
  t.mockInput.pressArrow("up"); t.mockInput.pressArrow("up"); t.mockInput.pressArrow("up"); await tick(20);
  const at = (app as any).dash.at; if ((app as any).dash.rows[at] !== "+") { (app as any).dash.at = 0; }
  await t.mockInput.typeText("audit the docs links"); t.mockInput.pressEnter(); await tick(40);
  expect(sent.at(-1)).toEqual(["audit-the-docs", "audit the docs links"]); expect(app.dashOpen).toBe(true);
  // select main and open it with an empty enter
  (app as any).dash.at = (app as any).dash.rows.indexOf("main"); (app as any).paintDash(); await t.flush();
  f = t.captureCharFrame(); expect(f).toContain("done: refactor auth"); // the peek shows her last reply
  t.mockInput.pressEnter(); await tick(40); expect(app.dashOpen).toBe(false); expect(app.current).toBe("main");
  for (const g of gates.values()) g(); await tick(30); app.stop(); await t.dispose();
});

test("ctrl+r lists saved sessions and brings one back as a thread", async () => {
  const { t, app } = await setup();
  t.mockInput.pressKey("r", { ctrl: true }); await tick(40); await t.flush(); expect(t.captureCharFrame()).toContain("Old login fix");
  t.mockInput.pressEnter(); await tick(60); await t.flush(); const f = t.captureCharFrame();
  expect(app.current).toBe("main-2"); expect(f).toContain("old answer");
  app.stop(); await t.dispose();
});
