// v0.4: the ink palette and micro-animations (fade-ins, breathing gutter, live caret, ✓ pop, smooth plan bar, sliding toasts).
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/app.ts"; import { theme, palettes, applyTheme, mix, easeOut, breath, motion } from "../src/theme.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test("palettes and motion helpers", () => {
  expect(theme.name).toBe("ink"); expect(theme.bg).toBe(palettes.ink.bg);
  expect(applyTheme("loom")).toBe("loom"); expect(theme.bg).toBe("#10132B");
  expect(applyTheme("nope")).toBe("ink"); expect(theme.bg).toBe(palettes.ink.bg);
  expect(mix("#000000", "#ffffff", 0)).toBe("#000000"); expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff"); expect(mix("#000000", "#ff0000", 0.5)).toBe("#800000");
  expect(easeOut(0)).toBe(0); expect(easeOut(1)).toBe(1); expect(easeOut(2)).toBe(1); expect(easeOut(0.5)).toBeGreaterThan(0.5);
  for (const n of [0, 400, 1234]) { const b = breath(1600, n); expect(b).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(1); }
  // ink stays neutral: every surface is grey, only Kin is coloured
  for (const k of ["bg", "panel", "raised", "line"] as const) { const [r, g, b] = [1, 3, 5].map(i => parseInt(palettes.ink[k].slice(i, i + 2), 16)); expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(8); }
});

test("caret shows while streaming, leaves code fences alone, and is gone when she's done; toasts slide away", async () => {
  const t = await createTestRenderer({ width: 110, height: 30 }); const app = new App(t.renderer, { onSubmit() {} });
  const k = app.say("kin"); k.append("Thinking about it"); await tick(60); await t.flush();
  expect(t.captureCharFrame()).toContain("Thinking about it ▍");
  k.append("\n```ts\nconst x = 1"); await tick(60); await t.flush(); expect(t.captureCharFrame()).not.toMatch(/(= 1|it) ▍/);
  k.append("\n```\nDone."); k.done(); await tick(400); await t.flush();
  const f = t.captureCharFrame(); expect(f).toContain("Done."); expect(f).not.toContain("Done. ▍");
  app.toast("Tidied memory", 600); await tick(300); await t.flush(); expect(t.captureCharFrame()).toContain("Tidied memory");
  await tick(700); await t.flush(); expect(t.captureCharFrame()).not.toContain("Tidied memory");
  app.stop(); await t.dispose();
});

test("fades settle to full colour; ELAKYN_MOTION=off makes them instant; the clock stops when nothing moves", async () => {
  const t = await createTestRenderer({ width: 110, height: 30 }); const app = new App(t.renderer, { onSubmit() {} });
  app.say("you", "hello there"); await tick(400); await t.flush();
  const span = () => t.captureSpans().lines.flatMap(l => l.spans).find(s => s.text.includes("hello there"))!;
  const hex = (c: any) => "#" + [c.r, c.g, c.b].map((v: number) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  expect(hex(span().fg)).toBe(theme.text.toLowerCase());
  expect((app as any).clock).toBeUndefined(); // nothing animating: no timer left running
  motion.on = false; app.say("note", "instant"); await t.flush();
  const n = t.captureSpans().lines.flatMap(l => l.spans).find(s => s.text.includes("instant"))!; expect(hex(n.fg)).toBe(theme.dim.toLowerCase());
  motion.on = true;
  const w = app.work("job"); const tl = w.tool("bash", "ls"); tl.done(true); w.finish("ok"); await tick(500); await t.flush();
  expect(t.captureCharFrame()).toContain("✓ job"); expect((app as any).clock).toBeUndefined();
  app.stop(); await t.dispose();
});
