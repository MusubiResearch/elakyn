// /mcp: a read-only popup of the MCP servers Kin knows, their tools, and the route a call takes. MCP servers aren't
// agents, so they stay out of the sidebar; here each one shows its state, a fix when it's down, its tools, and how a
// call reaches it (Kin's own MCP client, her fence, her Gate), worded by body.ts from the code that runs it.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { App, type McpView } from "../src/app.ts";
import { Body } from "../src/body.ts"; import { SLASH } from "../src/commands.ts";
import { DevCore, Gate } from "../../kin/src/index.ts";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const ROUTE = "via Kin · fenced (bwrap) · no network · through the Gate";
const view = (): McpView => ({ source: "~/.elakyn/mcp.json", note: "Kin starts and calls each one herself; none come through Hermes Agent or OpenCode.",
  rows: [
    { id: "mcp:github", name: "github", state: "up", route: ROUTE, command: "npx",
      tools: [{ name: "list_issues", about: "List issues in a repository" }, { name: "create_issue", about: "Open an issue" }, { name: "get_file", about: "Read a file\x1b[31m" }] },
    { id: "mcp:figma", name: "figma", state: "down", why: "figma stopped (exit 1)", fix: "Run /sandbox workspace to start it again, or restart Elakyn.",
      route: "via Kin · fenced (bwrap) when it runs · network via Kin's checkpoint (locked) · through the Gate", tools: [] },
  ],
  elsewhere: [{ agent: "Hermes Agent", names: ["linear"] }] });

