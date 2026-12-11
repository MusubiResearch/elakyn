// Rough edges from the live OpenCode test (docs: /workspace report, Dec 2026): enter on commands with optional
// arguments, the sidebar's dot for an agent that never ran, the header after /rewind.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/app.ts"; import { runsOnEnter } from "../src/composer.ts"; import { SLASH } from "../src/commands.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
async function setup(w = 110, h = 32) {
  const t = await createTestRenderer({ width: w, height: h }); const got: string[] = [];
  const app = new App(t.renderer, { onSubmit: text => { got.push(text); } });
  app.setSlash([{ name: "rewind", hint: "undo turns", args: "[n | undo]" }, { name: "rename", hint: "retitle", args: "<title>" }, { name: "status", hint: "what's working" }]);
  return { t, app, got };
}

test("enter runs a command whose arguments are optional; a required one completes first; the footer says which", async () => {
  expect(runsOnEnter({ name: "rewind", hint: "", args: "[n | undo]" })).toBe(true);
  expect(runsOnEnter({ name: "rename", hint: "", args: "<title>" })).toBe(false);
  expect(runsOnEnter({ name: "status", hint: "" })).toBe(true);
  // every real command: [..] runs, <..> completes
  for (const s of SLASH) expect(runsOnEnter(s)).toBe(!s.args || s.args.startsWith("["));
  const { t, app, got } = await setup();
  await t.mockInput.typeText("/rew"); await t.flush();
  expect(t.captureCharFrame()).toContain("enter run");
  t.mockInput.pressEnter(); await tick(); expect(got.at(-1)).toBe("/rewind"); expect(app.composer.text).toBe(""); // one enter, not two
  await t.mockInput.typeText("/rena"); await t.flush();
  expect(t.captureCharFrame()).toContain("enter complete"); expect(t.captureCharFrame()).not.toContain("enter run");
  t.mockInput.pressEnter(); await tick(); expect(got.length).toBe(1); expect(app.composer.text).toBe("/rename "); // completed, waiting for the title
  app.stop(); await t.dispose();
});
