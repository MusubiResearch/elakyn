// The README's stills. Each one drives the real App off-screen (OpenTUI's test renderer) the way src/tui.ts and
// src/body.ts do, with generic sample content, and saves the cells as JSON; scripts/shot.py turns them into PNGs.
//   bun scripts/readme.ts <hero|home|dash|rewind|status|accounts>   ->  scripts/shot-<name>.json
//   scripts/readme-shots.sh                                 ->  all of them, rendered into docs/img/
// What each still uses, so it stays true to the app:
//   hero    say / tool rows (labels and summaries as body.ts's toolLabel/toolSummary make them) / ask() with a diff,
//           which is the Gate's card for an edit that needs your OK (AGENTS.md "decides what runs on its own")
//   home    home() with the version tui.ts passes (SHORT from src/version.ts)
//   dash    openDash() over threads that need you, work, finished and idle
//   rewind  the note tui.ts's /rewind prints with no argument (same wording, same `ago` from kin)
//   accounts openAccounts() over the agents kin knows (KNOWN_AGENTS: the same System default and route lines)
//   status  statusCard() with rows from kin's real abilities() (a stubbed registry and brain stand in for live
//           organs) and a "Built on" section written the way credits.ts's builtOn() writes it
import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync } from "node:fs";
import { App } from "../src/app.ts";
import { SHORT } from "../src/version.ts";
import { abilities } from "../../kin/src/status.ts";
import { elakynInfo } from "../../kin/src/credits.ts";
import { ago } from "../../kin/src/sessions.ts";
import { KNOWN_AGENTS } from "../../kin/src/auth/agents.ts";

const which = process.argv[2] ?? "hero", wait = (ms: number) => new Promise(r => setTimeout(r, ms));
// a generic home and project, so no real name or path shows (the dashboard prints the working folder)
const HOME = "/tmp/elakyn-shots/home/you", PROJECT = `${HOME}/code/acme-api`;
mkdirSync(PROJECT, { recursive: true }); process.env.HOME = HOME; process.chdir(PROJECT);

const size: Record<string, [number, number]> = { hero: [120, 43], home: [110, 30], dash: [110, 30], rewind: [110, 28], status: [136, 36], accounts: [136, 30] };
const [W, H] = size[which] ?? [120, 40];
const t = await createTestRenderer({ width: W, height: H });
const gates: (() => void)[] = [];
const app: App = new App(t.renderer, { files: () => [], onSubmit: (s, th) => {
  // a turn that keeps working until the shot is taken (as a model call would)
  app.say("you", s, th); const r = app.say("kin", "", th); app.busy(th === "main" ? "writing" : "run npm test", th);
  return new Promise<void>(res => gates.push(() => { r.done(); app.busy(undefined, th); res(); })); } });
app.setStatus({ model: "anthropic/claude-sonnet-4-5", memory: 128, grants: 3 });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
// the sidebar's agents, as tui.ts's setAgents(body.agents()) lists them: both up and fenced (sample values)
app.setAgents([{ id: "hermes", name: "Hermes Agent", state: "up", fence: "bwrap" }, { id: "opencode", name: "OpenCode", state: "up", fence: "bwrap" }]);
const cells = async () => { await t.flush(); const f = t.captureSpans();
  return { cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0 }))) }; };

if (which === "home") {
  app.home({ where: "main  ~/code/acme-api", version: SHORT, brief: ["I'm awake. What are we working on?"], sessions: [
    { id: "1", title: "Retry flaky uploads", age: "12m", turns: 6, thread: "main" }, { id: "2", title: "Move tests to vitest", age: "2h", turns: 9, thread: "main" },
    { id: "3", title: "Rate limiter review", age: "1d", turns: 3, thread: "review" }, { id: "4", title: "API docs", age: "3d", turns: 5, thread: "docs" }] });
  await wait(2000);
}

