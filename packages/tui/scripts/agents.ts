// Stills for the agents sidebar and the read-only agent view. Drives the real App off-screen (OpenTUI's test renderer)
// the way tui.ts does: setAgents with rows as body.ts's agents() makes them, agentStep per step as the registry's watch
// events report them, and labels/summaries/provenance worded as toolLabel, toolSummary and stepVia word them.
// The /mcp popup's rows come from a real Body.mcp() over a scratch mcp.json and the parts the registry reports.
//   bun scripts/agents.ts <side|view|mcp|accounts>   ->  scripts/shot-agents-<…>.json   (python3 scripts/shot.py agents-side)
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/app.ts";
import { Body } from "../src/body.ts";
import { DevCore, Gate } from "../../kin/src/index.ts";
import { mkdirSync, writeFileSync } from "node:fs"; import { join } from "node:path";

const which = process.argv[2] ?? "side", wait = (ms: number) => new Promise(r => setTimeout(r, ms));
process.env.HOME = "/tmp/elakyn-shots/home/you";
const t = await createTestRenderer({ width: 124, height: 34 });
const gates: (() => void)[] = [];
const app: App = new App(t.renderer, { files: () => [], onSubmit: (s, th) => {
  app.say("you", s, th); return new Promise<void>(res => gates.push(() => { app.busy(undefined, th); res(); })); } });
app.setStatus({ model: "anthropic/claude-sonnet-4-5", memory: 128, grants: 3 });
app.setAbilities([{ name: "edit files", state: "ok" }, { name: "search", state: "ok" }, { name: "run commands", state: "ok" }, { name: "web search", state: "idle" }]);
app.setAgents([
  { id: "hermes", name: "Hermes Agent", state: "up", fence: "fenced (bwrap)" },
  { id: "opencode", name: "OpenCode", state: "up", fence: "fenced (bwrap, read-only)" },
]);
const cells = async () => { await t.flush(); const f = t.captureSpans();
  return { cols: f.cols, rows: f.rows, lines: f.lines.map(l => l.spans.map(s => ({ t: s.text, fg: [s.fg.r, s.fg.g, s.fg.b], bg: [s.bg.r, s.bg.g, s.bg.b], b: (s.attributes & 1) ? 1 : 0 }))) }; };

app.thread("main"); app.setTitle("main", "Our tests moved to vitest");
app.send("Our tests moved to vitest. Run them, then fix AGENTS.md.", "main"); await wait(30);
app.thread("docs"); app.thread("main");
app.say("kin", "I'll find what still says jest, then run the suite.").done();
// finished steps, each with the row and the agent's log filled the same way
const step = (id: string, label: string, detail: string, out: string, summary: string, via: string, thread = "main") => { const ms = Math.round(Number(via.match(/([\d.]+)s ·/)![1]) * 1000);
  const r = app.tool(label, detail, thread); r.output(out); r.via(via); r.done(true, summary);
  const a = app.agentStep(id, { label, detail, thread }); a.output(out); a.done(true, summary, via, ms); };