test("/mcp opens a popup with each server, its state, tools and route; enter lists its tools; esc closes", async () => {
  const t = await createTestRenderer({ width: 124, height: 36 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setMcp(view());
  expect(app.openMcp()).toBe(true); await t.flush(); expect(app.mcpOpen).toBe(true);
  let f = t.captureCharFrame();
  expect(f).toContain("MCP servers"); expect(f).toContain("from ~/.elakyn/mcp.json · read-only");
  expect(f).toContain("github"); expect(f).toContain("up  ·  3 tools"); expect(f).toContain(ROUTE);
  expect(f).toContain("figma"); expect(f).toContain("down"); expect(f).toContain("figma stopped (exit 1) · Run /sandbox workspace");
  expect(f).toContain("network via Kin's checkpoint (locked)");
  expect(f).toContain("none come through Hermes Agent or OpenCode");
  expect(f).toContain("Hermes Agent's own config lists linear. Kin doesn't use those.");
  expect(f).not.toContain("list_issues"); // folded until you open it
  t.mockInput.pressEnter(); await wait(20); await t.flush(); f = t.captureCharFrame();
  expect(f).toContain("list_issues"); expect(f).toContain("List issues in a repository"); expect(f).toContain("create_issue");
  expect(f).toContain("runs npx (its arguments and env stay hidden)"); expect(f).not.toContain("\x1b");
  // read-only: typing reaches nothing, and the composer stays empty
  await t.mockInput.typeText("rm"); await t.flush(); expect(app.mcpOpen).toBe(true);
  t.mockInput.pressEscape(); await wait(80); await t.flush();
  expect(app.mcpOpen).toBe(false); f = t.captureCharFrame(); expect(f).not.toContain("MCP servers"); expect(f).not.toContain("rm");
  app.stop(); await t.dispose();
});

test("a call in flight shows as calling <tool> in /mcp, never in the agents sidebar", async () => {
  const t = await createTestRenderer({ width: 124, height: 36 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setAgents([{ id: "hermes", name: "Hermes Agent", state: "up" }]); app.setMcp(view());
  const s = app.agentStep("mcp:github", { label: "github list issues", tool: "github_list_issues", thread: "main" });
  app.openMcp(); await t.flush(); const f = t.captureCharFrame();
  expect(f).toContain("calling list_issues · main");
  const sidebar = f.split("\n").map(l => l.slice(0, Math.max(0, l.indexOf("│")))).join("\n"); expect(sidebar).not.toContain("github");
  s.done(true, "", ""); await t.flush(); expect(t.captureCharFrame()).not.toContain("calling list_issues");
  app.closeMcp(); app.stop(); await t.dispose();
});

test("a Gate question closes /mcp first", async () => {
  const t = await createTestRenderer({ width: 124, height: 36 });
  const app = new App(t.renderer, { onSubmit: () => {} }); app.setMcp(view()); app.openMcp(); await t.flush();
  const p = app.ask("run npm publish", "I'd like to run a command."); await t.flush();
  expect(app.mcpOpen).toBe(false); expect(t.captureCharFrame()).toContain("Needs your OK");
  t.mockInput.pressKey("d"); expect(await p).toBe("deny"); app.stop(); await t.dispose();
});

test("Body.mcp reads ~/.elakyn/mcp.json and the registry: routes from the code, never env values or args", async () => {
  const home = mkdtempSync(join(tmpdir(), "kin-mcp-home-")), you = mkdtempSync(join(tmpdir(), "kin-mcp-you-"));
  const secret = "ghp_" + "abcdefghijklmnopqrstuvwxyz0123456789"; // split so scanners stay quiet
  writeFileSync(join(home, "mcp.json"), JSON.stringify({ servers: {
    github: { command: "/usr/local/bin/npx", args: ["-y", "gh-mcp", "--token", secret], env: { GITHUB_TOKEN: secret } },
    figma: { command: "figma-mcp", network: "locked", allow: ["api.figma.com"] },
  } }));
  mkdirSync(join(you, ".hermes"), { recursive: true }); writeFileSync(join(you, ".hermes", "config.yaml"), `mcp_servers:\n  linear:\n    command: linear-mcp\n    env:\n      KEY: ${secret}\n`);
  const core = new DevCore("/tmp"), gate = new Gate(core, { async ask() { return "once"; } });
  const b = new Body({ core: core as any, gate, cwd: "/tmp", home, userHome: you, sandbox: () => "workspace", unsafe: false, env: { PATH: "/nonexistent" } });
  let v = b.mcp(); const all = () => JSON.stringify(v);
  expect(v.rows.map(r => r.name)).toEqual(["github", "figma"]); expect(v.rows.every(r => r.state === "not started")).toBe(true);
  expect(v.rows[0].route).toMatch(/^via Kin · .* · no network · through the Gate$/);
  expect(v.rows[1].route).toContain("network via Kin's checkpoint (locked)");
  expect(v.rows[0].command).toBe("npx"); expect(v.rows[0].fix).toContain("first time you ask");
  expect(v.elsewhere).toEqual([{ agent: "Hermes Agent", names: ["linear"] }]);
  expect(all()).not.toContain(secret); expect(all()).not.toContain("--token"); expect(all()).not.toContain("GITHUB_TOKEN"); expect(all()).not.toContain("api.figma.com");
  // as the registry reports them once started: one up in bwrap with its tools, one that stopped
  (b as any).lastParts = [
    { id: "hermes", up: true, why: "ok", fenced: true, fence: { backend: "bwrap", mode: "workspace" }, tools: ["terminal"] },
    { id: "mcp:github", up: true, why: "MCP github 1.0", fenced: true, fence: { backend: "bwrap", mode: "workspace" }, tools: ["github_list_issues", "github_get_file"] },
    { id: "mcp:figma", up: false, why: `figma stopped (exit 1) ${secret}`, fenced: false, tools: [] },
  ];
  (b as any).registry = { tools: () => [{ name: "github_list_issues", description: "[github] List issues\nmore", capability: "other", parameters: {} }] };
  v = b.mcp();
  expect(v.rows[0].tools[0].about).toBe("List issues");
  expect(v.rows[0]).toMatchObject({ state: "up", route: "via Kin · fenced (bwrap) · no network · through the Gate", tools: [{ name: "list_issues" }, { name: "get_file" }] });
  expect(v.rows[1].state).toBe("down"); expect(v.rows[1].why).toContain("figma stopped (exit 1)"); expect(v.rows[1].fix).toBeTruthy();
  expect(all()).not.toContain(secret);
  // the agents sidebar never lists them
  expect(b.agents().map(a => a.id)).toEqual(["hermes"]);
});

test("a broken mcp.json is reported without echoing what's in it", () => {
  const home = mkdtempSync(join(tmpdir(), "kin-mcp-bad-")), secret = "sk-" + "proj-abcdefghijklmnopqrstuvwx0123";
  writeFileSync(join(home, "mcp.json"), `{ "servers": { "x": { "command": "a", "env": { "K": "${secret}" } }, }`);
  const core = new DevCore("/tmp"), gate = new Gate(core, { async ask() { return "once"; } });
  const v = new Body({ core: core as any, gate, cwd: "/tmp", home, userHome: home, sandbox: () => "workspace", unsafe: false }).mcp();
  expect(v.rows).toEqual([]); expect(v.error).toContain("mcp.json has a mistake"); expect(v.error).not.toContain(secret); expect(v.error).not.toContain("sk-");
});

test("/mcp is in the slash list and the palette, and wired in the app", () => {
  expect(SLASH.map(s => s.name)).toContain("mcp");
  const src = readFileSync(resolve(import.meta.dir, "../src/tui.ts"), "utf8");
  expect(src).toContain('cmd === "/mcp"'); expect(src).toContain('name: "MCP servers"');
});