if (which === "hero") {
  const said = "Our tests moved to vitest. Run them, then fix AGENTS.md so other agents use the right command.";
  app.setTitle("main", "Our tests moved to vitest");
  app.say("you", said);
  app.say("kin", "I'll check how the tests run now, then fix the instructions.").done();
  const a1 = app.agentStep("opencode", { label: "search jest", tool: "search" }); a1.done(true, "2 matches", "fenced (bwrap)", 200);
  const s1 = app.tool("search", "jest"); s1.output("AGENTS.md:14: Run `npx jest` before you commit.\npackage.json:9: \"test\": \"vitest run\""); s1.via("via OpenCode, fenced (bwrap), 0.2s · journal #311"); s1.done(true, "2 matches");
  const a2 = app.agentStep("hermes", { label: "read package.json", tool: "read_file" }); a2.done(true, "", "fenced (bwrap)", 100);
  const s2 = app.tool("read", "package.json"); s2.output(Array.from({ length: 38 }, (_, i) => `line ${i + 1}`).join("\n")); s2.via("via Hermes Agent, fenced (bwrap), 0.1s · journal #312"); s2.done(true, "");
  // running a command asks first; this one was allowed once, so its card has settled to a line
  // (a row appears when the call starts, then the Gate asks under it: body.ts's onTool runs before the call)
  const s3 = app.tool("run", "npm test"); const a3 = app.agentStep("hermes", { label: "run npm test", tool: "terminal" });
  const ok = app.ask("run npm test", "I'd like to run npm test. It runs a command, fenced by the workspace sandbox."); await wait(20); (app as any).answer("once"); await ok; s3.output("✓ src/http/client.test.ts (12 tests)\n✓ src/http/retry.test.ts (9 tests)\n✓ src/routes/users.test.ts (21 tests)\n\nTest Files  3 passed (3)\n     Tests  42 passed (42)"); s3.via("via Hermes Agent, fenced (bwrap), 3.8s · journal #315"); s3.done(true, "exit 0"); a3.done(true, "exit 0", "fenced (bwrap)", 3800);
  app.say("kin", "All **42** tests pass under vitest. `AGENTS.md` still tells agents to run `npx jest`, so here's the fix.").done();
  app.tool("edit", "AGENTS.md"); app.busy("edit AGENTS.md");
  const before = "## Before you commit\n\nRun `npx jest` before you commit.\nKeep the coverage above 80%.\nNever edit generated files in src/gen/.";
  const after = "## Before you commit\n\nRun `npm test` (vitest) before you commit.\nFor one file: `npx vitest run src/http`.\nKeep the coverage above 80%.\nNever edit generated files in src/gen/.";
  void app.ask("change AGENTS.md", "I'd like to change AGENTS.md. That file decides what runs on its own (hooks, tools, configs), so I'm asking first.",
    { diff: { path: "AGENTS.md", patch: { before, after } } });
  await wait(900);
}

if (which === "dash") {
  app.restore("main", [{ role: "user", content: "Add retries with backoff to the upload client" }, { role: "assistant", content: "Done. Uploads retry 3 times with jittered backoff on 429 and 5xx; 4xx fails at once. 2 files changed, tests pass." }], "Retry flaky uploads");
  app.restore("docs", [{ role: "user", content: "Write the API reference for the /users routes" }, { role: "assistant", content: "Drafted docs/api/users.md: every route, its parameters, an example request and response, and the errors it returns." }], "Users API reference");
  app.restore("review", [{ role: "user", content: "Review the rate limiter PR" }, { role: "assistant", content: "Two notes: the window resets on restart, and the limit isn't per key. Both are small fixes." }], "Rate limiter review");
  app.thread("deps"); app.setTitle("deps", "Bump the test runner");
  app.say("you", "Bump vitest to the latest minor and run the suite", "deps");
  void app.ask("run npm install vitest@latest", "I'd like to run npm install vitest@latest. It runs a command, fenced by the workspace sandbox.");
  app.thread("main"); app.send("Now log each retry at debug level", "main");
  app.send("Run the integration tests", "tests"); app.setTitle("tests", "Integration tests");
  await wait(60);
  const m = 60_000, now = Date.now(); for (const [n, a] of [["deps", 0], ["tests", 2 * m], ["main", 5 * m], ["docs", 12 * m], ["review", 70 * m]] as const) (app as any).updated.set(n, now - a);
  (app as any).unread.add("docs"); (app as any).unread.add("review"); (app as any).unread.delete("review"); (app as any).paintThreads();
  app.openDash(); await wait(250); (app as any).dash.at = (app as any).dash.rows.indexOf("docs"); (app as any).paintDash();
  await wait(300);
}

