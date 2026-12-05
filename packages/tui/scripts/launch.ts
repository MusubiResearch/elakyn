// Records the launch: the needle stitches ELAKYN in, home fades up, you type, the thread opens and the spindle turns.
// bun scripts/launch.ts [still]  →  scripts/launch.json (frames) or scripts/shot-home.json (one still)
import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const still = process.argv[2] === "still", wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const t = await createTestRenderer({ width: 104, height: 30 });
const app = new App(t.renderer, { onSubmit() {} });
app.setStatus({ model: "kimi-k3.1 · opencode go", memory: 128, grants: 3 });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
const cells = async () => { await t.flush(); const f = t.captureSpans();
  return { cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0 }))) }; };
const frames: any[] = []; let rec = !still;
const loop = (async () => { while (rec) { frames.push(await cells()); await wait(60); } })();
app.home({ where: "main  ~/code/elakyn", version: "0.6", brief: ["Morning, Pablo. I tidied memory and the journal test passes now."], sessions: [1,2,3,4].map(i => ({ id: String(i), title: "x", age: "1h", turns: 2, thread: "main" })) });
if (still) { await wait(1800); await Bun.write("scripts/shot-home.json", JSON.stringify(await cells())); app.stop(); await t.dispose(); process.exit(0); }
await wait(2400);
for (const c of "Wire OpenCode in as your first spool") { await t.mockInput.typeText(c); await wait(25); }
await wait(300); t.mockInput.pressEnter(); app.say("you", "Wire OpenCode in as your first spool"); await wait(350);
const k = app.say("kin"); app.busy("thinking"); app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]); await wait(700); app.busy("writing");
for (const w of "On it. I'll brief **OpenCode** with what changed, run it headless, and harvest what it learns.".split(/(?<= )/)) { k.append(w); await wait(60); }
await wait(300); k.done(); app.busy(); await wait(900);
rec = false; await loop; await Bun.write("scripts/launch.json", JSON.stringify({ ms: 60, frames }));
app.stop(); await t.dispose(); process.exit(0);
