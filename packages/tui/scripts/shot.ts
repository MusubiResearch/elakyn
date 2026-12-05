// Renders a sample session off-screen and saves the cells as JSON (scripts/shot.py turns it into a PNG).
// Modes: preview (talk + work + tools + diff + plan + queue) · approve (gate card with the diff) · slash · mention · palette (models)
import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const mode = process.argv[2] ?? "preview", wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const t = await createTestRenderer({ width: 120, height: 40 });
const app = new App(t.renderer, { onSubmit() {}, files: () => ["packages/kin/src/journal.ts", "packages/kin/src/disk.ts", "packages/kin/src/gate.ts", "packages/tui/src/app.ts", "README.md", "02_design/10_bare-core-spec.md"] });
app.setCommands([{ name: "Skills", hint: "what she's learned and what waits on you", run() {} }, { name: "Grants", hint: "standing permissions", run() {} },
  { name: "Revoke all grants", hint: "she asks again for everything", run() {} }, { name: "Verify journal", hint: "check the hash chain", run() {} }]);
app.setSlash([{ name: "model", hint: "switch the model she thinks with", args: "[name]" }, { name: "new", hint: "start a separate thread", args: "<name>" },
  { name: "grants", hint: "standing permissions" }, { name: "revoke", hint: "she asks again for everything" }, { name: "skills", hint: "learned and waiting" },
  { name: "wrong", hint: "teach her what the right answer was", args: "<what>" }, { name: "plan", hint: "show or fold the plan" }, { name: "quit", hint: "journal check, then exit" }]);
app.setModels(["llama3.1 · local", "qwen3-coder · local", "claude-sonnet · api", "grok-4 · api"], "llama3.1 · local");
app.setStatus({ memory: 128, grants: 3, idle: "awake" });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
const before = `export function readJournal(path: string) {\n  const lines = readFileSync(path, "utf8").split("\\n");\n  return lines.map(l => JSON.parse(l));\n}`;
const after = `export function* readJournal(path: string) {\n  for (const line of lines(path)) {\n    const e = JSON.parse(line);\n    if (!verify(e)) throw new JournalTampered(e.seq);\n    yield e;\n  }\n}`;

if (mode === "preview" || mode === "slash" || mode === "mention" || mode === "palette") {
  app.say("you", "Refactor the journal reader in @packages/kin/src/journal.ts and push when tests pass.");
  const k = app.say("kin"); k.set("On it. **OpenCode** takes the refactor; I'll stream the reader through `verify()` so a bad line stops the read, not the app."); await wait(30); k.done();
  app.plan([{ text: "Read journal.ts and disk.ts", state: "done" }, { text: "Stream reader through verify()", state: "done" }, { text: "Run the 7 test suites", state: "active" }, { text: "Push to origin/main", state: "pending" }]);
  const w = app.work("OpenCode · refactor journal reader"); w.step("Read journal.ts and disk.ts");
  const r1 = w.tool("read", "packages/kin/src/journal.ts"); r1.output("48 lines"); r1.done(true);
  const r2 = w.tool("edit", "packages/kin/src/journal.ts"); r2.done(true, "+5 −3");
  w.step("Run 7 test suites");
  const r3 = w.tool("bash", "bun test"); r3.output("✓ smoke\n✓ gate\n✓ disk\n✓ boot\n✓ dream\n✓ reflect\n✓ chores"); r3.done(true, "7 pass");
  w.finish("2 files changed · 7 of 7 tests pass");
  app.diff("packages/kin/src/journal.ts", { before, after });
  if (mode === "preview") { const k2 = app.say("kin"); k2.set("Tests are green. Here's the change. I'll push once you OK it"); app.busy("writing"); (app as any).inflight = true; (app as any).queue.push("also bump the version to 0.3"); (app as any).paintQueue(); app.toast("Tidied memory: merged 2 old versions."); await wait(30); }
}
if (mode === "approve") {
  app.say("you", "Ship it.");
  app.ask("git push origin main", "I need to push to GitHub. That leaves your machine.", { diff: { path: "packages/kin/src/journal.ts", patch: { before, after } } }); app.busy("waiting on you");
}
app.say("kin", "Found 3 papers on self-adapting harnesses.", "research").done();
await t.flush();
if (mode === "slash") { await t.mockInput.typeText("/"); await wait(10); }
if (mode === "mention") { await t.mockInput.typeText("compare @kin/src/ga"); await wait(10); }
if (mode === "palette") { app.palette(); await wait(10); await t.mockInput.typeText("model"); await wait(10); }
await wait(700); for (let i = 0; i < 3; i++) { (app as any).frame = 6; await t.flush(); }
const f = t.captureSpans();
await Bun.write(`scripts/shot-${mode}${process.env.ELAKYN_THEME === "loom" ? "-loom" : ""}.json`, JSON.stringify({ cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0, i: (s.attributes & 4) ? 1 : 0 }))) }));
app.stop(); await t.dispose(); process.exit(0);
