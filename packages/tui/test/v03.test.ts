// v0.3: composer, menus, interrupt + queue, tool rows, diffs, plan strip, model picker, history search.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { App, mentionsIn } from "../src/app.ts"; import { parsePatch, makePatch, stats } from "../src/diff.ts"; import { fuzzy, rank } from "../src/fuzzy.ts";
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
async function setup(w = 110, h = 32) {
  const t = await createTestRenderer({ width: w, height: h }); const got: { text: string; th: string; m: string[] }[] = []; const hooks: any = { interrupts: 0, models: [] as string[] };
  const app = new App(t.renderer, { onSubmit: (text, th, m) => { got.push({ text, th, m }); return hooks.wait; }, onInterrupt: () => { hooks.interrupts++; hooks.release?.(); },
    onModel: m => hooks.models.push(m), files: () => ["packages/kin/src/journal.ts", "packages/kin/src/gate.ts", "README.md"] });
  app.setSlash([{ name: "grants", hint: "standing permissions" }, { name: "model", hint: "switch model", args: "[name]" }, { name: "new", hint: "new thread", args: "<name>" }]);
  return { t, app, got, hooks };
}

test("fuzzy and diff helpers", () => {
  expect(fuzzy("gr", "Grants")).toBeGreaterThan(fuzzy("gr", "Revoke all grants"));
  expect(rank("jrnl", ["README.md", "packages/kin/src/journal.ts"], x => x)).toEqual(["packages/kin/src/journal.ts"]);
  const p = makePatch("a\nb\nc\nd", "a\nB\nc\nd\ne"); const rows = parsePatch(p);
  expect(stats(rows)).toEqual({ add: 2, del: 1 });
  expect(rows.find(r => r.kind === "del")).toMatchObject({ text: "b", oldNo: 2 });
  expect(rows.find(r => r.kind === "add")).toMatchObject({ text: "B", newNo: 2 });
  expect(mentionsIn("look at @src/a.ts#2-9 and @README.md")).toEqual(["src/a.ts#2-9", "README.md"]);
});

test("multiline composer: ctrl+j and backslash add lines, enter sends, history walks with ↑/↓", async () => {
  const { t, app, got } = await setup();
  await t.mockInput.typeText("line one"); t.mockInput.pressKey("j", { ctrl: true }); await t.mockInput.typeText("line two\\"); t.mockInput.pressEnter(); await t.mockInput.typeText("three");
  await t.flush(); expect(app.composer.text).toBe("line one\nline two\nthree"); expect(t.captureCharFrame()).toContain("3 lines");
  t.mockInput.pressEnter(); await tick(); expect(got[0].text).toBe("line one\nline two\nthree"); expect(app.composer.text).toBe("");
  await t.mockInput.typeText("second"); t.mockInput.pressEnter(); await tick();
  await t.mockInput.typeText("draft"); t.mockInput.pressArrow("up"); expect(app.composer.text).toBe("second");
  t.mockInput.pressArrow("up"); expect(app.composer.text).toBe("line one\nline two\nthree");
  t.mockInput.pressArrow("down"); t.mockInput.pressArrow("down"); t.mockInput.pressArrow("down"); expect(app.composer.text).toBe("draft"); // draft is kept
  t.mockInput.pressEscape(); await tick(60); t.mockInput.pressEscape(); await tick(60); expect(app.composer.text).toBe(""); // esc esc clears
  t.mockInput.pressArrow("up"); expect(app.composer.text).toBe("draft"); // ...and the cleared draft is in history
  app.stop(); await t.dispose();
});

test("slash menu completes and runs; @ menu inserts a file and the mention reaches the handler", async () => {
  const { t, app, got } = await setup();
  await t.mockInput.typeText("/gr"); await t.flush();
  let f = t.captureCharFrame(); expect(f).toContain("/grants"); expect(f).toContain("standing permissions"); expect(f).toContain("tab complete");
  t.mockInput.pressEnter(); await tick(); expect(got.at(-1)!.text).toBe("/grants"); // no args: enter runs it
  await t.mockInput.typeText("/mo"); t.mockInput.pressTab(); await t.flush(); expect(app.composer.text).toBe("/model "); expect(app.composer.menuOpen).toBe(false);
  app.composer.text = "";
  await t.mockInput.typeText("check @jour"); await t.flush(); expect(t.captureCharFrame()).toContain("@packages/kin/src/journal.ts");
  t.mockInput.pressTab(); await t.mockInput.typeText("please"); expect(app.composer.text).toBe("check @packages/kin/src/journal.ts please");
  t.mockInput.pressEnter(); await tick(); expect(got.at(-1)!.m).toEqual(["packages/kin/src/journal.ts"]);
  await t.mockInput.typeText("/zzz"); expect(app.composer.menuOpen).toBe(false); // nothing matches: no menu
  await t.mockInput.typeText(" @gat"); expect(app.composer.menuOpen).toBe(true); t.mockInput.pressEscape(); await tick(60); expect(app.composer.menuOpen).toBe(false);
  app.stop(); await t.dispose();
});

