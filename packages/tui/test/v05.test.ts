// v0.5: the launch screen and Kin's spindle.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/app.ts"; import { wordmark, spindle, band } from "../src/brand.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test("wordmark is 3 rows of half-blocks, one width; the spindle is 3 rows", () => {
  const w = wordmark(); expect(w.length).toBe(4); expect(new Set(w.map(r => r.length)).size).toBe(1); expect(w[0].length).toBe(6 * 7 + 5 * 2);
  expect(w.join("")).toMatch(/^[█▀▄ ]+$/); expect(spindle().length).toBe(3);
  expect([0, 1, 2, 3, 4, 5].map(p => band(1, 3, p)).filter(Boolean).length).toBe(2); // each band is lit 2 of 6 phases: the thread travels
});

test("home stitches the wordmark in, shows her brief, and your first message opens the thread", async () => {
  const t = await createTestRenderer({ width: 110, height: 32 }); const got: string[] = [];
  const app = new App(t.renderer, { onSubmit: s => { got.push(s); } });
  app.home({ version: "0.5", brief: ["While you were away", "Tidied 3 memories"] });
  await tick(120); await t.flush(); const early = t.captureCharFrame();
  await tick(1700); await t.flush(); let f = t.captureCharFrame();
  expect(f).toContain("Elakyn"); expect(f).toContain("███████"); expect(f).toContain("by Vektra Research"); expect(f).toContain("Tidied 3 memories"); expect(f).toContain("ctrl+p");
  expect(early).not.toContain("v0.5"); // still writing itself in
  expect(app.onHome).toBe(true);
  await t.mockInput.typeText("hello"); t.mockInput.pressEnter(); await tick(); app.say("you", "hello"); await tick(300); await t.flush();
  f = t.captureCharFrame(); expect(app.onHome).toBe(false); expect(f).not.toContain("by Vektra Research"); expect(f).toContain("hello");
  app.stop(); await t.dispose();
});

test("the spindle turns while she works and rests when she's done", async () => {
  const t = await createTestRenderer({ width: 110, height: 32 }); const app = new App(t.renderer, { onSubmit() {} });
  const shot = async () => { await t.flush(); const L = t.captureSpans().lines; return L.slice(L.length - 2).map(l => l.spans.map(s => `${s.fg.r.toFixed(2)}${s.text}`).join("")).join("|"); };
  const a = await shot(); await tick(400); expect(await shot()).toBe(a); // idle: still
  app.busy("thinking"); await tick(50); const b = await shot(); await tick(320); const c = await shot(); expect(c).not.toBe(b); // working: turning
  app.busy(); await tick(50); const d = await shot(); await tick(400); expect(await shot()).toBe(d); expect((app as any).spinAnim).toBeUndefined();
  app.stop(); await t.dispose();
});
