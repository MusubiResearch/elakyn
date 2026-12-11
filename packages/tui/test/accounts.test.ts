// /accounts and `elakyn accounts`: every agent's accounts, the active one marked, a switch is one enter, keys only ever
// shown as their last four characters with the host they're bound to; spool add offers an account after it installs.
import { test, expect } from "bun:test"; import { createTestRenderer } from "@opentui/core/testing";
import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { App } from "../src/app.ts"; import { SLASH } from "../src/commands.ts";
import { accountsView, accountsCommand, accountLines, offerAccount, spoolAgents } from "../src/cli/accounts.ts";
import { Accounts, FileKeyring, Catalog, SYSTEM } from "../../kin/src/index.ts";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const KA = "sk-" + "ant-" + "a".repeat(30) + "9f2c", KO = "sk-" + "or-" + "o".repeat(30) + "71ab"; // fake, split for scanners
const store = () => { const home = mkdtempSync(join(tmpdir(), "elakyn-acc-")); return { home, a: new Accounts({ home, keyring: new FileKeyring(join(home, "credentials.json")), env: {}, catalog: new Catalog(), agents: spoolAgents() }) }; };
const quiet = async <T>(f: () => Promise<T>) => { const lines: string[] = []; const log = console.log, err = console.error; console.log = (...x: any[]) => lines.push(x.join(" ")); console.error = console.log;
  try { return { r: await f(), out: lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "") }; } finally { console.log = log; console.error = err; } };

test("/accounts lists agents → accounts with the active one marked; enter switches; only masked keys and hosts show", async () => {
  const { a } = store(); a.agents.add("hermes", "openrouter", KO, "personal"); a.agents.add("hermes", "anthropic", KA, "team"); a.agents.use("hermes", "personal");
  expect(SLASH.some(s => s.name === "accounts" && !s.args)).toBe(true);
  const t = await createTestRenderer({ width: 124, height: 34 }); const used: [string, string][] = [];
  const app = new App(t.renderer, { onSubmit: () => {}, onAccountUse: (ag, acc) => { used.push([ag, acc]); a.agents.use(ag, acc); app.setAccounts(accountsView(a)); } });
  app.setAccounts(accountsView(a)); app.openAccounts(); await t.flush();
  let f = t.captureCharFrame();
  for (const x of ["Accounts", "Kin's brain", "Hermes Agent", "OpenCode", "System default", "personal", "team", "OpenRouter", "openrouter.ai", "api.anthropic.com", "••••71ab", "••••9f2c", "enter use"]) expect(f).toContain(x);
  expect(f).not.toContain(KO.slice(0, 16)); expect(f).not.toContain(KA.slice(0, 16)); expect(f).not.toContain("Codex"); // an undriven agent with nothing saved isn't listed
  const row = (name: string) => f.split("\n").find(l => l.includes(name) && (l.includes("●") || l.includes("○")))!;
  expect(row("personal")).toContain("●"); expect(row("team")).toContain("○");
  // walk to Hermes's "team" and press enter: the switch happens, and the marks follow
  while (!(app.accountPick?.agent === "hermes" && app.accountPick.account === "team")) { t.mockInput.pressArrow("down"); await wait(5); }
  t.mockInput.pressEnter(); await wait(20); await t.flush(); f = t.captureCharFrame();
  expect(used).toEqual([["hermes", "team"]]); expect(a.agents.active("hermes")!.name).toBe("team"); expect(row("team")).toContain("●"); expect(row("personal")).toContain("○");
  t.mockInput.pressEscape(); await wait(80); expect(app.accountsOpen).toBe(false);
  app.stop(); await t.dispose();
});

test("the sidebar shows an agent's active account dimly when it fits, and leaves it off when it doesn't", async () => {
  const t = await createTestRenderer({ width: 124, height: 34 }); const app = new App(t.renderer, { onSubmit: () => {} });
  app.setAgents([{ id: "helpers", name: "Hermes", state: "up", account: "team" }, { id: "opencode", name: "OpenCode with a long name", state: "up", account: "far-too-long-account" }]); await t.flush();
  const f = t.captureCharFrame(); expect(f).toContain("Hermes · team"); expect(f).not.toContain("far-too-long-account");
  app.stop(); await t.dispose();
});

