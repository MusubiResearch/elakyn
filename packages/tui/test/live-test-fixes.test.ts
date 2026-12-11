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

test("setup's name question takes a name, not a sentence", async () => {
  const { checkName } = await import("../src/cli/setup.ts");
  expect(checkName("Ada").name).toBe("Ada"); expect(checkName("  Pablo  Navarro ").name).toBe("Pablo Navarro"); expect(checkName("J.R. Smith").name).toBe("J.R. Smith");
  expect(checkName("Mary-Jane O'Neil").name).toBe("Mary-Jane O'Neil");
  const pasted = "The test in this project fails. Find the bug, fix it, run npm test and tell me what you changed";
  expect(checkName(pasted).name).toBeUndefined(); expect(checkName(pasted).why).toMatch(/short name/);
  expect(checkName("x".repeat(41)).name).toBeUndefined(); expect(checkName("fix the bug!").name).toBeUndefined(); expect(checkName("Run it. Now").name).toBeUndefined();
});

test("an agent that is ready but never ran gets the quiet idle dot, not one that reads as working", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 }); const app = new App(t.renderer, { onSubmit: () => {} });
  app.setAgents([{ id: "opencode", name: "OpenCode", state: "up" }]); await t.flush();
  const row = () => t.captureCharFrame().split("\n").find(l => l.includes("OpenCode"))!;
  expect(app.agentState("opencode")).toBe("idle");
  expect(row()).toContain("· OpenCode"); expect(row()).not.toContain("●"); // the "can do" idle dot
  expect((app.agentDot("opencode") as any).text).toBe("·");
  const s = app.agentStep("opencode", { label: "search", detail: "TODO" }); await t.flush();
  expect(app.agentState("opencode")).toBe("working"); expect(row()).not.toContain("· OpenCode"); // the spinner while it works
  s.done(true, "3 matches"); await t.flush();
  expect(row()).toContain("● OpenCode"); // worked this launch and idle now
  app.openAgent("opencode"); await t.flush(); expect(t.captureCharFrame()).toContain("● idle");
  app.stop(); await t.dispose();
});

test("the agent view of one that never ran says it's ready, not idle-and-green", async () => {
  const t = await createTestRenderer({ width: 120, height: 34 }); const app = new App(t.renderer, { onSubmit: () => {} });
  app.setAgents([{ id: "opencode", name: "OpenCode", state: "up" }]); app.openAgent("opencode"); await t.flush();
  expect(t.captureCharFrame()).toContain("ready, hasn't run yet"); app.stop(); await t.dispose();
});

test("after /rewind the header shows the restored state, not the rewound turn", async () => {
  const t = await createTestRenderer({ width: 120, height: 30 }); const app = new App(t.renderer, { onSubmit: () => {} });
  app.say("you", "The test in this project fails"); app.setTitle(app.current, "The test in this project fails"); await tick(600); await t.flush(); // let the bubble's fade finish
  const head = () => t.captureCharFrame().split("\n").slice(0, 3).join("\n");
  expect(head()).toContain("The test in this project fails");
  app.reload(app.current, [], undefined); await t.flush(); // /rewind 1: no turn left
  expect(head()).not.toContain("The test in this project fails"); expect(head()).toContain(app.current);
  app.reload(app.current, [{ role: "user", content: "first" }, { role: "assistant", content: "ok" }], "first"); await t.flush();
  expect(head()).toContain("first");
  app.stop(); await t.dispose();
});