test("esc stops a stream and keeps the words; enter while busy queues and sends after", async () => {
  const { t, app, got, hooks } = await setup();
  hooks.wait = new Promise<void>(r => hooks.release = r);
  await t.mockInput.typeText("write a poem"); t.mockInput.pressEnter(); await tick();
  const k = app.say("kin"); app.busy("writing"); k.append("Roses are "); await tick(30);
  await t.mockInput.typeText("and a haiku"); t.mockInput.pressEnter(); await tick(); await t.flush();
  expect(app.queued).toEqual(["and a haiku"]); expect(t.captureCharFrame()).toContain("queued and a haiku");
  t.mockInput.pressEscape(); await tick(60); k.append("red"); await tick(30); app.busy(); await t.flush();
  expect(hooks.interrupts).toBe(1); expect(k.stopped).toBe(true);
  const f = t.captureCharFrame(); expect(f).toContain("Roses are"); expect(f).not.toContain("red"); expect(f).toContain("stopped");
  hooks.wait = undefined; await tick(20);
  expect(got.map(g => g.text)).toEqual(["write a poem", "and a haiku"]); expect(app.queued).toEqual([]);
  app.stop(); await t.dispose();
});

test("tool rows fold, unfold with ctrl+o, and a failure stays open; diffs fold past 12 lines", async () => {
  const { t, app } = await setup(110, 60);
  const w = app.work("OpenCode · tests"); const a = w.tool("bash", "bun test"); a.output("pass one\npass two"); a.done(true, "2 pass");
  const b = app.tool("bash", "cargo build"); b.output("error[E0425]: cannot find value"); b.done(false); w.finish("done");
  await t.flush(); let f = t.captureCharFrame();
  expect(f).toContain("▸ bash"); expect(f).toContain("2 lines"); expect(f).not.toContain("pass one"); expect(f).toContain("error[E0425]");
  t.mockInput.pressKey("o", { ctrl: true }); await t.flush(); expect(t.captureCharFrame()).toContain("pass one");
  t.mockInput.pressKey("o", { ctrl: true }); await t.flush(); expect(t.captureCharFrame()).not.toContain("pass one");
  const before = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"), after = before.replace(/line (\d+)/g, "LINE $1");
  app.diff("big.txt", { before, after }); await t.flush(); f = t.captureCharFrame();
  expect(f).toContain("big.txt"); expect(f).toContain("+30"); expect(f).toContain("−30"); expect(f).toContain("48 more lines"); expect(f).not.toContain("LINE 29");
  t.mockInput.pressKey("o", { ctrl: true }); await t.flush(); f = t.captureCharFrame();
  expect(f).toContain("LINE 29"); expect(f).not.toContain("more lines");
  app.stop(); await t.dispose();
});

test("plan strip shows progress and folds with ctrl+t; the gate card can carry the diff", async () => {
  const { t, app } = await setup();
  app.plan([{ text: "Read files", state: "done" }, { text: "Run tests", state: "active" }, { text: "Push", state: "pending" }]); await t.flush();
  let f = t.captureCharFrame(); expect(f).toContain("Plan  1/3"); expect(f).toContain("Push");
  t.mockInput.pressKey("t", { ctrl: true }); await t.flush(); f = t.captureCharFrame(); expect(f).not.toContain("Push"); expect(f).toContain("ctrl+t show");
  app.plan(null); await t.flush(); expect(t.captureCharFrame()).not.toContain("Plan");
  const p = app.ask("write a.ts", "I need to edit a file.", { diff: { path: "a.ts", patch: "@@ -1,1 +1,1 @@\n-old\n+new" } }); await t.flush();
  f = t.captureCharFrame(); expect(f).toContain("a.ts"); expect(f).toContain("+ new"); expect(f).toContain("− old");
  t.mockInput.pressKey("d"); expect(await p).toBe("deny");
  app.stop(); await t.dispose();
});

test("models live in the palette; history search finds what you sent", async () => {
  const { t, app, hooks } = await setup();
  app.setModels(["llama3.1", "qwen3-coder"], "llama3.1");
  app.palette("model"); await tick(); await t.flush();
  let f = t.captureCharFrame(); expect(f).toContain("Model: llama3.1"); expect(f).toContain("current ✓");
  t.mockInput.pressArrow("down"); await tick(); t.mockInput.pressEnter(); await tick(); await t.flush();
  expect(hooks.models).toEqual(["qwen3-coder"]); expect(t.captureCharFrame()).toContain("qwen3-coder");
  await t.mockInput.typeText("deploy the docs"); t.mockInput.pressEnter(); await tick(); await t.mockInput.typeText("hello"); t.mockInput.pressEnter(); await tick();
  app.historySearch(); await tick(); await t.mockInput.typeText("dpl"); await t.flush();
  expect(t.captureCharFrame()).toContain("deploy the docs"); t.mockInput.pressEnter(); await tick(10);
  expect(app.composer.text).toBe("deploy the docs");
  app.stop(); await t.dispose();
});
