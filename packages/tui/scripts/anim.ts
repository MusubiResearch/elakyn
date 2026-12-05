// Records the micro-animations as frames (scripts/anim.json); scripts/shot.py --gif anim turns them into a GIF.
// Sequence: you send → composer pulse + fade-in → Kin's dots, then a stream with a live caret and breathing gutter →
// tool rows land with a ✓ pop → plan bar fills smoothly → a toast slides in.
import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const t = await createTestRenderer({ width: 96, height: 26 });
const app = new App(t.renderer, { onSubmit() {} });
app.setStatus({ model: "kimi-k3.1 · opencode go", memory: 128, grants: 3 });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
const frames: any[] = []; let rec = true;
const grab = async () => { await t.flush(); const f = t.captureSpans();
  frames.push({ cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0 }))) }); };
const loop = (async () => { while (rec) { await grab(); await wait(60); } })();
await wait(300);
await t.mockInput.typeText("Tidy the journal reader and run the tests"); await wait(250); t.mockInput.pressEnter();
app.say("you", "Tidy the journal reader and run the tests"); await wait(500);
const k = app.say("kin"); app.busy("thinking"); await wait(700); app.busy("writing");
for (const w of "On it. I'll hand the edit to **OpenCode** and run the suites after.".split(/(?<= )/)) { k.append(w); await wait(70); }
await wait(400); k.done(); app.busy();
app.plan([{ text: "Edit journal.ts", state: "active" }, { text: "Run 7 test suites", state: "pending" }, { text: "Show you the diff", state: "pending" }]);
const job = app.work("OpenCode · tidy journal reader"); job.step("Edit journal.ts");
const a = job.tool("edit", "packages/kin/src/journal.ts"); await wait(700); a.done(true, "+5 −3");
app.plan([{ text: "Edit journal.ts", state: "done" }, { text: "Run 7 test suites", state: "active" }, { text: "Show you the diff", state: "pending" }]);
job.step("Run 7 test suites"); const b = job.tool("bash", "bun test"); await wait(900); b.done(true, "7 pass");
app.plan([{ text: "Edit journal.ts", state: "done" }, { text: "Run 7 test suites", state: "done" }, { text: "Show you the diff", state: "done" }]);
job.finish("2 files · 7 of 7 pass"); await wait(500);
app.toast("Tidied memory: merged 2 old versions.", 2000); await wait(1400);
rec = false; await loop;
await Bun.write("scripts/anim.json", JSON.stringify({ ms: 60, frames }));
app.stop(); await t.dispose(); process.exit(0);