if (which === "rewind") {
  const min = 60_000, now = Date.now();
  const turns = [ // what rewind.turns() keeps for each turn: when, and the first 120 characters of what you said
    { turn: 0, at: now - 52 * min, said: "Add retries with backoff to the upload client" },
    { turn: 1, at: now - 41 * min, said: "Retry on 429 too, and respect Retry-After" },
    { turn: 2, at: now - 23 * min, said: "Log each retry at debug level" },
    { turn: 3, at: now - 6 * min, said: "Rename RetryPolicy to Backoff everywhere" }];
  app.restore("main", [{ role: "user", content: "Add retries with backoff to the upload client" }, { role: "assistant", content: "Done. Uploads retry 3 times with jittered backoff on 429 and 5xx. Tests pass." },
    { role: "user", content: "Rename RetryPolicy to Backoff everywhere" }, { role: "assistant", content: "Renamed it in 7 files and updated the imports. Tests pass." }], "Retry flaky uploads");
  app.say("you", "/rewind");
  // the exact note src/tui.ts's rewindCmd() shows for /rewind with no argument
  app.say("note", ["Rewind to before a turn: /rewind <n>. Files and talk go back together; /rewind undo puts them back.",
    ...turns.slice(-10).map(x => `  ${x.turn + 1}  ${ago(x.at)}  ${x.said}`)].join("\n"));
  await wait(500);
}

if (which === "status") {
  app.setTitle("main", "Retry flaky uploads");
  // after /status the sidebar reads body.summary(): web search is on (Tavily) in this sample, so its dot is ok
  app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "ok" }]);
  // both agents have worked this launch, so their dots are the green "idle" ● (as after a few turns)
  for (const id of ["hermes", "opencode"]) app.agentStep(id, { label: "search retry", tool: "search" }).done(true, "", "fenced (bwrap)", 150);
  app.say("you", "/status");
  // kin's own abilities(), fed a brain that answers and a registry whose parts are up and fenced
  const registry: any = { route: (c: string) => ["edit", "search", "shell", "web"].includes(c) ? [{ id: "hermes" }] : [],
    tools: (c: string) => c === "web" ? [{ name: "web_search" }] : [{ name: c }], health: async () => ({ hermes: { ok: true, fenced: true } }), weaker: () => [] };
  const brain: any = { source: "byok", model: "claude-sonnet-4-5", provider: "anthropic", base: "https://api.anthropic.com/v1",
    ping: async () => ({ reached: true, status: 200, models: ["claude-sonnet-4-5"] }) };
  const rows = await abilities({ brain: () => brain, allow: async () => true, registry, sandbox: { mode: "workspace", detected: { backend: "bwrap", detail: "bubblewrap" } },
    web: { choice: { provider: "tavily" }, keySaved: true }, memory: { count: () => 128, verifyJournal: () => true }, trust: { state: "always", at: "2026-12-01T10:00:00Z" }, where: "app" });
  const e = elakynInfo();
  // "Built on", line for line as builtOn() writes it (versions and paths here are sample values)
  const parts = [
    { title: "Hermes Agent", state: "ok" as const, lines: ["MIT · source @ 4c1e9a7b (main), editable install", "https://github.com/NousResearch/hermes-agent", "gives me: edit files, search the project, run commands, web search", "running, fenced (bubblewrap, workspace)"] },
    { title: "OpenCode", state: "ok" as const, lines: ["MIT (its package.json (opencode-ai))", "1.19.6 at /usr/local/bin/opencode", "wired as an organ, running"] },
    { title: "bubblewrap", state: "ok" as const, lines: ["0.9.0 · LGPL-2.0-or-later · the fence my tools run in", "licence /usr/share/doc/bubblewrap/copyright"] },
    { title: "ELAKYN", state: "ok" as const, lines: [`${e.version ?? "?"} · ${e.license ?? "licence not found"} · credits: NOTICE`, "https://github.com/MusubiResearch/elakyn/blob/main/NOTICE"] }];
  app.statusCard("What I can do", rows, { parts, footer: ["/status details lists the tools behind each ability."] });
  await wait(500);
}

if (which === "accounts") {
  app.setTitle("main", "Retry flaky uploads");
  app.say("you", "/accounts");
  const named: Record<string, { name: string; provider: string; hint: string; host: string }[]> = {
    kin: [{ name: "work", provider: "Anthropic", hint: "…7Qf2", host: "api.anthropic.com" }],
    hermes: [{ name: "openrouter", provider: "OpenRouter", hint: "…a91c", host: "openrouter.ai" }], opencode: [] };
  app.setAccounts({ store: "your system keychain", agents: KNOWN_AGENTS.map(a => ({ id: a.id, name: a.name, system: a.system, route: a.route,
    active: a.id === "hermes" ? "openrouter" : "system", accounts: named[a.id] ?? [] })) });
  app.openAccounts(); await wait(500);
}

for (let i = 0; i < 3; i++) { (app as any).frame = 6; await t.flush(); }
await Bun.write(new URL(`./shot-${which}.json`, import.meta.url), JSON.stringify(await cells()));
for (const g of gates) g(); await wait(30); app.stop(); await t.dispose(); process.exit(0);
