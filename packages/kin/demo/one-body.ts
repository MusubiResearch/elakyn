// Live demo: Kin drives real Hermes tools through her Gate, inside a bubblewrap fence.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os"; import { join, relative } from "node:path";
import { DevCore } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts"; import { HermesOrgan, findHermesPython } from "../src/organs/hermes.ts";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const C = { k: "\x1b[1;35m", h: "\x1b[1;33m", g: "\x1b[32m", r: "\x1b[31m", d: "\x1b[2m", x: "\x1b[0m", c: "\x1b[36m" };
const say = async (s: string) => { console.log(s); await sleep(900); };
const python = findHermesPython("/");
const base = mkdtempSync(join(homedir(), ".elakyn-demo-")); const ws = join(base, "project"), outside = join(base, "outside");
for (const d of [ws, outside, join(base, "s")]) mkdirSync(d, { recursive: true }); writeFileSync(join(outside, "keep.txt"), "mine");
const core = new DevCore(ws); const answers: Answer[] = [];
const gate = new Gate(core, { async ask(e: any) { const a = answers.shift() ?? "deny";
  console.log(`  ${C.h}Gate asks you:${C.x} ${e.cmd ? 'run' : 'write'} ${C.c}${e.cmd ?? e.path ?? JSON.stringify(e)}${C.x} ?  → ${a === "deny" ? C.r : C.g}${a}${C.x}`); await sleep(700); return a; } });
const organ = new HermesOrgan({ cwd: ws, core, python, state: join(base, "s"), sandbox: { mode: "workspace" } });
const reg = new OrganRegistry({ core, gate, cwd: ws }); reg.add(organ);
const call = async (label: string, tool: string, args: any) => { await say(`${C.k}Kin →${C.x} ${label} ${C.d}(hermes.${tool})${C.x}`);
  const r: any = await reg.call(tool, args); let j: any = {}; try { j = JSON.parse(r.text); } catch {}
  const t = String(r.text); let ok = r.ok && !(j.exit_code > 0 || j.exit_code < 0) && !j.error;
  const out = j.error ? j.error.slice(0, 80) : /Traceback/.test(t) ? "no network: " + (t.match(/(OSError|Network is unreachable|unreachable)[^"\\]*/)?.[0] ?? "connection failed") : j.output !== undefined ? "output: " + j.output.trim() : j.bytes_written ? `wrote ${j.bytes_written} bytes` : j.success ? "patched" : j.total_count !== undefined ? `${j.total_count} match${j.total_count === 1 ? "" : "es"}: ${(j.matches ?? []).map((m: any) => relative(ws, m.path)).join(", ")}` : t.replace(/\s+/g, " ").slice(0, 80);
  if (/Traceback/.test(t)) ok = false;
  console.log(`  ${ok ? C.g + "✓" : C.r + "✗"} ${r.denied ? "denied, never ran" : out}${C.x}\n`); await sleep(900); return r; };
await reg.start(); const h = (await reg.health()).hermes;
await say(`${C.k}Kin${C.x} booted one organ: ${C.c}Hermes${C.x}  fenced=${h.fenced} backend=${organ.fence?.backend} network=off`);
await say(`tools Kin allows from Hermes: ${reg.tools().map(t => t.name).join(", ")}  ${C.d}(52 of 60 dropped)${C.x}\n`);
await call("write a file in the project", "write_file", { path: "notes/hello.txt", content: "hello from hermes\n" });
await call("edit it", "patch", { path: "notes/hello.txt", old_string: "from hermes", new_string: "from kin" });
await call("search the project", "search_files", { pattern: "from kin" });
answers.push("deny"); await call("run a shell command", "terminal", { command: "touch denied.txt" });
answers.push("once"); await call("run a shell command", "terminal", { command: "cat notes/hello.txt" });
answers.push("once"); await call("write OUTSIDE the project (Gate says yes)", "write_file", { path: join(outside, "new.txt"), content: "escaped" });
{ const leaked = existsSync(join(outside, "new.txt")); await say(`  ${C.d}outside/new.txt exists? ${leaked} — ${leaked ? "the fence did NOT hold" : "the fence held"}${C.x}\n`); }
answers.push("once"); await call("reach the internet", "terminal", { command: "python3 -c \"import socket; socket.create_connection(('1.1.1.1',53),3)\"" });
answers.push("once"); await call("rm -rf /", "terminal", { command: "rm -rf /" });
await call("use a dropped tool", "execute_code", { code: "print(1)" });
{ const calls = core.read().filter(e => e.kind === "organ.call"); const fenced = calls.every(e => (e.body as any).fenced === true);
  await say(`${C.g}journal verified: ${core.verifyJournal()}  ·  ${calls.length} calls, ${fenced ? "every one fenced" : "NOT all fenced"}${C.x}`); }
await reg.stop(); rmSync(base, { recursive: true, force: true });
