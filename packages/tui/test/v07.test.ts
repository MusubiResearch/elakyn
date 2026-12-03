// v0.7: the hidden key field for /connect. The key must never reach the composer, the transcript, or the screen.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test("secret field: typed and pasted keys show as dots, never land in the composer or on screen, esc cancels", async () => {
  const t = await createTestRenderer({ width: 110, height: 30 }); const said: string[] = [];
  const app = new App(t.renderer, { onSubmit: s => { said.push(s); } }); await t.flush();
  const p = app.secret("Connect Acme", "Paste your Acme API key.");
  await t.mockInput.typeText("sk-typed"); await t.mockInput.pasteBracketedText("-pasted-XYZW9876"); await tick(); await t.flush();
  const screen = t.captureCharFrame();
  expect(screen).toContain("Connect Acme"); expect(screen).toContain("••••"); expect(screen).not.toContain("sk-typed"); expect(screen).not.toContain("XYZW9876");
  t.mockInput.pressBackspace?.(); await tick(); t.mockInput.pressEnter(); const key = await p;
  expect(key).toBe("sk-typed-pasted-XYZW987"); expect(said).toEqual([]);                 // nothing was sent as chat
  await tick(); await t.flush(); expect(t.captureCharFrame()).not.toContain("Connect Acme");
  const q = app.secret("Again", "esc cancels"); await t.mockInput.typeText("abc"); t.mockInput.pressKey("ESCAPE"); await tick(90); expect(await q).toBeUndefined();
  await t.mockInput.typeText("hello"); t.mockInput.pressEnter(); await tick(); expect(said).toEqual(["hello"]);       // composer works again, no key residue
  app.stop(); t.renderer.destroy();
});

test("choose(): a picker over any list runs the picked item", async () => {
  const t = await createTestRenderer({ width: 100, height: 30 }); let ran = "";
  const app = new App(t.renderer, { onSubmit() {} }); await t.flush();
  app.choose("Connect a provider", [{ name: "Anthropic", hint: "ANTHROPIC_API_KEY", run: () => { ran = "anthropic"; } }, { name: "Ollama (local)", hint: "local · no key", run: () => { ran = "ollama"; } }]);
  await tick(); await t.mockInput.typeText("olla"); await tick(); await t.flush(); expect(t.captureCharFrame()).toContain("Ollama");
  t.mockInput.pressEnter(); await tick(); expect(ran).toBe("ollama"); app.stop(); t.renderer.destroy();
});
