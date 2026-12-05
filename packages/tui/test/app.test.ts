import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
test("talk, stream, and answer the gate", async () => {
  const t = await createTestRenderer({ width: 110, height: 28 }); const said: string[] = [];
  const app = new App(t.renderer, { onSubmit: s => { said.push(s); app.say("you", s); } });
  app.setStatus({ model: "llama3.1", memory: 3, grants: 0 }); app.setAbilities([{ name: "edit files", state: "ok" }, { name: "web search", state: "idle" }]);
  await t.mockInput.typeText("hello kin"); t.mockInput.pressEnter(); await t.flush();
  expect(said).toEqual(["hello kin"]);
  const k = app.say("kin"); await t.flush(); expect(t.captureCharFrame()).toContain("●"); k.append("Hi "); k.append("**Pablo**."); await new Promise(r => setTimeout(r, 30)); k.done(); app.busy("writing"); await t.flush();
  let f = t.captureCharFrame(); expect(f).toContain("Hi Pablo."); expect(f).toContain("edit files"); expect(f).toContain("writing");
  const p = app.ask('{"t":"exec","cmd":"git push"}', "I need to run a command."); await t.flush();
  expect(t.captureCharFrame()).toContain("Allow once");
  await t.mockInput.typeText("x"); expect(said.length).toBe(1); // typing is held while she's waiting on you
  t.mockInput.pressArrow("right"); await t.flush(); t.mockInput.pressEnter(); expect(await p).toBe("always"); await new Promise(r => setTimeout(r, 5)); await t.flush();
  f = t.captureCharFrame(); expect(f).toContain("Always allowed"); expect(f).not.toContain("Needs your OK"); expect(f).not.toMatch(/› ?x/);
  app.busy(); app.stop(); await t.dispose();
});
