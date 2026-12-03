import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const tick = () => new Promise(r => setTimeout(r, 5));
test("threads keep their own scrollback; palette filters, creates and runs", async () => {
  const t = await createTestRenderer({ width: 100, height: 30 }); const got: [string, string][] = []; let ran = 0;
  const app = new App(t.renderer, { onSubmit: (s, th) => { got.push([s, th]); } });
  app.setCommands([{ name: "Grants", hint: "standing permissions", run: () => { ran++; } }]);
  app.say("kin", "hello from main");
  t.mockInput.pressKey("p", { ctrl: true }); await tick(); await t.flush();
  expect(t.captureCharFrame()).toContain("Search commands");
  await t.mockInput.typeText("research"); await t.flush();
  expect(t.captureCharFrame()).toContain("New thread: research");
  t.mockInput.pressEnter(); await tick(); await t.flush();
  expect(app.current).toBe("research"); expect(app.paletteOpen).toBe(false);
  let f = t.captureCharFrame(); expect(f).not.toContain("hello from main"); expect(f).toContain("▍ research");
  app.say("kin", "late reply", "main"); await t.flush(); expect(t.captureCharFrame()).toContain("• main"); // unread marker
  await t.mockInput.typeText("hi"); t.mockInput.pressEnter(); await t.flush(); expect(got).toEqual([["hi", "research"]]);
  t.mockInput.pressKey("p", { ctrl: true }); await tick(); await t.mockInput.typeText("grant"); t.mockInput.pressEnter(); await tick();
  expect(ran).toBe(1);
  t.mockInput.pressKey("p", { ctrl: true }); await tick(); await t.mockInput.typeText("main"); t.mockInput.pressEnter(); await tick(); await t.flush();
  f = t.captureCharFrame(); expect(app.current).toBe("main"); expect(f).toContain("hello from main"); expect(f).toContain("late reply");
  t.mockInput.pressKey("p", { ctrl: true }); await tick(); t.mockInput.pressEscape?.() ?? t.mockInput.pressKey("ESCAPE"); await new Promise(r => setTimeout(r, 80)); expect(app.paletteOpen).toBe(false);
  app.stop(); await t.dispose();
});
