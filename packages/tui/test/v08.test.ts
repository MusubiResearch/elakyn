// v0.8: a sidebar that fits, a quiet home footer, and a dashboard with pins, search and inline approvals.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/app.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
const make = async (width = 110) => {
  const t = await createTestRenderer({ width, height: 32 }); const gates = new Map<string, () => void>();
  const app: App = new App(t.renderer, { onSubmit: (s, th) => { app.say("you", s, th); const r = app.say("kin", "", th); app.busy("thinking", th);
    return new Promise<void>(res => gates.set(th, () => { r.append(`done: ${s}`); r.done(); app.busy(undefined, th); res(); })); } });
  return { t, app, gates };
};

test("home shows no footer hints; its menu already lists the keys", async () => {
  const { t, app } = await make(); app.home({ version: "0.8", brief: ["hi"] }); await tick(30); await t.flush();
  expect(t.captureCharFrame()).not.toContain("ctrl+p palette"); app.stop(); await t.dispose();
});

test("the sidebar narrows at 96-119 cols and long names still fit", async () => {
  const { t, app } = await make(100); app.thread("a-very-long-thread-name-here"); await t.flush();
  expect((app as any).sideW).toBe(18); const f = t.captureCharFrame(); expect(f).toContain("a-very-long-"); expect(f).toContain("…");
  app.stop(); await t.dispose();
  const w = await make(130); expect((w.app as any).sideW).toBe(22); w.app.stop(); await w.t.dispose();
});

test("pinned threads float to the top of the dashboard and wear ✦", async () => {
  const { t, app, gates } = await make();
  app.send("one", "alpha"); app.send("two", "beta"); await tick(20); gates.get("alpha")!(); gates.get("beta")!(); await tick(20);
  app.pin("alpha"); app.openDash(); await tick(30); await t.flush();
  expect((app as any).dash.rows[1]).toBe("alpha"); expect(t.captureCharFrame()).toContain("✦");
  app.closeDash(); app.stop(); await t.dispose();
});

test("typing / in the dashboard searches threads by name, title or reply", async () => {
  const { t, app, gates } = await make();
  app.send("fix the login bug", "auth"); app.send("write docs", "docs"); await tick(20); gates.get("auth")!(); gates.get("docs")!(); await tick(20);
  app.openDash(); await tick(30); await t.mockInput.typeText("/login"); await tick(30); await t.flush();
  expect((app as any).dash.rows).toEqual(["auth"]);
  t.mockInput.pressEnter(); await tick(30); expect(app.dashOpen).toBe(false); expect(app.current).toBe("auth");
  app.stop(); await t.dispose();
});

test("a thread waiting on you can be answered from the dashboard", async () => {
  const { t, app } = await make();
  app.thread("build"); const p = app.ask("npm publish", "I need to run a command."); await t.flush();
  app.openDash(); await tick(30); expect(app.dashOpen).toBe(true);
  (app as any).dash.at = (app as any).dash.rows.indexOf("build"); (app as any).paintDash(); await t.flush();
  expect(t.captureCharFrame()).toContain("npm publish");
  t.mockInput.pressKey("d"); expect(await p).toBe("deny"); expect(app.waitingOnYou).toBe(false);
  app.closeDash(); app.stop(); await t.dispose();
});
