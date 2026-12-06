// v0.10 first-launch wizard: the brain step is local first (a running Ollama/LM Studio needs no key), then
// "install Ollama" (never without a yes), then your own key; the pick becomes Kin's default model.
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { brain, RECOMMENDED_LOCAL } from "../src/cli/setup.ts";
import type { IO } from "../src/cli/term.ts";
import { Accounts, Catalog, FileKeyring, LOCAL } from "../../kin/src/index.ts";

const io = (answers: (string | null)[], confirms: (boolean | null)[] = []): IO & { asked: string[] } => {
  const asked: string[] = [];
  return { interactive: true, asked, async ask(q) { asked.push(q); return answers.length ? answers.shift()! : ""; }, async confirm(q) { asked.push(q); return confirms.length ? confirms.shift()! : false; }, async secret(q) { asked.push(q); return null; } } as any;
};
const quiet = <T>(f: () => Promise<T>) => async () => { const l = console.log; console.log = () => {}; try { return await f(); } finally { console.log = l; } };
const acct = (base: string) => { const home = mkdtempSync(join(tmpdir(), "elakyn-wiz-"));
  const cat = new Catalog(LOCAL.map(l => l.id === "ollama" ? { ...l, base } : { ...l, base: "http://127.0.0.1:9/v1" }));
  return { home, a: new Accounts({ home, keyring: new FileKeyring(home), catalog: cat, env: {} }) }; };

test("a running local runtime is offered first and its model becomes the default, with no key", quiet(async () => {
  const srv = Bun.serve({ port: 0, fetch: () => Response.json({ data: [{ id: "llama3.2" }, { id: RECOMMENDED_LOCAL }] }) });
  const { a, home } = acct(`http://127.0.0.1:${srv.port}/v1`); const p = io(["1", "2"]);
  expect(await brain(a, p)).toBe(`ollama/${RECOMMENDED_LOCAL}`);
  expect(a.defaultModel).toBe(`ollama/${RECOMMENDED_LOCAL}`); expect(readFileSync(join(home, "accounts.json"), "utf8")).not.toContain("key");
  expect(p.asked.some(q => /secret|key/i.test(q))).toBe(false); srv.stop();
}));

test("no local runtime: installing Ollama is offered, and nothing runs without a yes", quiet(async () => {
  const { a } = acct("http://127.0.0.1:9/v1"); const ran: string[] = [];
  expect(await brain(a, io(["1"], [false]), c => { ran.push(c); return 0; })).toBeUndefined(); expect(ran).toEqual([]);
  await brain(a, io(["1"], [true]), c => { ran.push(c); return 0; });
  expect(ran.length).toBe(2); expect(ran[1]).toBe(`ollama pull ${RECOMMENDED_LOCAL}`);
  expect(a.defaultModel).toBeUndefined();                                 // the runtime still isn't answering, so no default is claimed
}));

test("veterans: Enter keeps the model they have; Esc skips", quiet(async () => {
  const srv = Bun.serve({ port: 0, fetch: () => Response.json({ data: [{ id: "qwen3:14b" }] }) });
  const { a } = acct(`http://127.0.0.1:${srv.port}/v1`); await a.probeLocal(); a.setDefault("ollama/qwen3:14b");
  expect(await brain(a, io([""]))).toBe("ollama/qwen3:14b"); expect(await brain(a, io([null]))).toBeNull(); srv.stop();
}));
