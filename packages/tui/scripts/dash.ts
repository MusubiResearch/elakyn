// Stills for v0.6: home with recent sessions, a working thread with the compact spindle, and the dashboard.
import { createTestRenderer } from "@opentui/core/testing"; import { App } from "../src/app.ts";
const wait = (ms: number) => new Promise(r => setTimeout(r, ms)), which = process.argv[2] ?? "dash";
const t = await createTestRenderer({ width: 110, height: 30 }); const gates: (() => void)[] = [];
const app: App = new App(t.renderer, { onSubmit: (s, th) => { app.say("you", s, th); const r = app.say("kin", "", th); app.busy(th === "main" ? "writing" : "running tests", th);
  return new Promise<void>(res => gates.push(() => { r.done(); app.busy(undefined, th); res(); })); } });
app.setStatus({ model: "kimi-k3.1 · opencode go", memory: 128, grants: 3 });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
const cells = async () => { await t.flush(); const f = t.captureSpans();
  return { cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0 }))) }; };
if (which === "home") {
  app.home({ version: "0.6", brief: ["I'm awake. What are we working on?"], sessions: [
    { id: "1", title: "Wire OpenCode in as the first spool", age: "12m", turns: 6, thread: "main" }, { id: "2", title: "Launch screen polish", age: "2h", turns: 14, thread: "main" },
    { id: "3", title: "Journal hash-chain test keeps failing", age: "1d", turns: 3, thread: "tests" }, { id: "4", title: "README for the spool rack", age: "3d", turns: 5, thread: "docs" }] });
  await wait(1900);
} else {
  app.restore("main", [{ role: "user", content: "Refactor the gate so grants expire after 30 days" }, { role: "assistant", content: "Done. Grants now carry an `expires` stamp; the gate drops stale ones on wake. 4 files, tests pass." }], "Grant expiry");
  app.restore("docs", [{ role: "user", content: "Write the README for the spool rack" }, { role: "assistant", content: "Drafted README.md: what a spool is, the three preinstalled ones, and how to plug in your own." }], "Spool rack README");
  app.thread("main"); app.send("Wire OpenCode in as your first spool", "tests"); app.setTitle("tests", "OpenCode spool");
  app.send("Now add the expiry to the /grants list", "main"); await wait(60);
  (app as any).unread.add("docs"); (app as any).paintThreads();
  if (which === "dash") { app.openDash(); await wait(250); (app as any).dash.at = (app as any).dash.rows.indexOf("docs"); (app as any).paintDash(); }
  await wait(300);
}
await Bun.write(`scripts/shot-${which}.json`, JSON.stringify(await cells()));
for (const g of gates) g(); await wait(30); app.stop(); await t.dispose(); process.exit(0);