step("opencode", "search", "jest", "AGENTS.md:14: Run `npx jest` before you commit.\npackage.json:9: \"test\": \"vitest run\"", "2 matches", "via OpenCode, fenced (bwrap, read-only), 0.2s · journal #311");
step("hermes", "read", "package.json", "{\n  \"name\": \"acme-api\",\n  \"scripts\": { \"test\": \"vitest run\" }\n}", "", "via Hermes Agent, fenced (bwrap), 0.1s · journal #312");
step("hermes", "run", "npx vitest --version", "vitest/2.1.8 linux-x64 node-v22.12.0", "exit 0", "via Hermes Agent, fenced (bwrap), 1.4s · journal #314");
// now one working: Hermes runs the suite in main
const live = app.tool("run", "npm test"); app.busy("run npm test", "main");
const running = app.agentStep("hermes", { label: "run", detail: "npm test", thread: "main" });
// a github MCP call in flight, as the registry's watch events report it (it shows in /mcp, never in the sidebar)
const gh = app.agentStep("mcp:github", { label: "github list issues", tool: "github_list_issues", thread: "main" });
if (which === "mcp") {
  const home = "/tmp/elakyn-shots/home/you/.elakyn"; mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "mcp.json"), JSON.stringify({ servers: { github: { command: "npx", args: ["-y", "github-mcp"] }, figma: { command: "figma-mcp", network: "locked", allow: ["api.figma.com"] }, notes: { command: "notes-mcp" } } }));
  const core = new DevCore("/tmp"), body = new Body({ core: core as any, gate: new Gate(core, { async ask() { return "once"; } }), cwd: "/tmp", home, userHome: "/tmp/elakyn-shots/home/you", sandbox: () => "workspace", unsafe: false });
  const bw = { backend: "bwrap", mode: "workspace" };
  (body as any).lastParts = [ // as OrganRegistry.parts() reports them once started
    { id: "mcp:github", up: true, why: "MCP github 1.4.0", fenced: true, fence: bw, tools: ["github_list_issues", "github_get_issue", "github_create_issue", "github_search_code", "github_get_file"] },
    { id: "mcp:figma", up: false, why: "figma stopped (exit 1)", fenced: true, tools: [] }];
  const about: Record<string, string> = { github_list_issues: "List issues in a repository", github_get_issue: "Get one issue with its comments", github_create_issue: "Open a new issue",
    github_search_code: "Search code across repositories", github_get_file: "Read a file at a ref" };
  (body as any).registry = { tools: () => Object.entries(about).map(([name, d]) => ({ name, description: `[github] ${d}`, capability: "other", parameters: {} })) };
  app.setMcp(body.mcp()); app.openMcp(); await t.flush();
  t.mockInput.pressEnter(); await wait(30); // open github's tools
}
if (which === "accounts") {
  // a real account store in a scratch home (owner-only file keyring), with fake keys; the popup shows only their last four
  const { Accounts, FileKeyring } = await import("../../kin/src/index.ts"); const { accountsView, spoolAgents } = await import("../src/cli/accounts.ts");
  const home = "/tmp/elakyn-shots/home/you/.elakyn-accounts"; mkdirSync(home, { recursive: true, mode: 0o700 });
  const acc = new Accounts({ home, keyring: new FileKeyring(join(home, "credentials.json")), env: {}, agents: spoolAgents() });
  const fake = (p: string, tail: string) => p + "x".repeat(28) + tail; // not real keys
  acc.agents.add("kin", "anthropic", fake("sk-" + "ant-", "9f2c"), "work");
  acc.agents.add("hermes", "openrouter", fake("sk-" + "or-", "71ab"), "openrouter"); acc.agents.add("hermes", "anthropic", fake("sk-" + "ant-", "c04e"), "team");
  acc.agents.use("kin", "system"); acc.agents.use("hermes", "openrouter");
  acc.agents.add("opencode", "opencode", fake("zen-", "5d1e"), "zen");
  app.setAgents([
    { id: "hermes", name: "Hermes Agent", state: "up", fence: "fenced (bwrap)" },
    { id: "opencode", name: "OpenCode", state: "up", fence: "fenced (bwrap, read-only)" },
    { id: "helpers", name: "Hermes helpers", state: "up", fence: "fenced (bwrap)", account: "openrouter" },
  ]);
  app.setAccounts(accountsView(acc)); app.openAccounts(); await t.flush();
  t.mockInput.pressArrow("down"); t.mockInput.pressArrow("down"); t.mockInput.pressArrow("down"); await wait(30); // move onto Hermes's active account
}
if (which === "view") {
  await wait(1200); // let the timer tick
  app.openAgent("hermes");
}
await wait(400);
await Bun.write(`scripts/shot-agents-${which}.json`, JSON.stringify(await cells()));
running.done(true, "exit 0", ""); gh.done(true, "", ""); live.done(true, "exit 0");
for (const g of gates) g(); await wait(30); app.stop(); await t.dispose(); process.exit(0);