test("elakyn accounts: list, add (key hidden, never an argument), use, remove", async () => {
  const { home, a } = store(); const io = { interactive: true, ask: async () => null, confirm: async () => false, secret: async () => null };
  let { r, out } = await quiet(() => accountsCommand(["accounts"], { accounts: a, io })); expect(r).toBe(0);
  expect(out).toContain("Kin's brain"); expect(out).toContain("● System default"); expect(out).toContain("Hermes Agent"); expect(out).not.toContain("Codex");
  ({ r, out } = await quiet(() => accountsCommand(["accounts", "add", "hermes", "openrouter", "--key", KO], { accounts: a, io }))); expect(r).toBe(1); expect(out).toMatch(/aren't taken as arguments/);
  ({ r, out } = await quiet(() => accountsCommand(["accounts", "add", "hermes", "openrouter", "--name", "work"], { accounts: a, io, getKey: async () => KO })));
  expect(r).toBe(0); expect(out).toContain(`Hermes Agent now uses "work"`); expect(out).toContain("••••71ab"); expect(out).not.toContain(KO);
  expect(readFileSync(join(home, "agent-accounts.json"), "utf8")).not.toContain(KO);
  ({ out } = await quiet(() => accountsCommand(["accounts", "add", "codex", "openai"], { accounts: a, io, getKey: async () => KA })));
  expect(out).toContain("doesn't drive this agent yet"); expect(accountLines(a.agents.rows()).join("\n")).toContain("Codex CLI"); // listed once it has one
  ({ r, out } = await quiet(() => accountsCommand(["accounts", "use", "hermes", "system"], { accounts: a, io }))); expect(r).toBe(0); expect(out).toContain("back on System default");
  expect(a.agents.active("hermes")).toBeUndefined();
  ({ r } = await quiet(() => accountsCommand(["accounts", "use", "hermes", "nope"], { accounts: a, io }))); expect(r).toBe(1);
  ({ r, out } = await quiet(() => accountsCommand(["accounts", "remove", "hermes", "work"], { accounts: a, io }))); expect(r).toBe(0); expect(out).toContain("key and all");
  expect(a.agents.rows().find(x => x.agent.id === "hermes")!.accounts).toEqual([]);
});

test("spool add's offer: asked first (nothing opened before a yes), then provider and a hidden key", async () => {
  const { a } = store(); let opened = 0; const asked: string[] = [];
  const no = { interactive: true, ask: async () => null, confirm: async (q: string) => { asked.push(q); return false; }, secret: async () => null };
  await quiet(() => offerAccount("opencode", no, { accounts: async () => { opened++; return a; } })); expect(opened).toBe(0); expect(asked[0]).toMatch(/Add an account for OpenCode now\?.*its own login/);
  const yes = { interactive: true, ask: async () => "opencode", confirm: async () => true, secret: async () => "zen-" + "k".repeat(28) + "5d1e" };
  const { out } = await quiet(() => offerAccount("opencode", yes, { accounts: async () => { opened++; return a; } }));
  expect(opened).toBe(1); expect(out).toContain(`OpenCode now uses "opencode"`); expect(out).toContain("••••5d1e"); expect(a.agents.active("opencode")!.provider).toBe("opencode");
  await quiet(() => offerAccount("opencode", { ...yes, interactive: false }, { accounts: async () => { opened++; return a; } })); expect(opened).toBe(1); // no terminal: no offer
  expect(a.agents.rows().find(r => r.agent.id === "kin")!.active).toBe(SYSTEM);
});

test("elakyn spool add offers an account once the agent is installed (and not when the install didn't happen)", async () => {
  const { spoolAdd } = await import("../src/cli/spool.ts"); const { writeFileSync, mkdirSync } = await import("node:fs");
  const bin = mkdtempSync(join(tmpdir(), "elakyn-bin-")); mkdirSync(bin, { recursive: true }); const env = { PATH: `${bin}:/usr/bin:/bin` };
  const offered: string[] = []; const io = { interactive: true, ask: async () => null, confirm: async () => true, secret: async () => null };
  const install = () => { writeFileSync(join(bin, "opencode"), "#!/bin/sh\necho 1.2.3\n", { mode: 0o755 }); return 0; };
  const { r } = await quiet(() => spoolAdd("opencode", io, install, env, async id => { offered.push(id); })); expect(r).toBe(0); expect(offered).toEqual(["opencode"]);
  await quiet(() => spoolAdd("grok", io, () => 1, env, async id => { offered.push(id); })); expect(offered).toEqual(["opencode"]); // install failed: no offer
});
