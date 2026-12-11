// /status and doctor's abilities panel: every row comes from a live check, and the rows never name an organ.
// The checks here flip real inputs (an organ's health answer, a model server that answers, refuses or is gone, the
// sandbox detection, the journal chain) and assert that the rows flip with them. A status that hard-coded "ok", or
// that read anything but the live answers, fails here: the organ counts its health() calls and the model server
// counts its /models requests.
import assert from "node:assert";
import { createServer } from "node:http";
import { DevCore, sha } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import type { Capability, Organ, OrganHealth, OrganTool, ToolOutput } from "../src/organs/organ.ts";
import { abilities, plainWhy, underneath, type AbilityRow, type StatusInput } from "../src/status.ts";
import { OpenAICompatBrain } from "../src/brain/openai.ts";
import { AnthropicBrain } from "../src/brain/anthropic.ts";
import { MusubiBrain } from "../src/brain/musubi.ts";
import { startMockModel } from "./mock-model.ts";

process.env.NO_PROXY = "127.0.0.1,localhost";
const ORGAN = "hermes"; // the stand-in uses the real organ's id, so a leak of it into the rows is caught

/** A stand-in organ whose health the test flips. It counts health() calls, so a status that skips the live check fails. */
class StandIn implements Organ {
  readonly id = ORGAN; alive = true; fenced = true; healthCalls = 0; web = false;
  async start() {}
  async list_tools(): Promise<OrganTool[]> {
    const t = (name: string, capability: Capability): OrganTool => ({ name, description: name, parameters: { type: "object" }, capability, plan: a => ({ args: a, effects: [{ t: "read", path: "/ws/x" }] }) });
    return [t("write_file", "edit"), t("patch", "edit"), t("read_file", "search"), t("search_files", "search"), t("terminal", "shell"), ...(this.web ? [t("web_search", "web")] : [])];
  }
  async call_tool(): Promise<ToolOutput> { return { ok: true, text: "" }; }
  async health(): Promise<OrganHealth> {
    this.healthCalls++;
    return this.alive ? { ok: true, fenced: this.fenced, why: "5 tools ready", tools: ["write_file"] } : { ok: false, fenced: this.fenced, why: "Hermes tools stopped (exit 137)", tools: [] };
  }
  async stop() {}
}

const core = new DevCore("/ws"); const gate = new Gate(core, { async ask() { return "deny"; } });
const row = (rows: AbilityRow[], id: string) => rows.find(r => r.id === id)!;
const noOrganNames = (rows: AbilityRow[], what: string) => {
  for (const r of rows) for (const field of [r.title, r.line, r.fix ?? ""]) assert.ok(!/hermes|opencode|openclaw|spool/i.test(field), `${what}: "${field}" names an organ`);
};

// a model server on this machine that lists one model
const m = await startMockModel(() => ({ text: "hi" }), { models: ["mock-model"] });
const modelsSeen = () => m.seen.filter(s => s.path.endsWith("/models")).length;
const brainAt = (base: string, model = "mock-model", key?: string) => () => new OpenAICompatBrain({ provider: "local", model, base, key, source: "free" });

const organ = new StandIn(); const reg = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); reg.add(organ, { edit: 10, search: 10, shell: 10, web: 10 }); await reg.start();
const base = (o: Partial<StatusInput> = {}): StatusInput => ({ brain: brainAt(m.url), registry: reg, sandbox: { mode: "workspace", detected: { backend: "bwrap", detail: "Linux bubblewrap" } },
  web: { keySaved: false }, memory: core, ...o });

// ---- 1. everything up: every row is ok, and the checks really ran
{ const h0 = organ.healthCalls, s0 = modelsSeen();
  const rows = await abilities(base());
  assert.deepEqual(rows.map(r => r.id), ["brain", "edit", "search", "shell", "web", "fence", "memory"]);
  assert.deepEqual(rows.map(r => r.title), ["Brain", "Edit files", "Search the project", "Run commands", "Web search", "Sandbox", "Memory"]);
  for (const id of ["brain", "edit", "search", "shell", "fence", "memory"]) assert.equal(row(rows, id).status, "ok", `${id}: ${row(rows, id).line}`);
  assert.match(row(rows, "brain").line, /^free · mock-model · reachable at 127\.0\.0\.1:\d+$/);
  assert.ok(organ.healthCalls > h0, "status asked the organ for its health"); assert.equal(modelsSeen(), s0 + 1, "status pinged the model's host once");
  assert.equal(row(rows, "web").status, "warn"); assert.match(row(rows, "web").line, /^off/); // no provider chosen
  assert.match(row(rows, "edit").via!, /^Hermes Agent, running fenced$/); // details only
  noOrganNames(rows, "all up");
  assert.deepEqual(await underneath(reg), ["Edit, search, shell: provided by Hermes Agent, running fenced"]); }

// ---- 2. the organ goes down: edit, search and shell flip to down, and still name no organ
{ organ.alive = false;
  const rows = await abilities(base());
  for (const id of ["edit", "search", "shell"]) { assert.equal(row(rows, id).status, "down", id); assert.equal(row(rows, id).line, "stopped working"); assert.ok(row(rows, id).fix); }
  assert.equal(row(rows, "brain").status, "ok"); // nothing else broke
  assert.match(row(rows, "edit").via!, /Hermes tools stopped \(exit 137\)/); // the raw reason is kept for details
  noOrganNames(rows, "organ down");
  assert.match((await underneath(reg))[0], /^Hermes Agent: not running \(Hermes tools stopped/); }

// ---- 3. a fresh, unfenced organ: ready, but a warning
{ const o2 = new StandIn(); o2.fenced = false; const r2 = new OrganRegistry({ core, gate, cwd: "/ws", askTrust: false }); r2.add(o2); await r2.start();
  const rows = await abilities(base({ registry: r2, sandbox: { mode: "off", detected: { backend: "bwrap", detail: "Linux bubblewrap" } } }));
  for (const id of ["edit", "search", "shell"]) { assert.equal(row(rows, id).status, "warn"); assert.match(row(rows, id).line, /not fenced/); assert.match(row(rows, id).fix!, /\/sandbox workspace/); }
  assert.equal(row(rows, "fence").status, "warn"); assert.match(row(rows, "fence").line, /^off/); noOrganNames(rows, "unfenced");
  // with web search chosen and the organ offering it, the web row is ok, and never shows the key
  o2.web = true; await r2.stop(); await r2.start();
  const KEY = "tvly-SECRET-" + "k".repeat(24);
  const w = await abilities(base({ registry: r2, web: { choice: { provider: "tavily" }, keySaved: true } }));
  assert.equal(row(w, "web").status, "ok"); assert.match(row(w, "web").line, /^Tavily, your key is saved; each search asks before it reaches api\.tavily\.com$/);
  assert.ok(!JSON.stringify(w).includes(KEY) && !/tvly-/.test(JSON.stringify(w)));
  const kl = await abilities(base({ registry: r2, web: { choice: { provider: "tavily" }, keySaved: false } }));
  assert.match(row(kl, "web").line, /keyless tier/);
  // chosen, but the organ that would run it is down
  o2.alive = false; const wd = await abilities(base({ registry: r2, web: { choice: { provider: "searxng", base: "http://10.0.0.5:8080" }, keySaved: false } }));
  assert.equal(row(wd, "web").status, "down"); assert.match(row(wd, "web").line, /^SearXNG \(your instance\) at 10\.0\.0\.5:8080; stopped working$/); noOrganNames(wd, "web down"); }

// ---- 4. the brain: unreachable, key refused, model not listed, not allowed, musubi
{ organ.alive = true; await reg.stop(); await reg.start();
  // a port that was just closed: nothing answers there
  const dead = await new Promise<string>(res => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => res(`http://127.0.0.1:${p}/v1`)); }); });
  let rows = await abilities(base({ brain: brainAt(dead) }));
  assert.equal(row(rows, "brain").status, "down"); assert.match(row(rows, "brain").line, /can't reach 127\.0\.0\.1:\d+ \(couldn't connect\)/); assert.match(row(rows, "brain").fix!, /ollama serve/);
  for (const id of ["edit", "search", "shell"]) assert.equal(row(rows, id).status, "ok"); // a dead brain doesn't take the hands with it
  // the same server, then gone: the row flips from ok to down
  const m2 = await startMockModel(() => ({ text: "x" }), { models: ["mock-model"] });
  assert.equal(row(await abilities(base({ brain: brainAt(m2.url) })), "brain").status, "ok");
  await m2.close();
  assert.equal(row(await abilities(base({ brain: brainAt(m2.url) })), "brain").status, "down");
  // a server that refuses the key: down, and the key itself never appears
  const KEY = "sk-" + "z".repeat(32); let auth = "";
  const refuse = createServer((q, r) => { auth = String(q.headers.authorization ?? q.headers["x-api-key"] ?? ""); r.statusCode = 401; r.end('{"error":{"message":"bad key"}}'); });
  await new Promise<void>(res => refuse.listen(0, "127.0.0.1", () => res())); const ru = `http://127.0.0.1:${(refuse.address() as any).port}/v1`;
  rows = await abilities(base({ brain: () => new OpenAICompatBrain({ provider: "groq", model: "m", base: ru, key: KEY, source: "byok" }) }));
  assert.equal(row(rows, "brain").status, "down"); assert.match(row(rows, "brain").line, /^your key · m: 127\.0\.0\.1:\d+ refused the key$/); assert.match(row(rows, "brain").fix!, /\/connect groq/);
  assert.equal(auth, `Bearer ${KEY}`, "the ping sends the key only to its own host"); assert.ok(!JSON.stringify(rows).includes(KEY));
  rows = await abilities(base({ brain: () => new AnthropicBrain({ model: "claude-x", base: ru, key: KEY }) }));
  assert.equal(row(rows, "brain").status, "down"); assert.equal(auth, KEY, "Anthropic's ping uses x-api-key"); assert.ok(!JSON.stringify(rows).includes(KEY));
  // no key set for a paid provider: the row says "no key", never "your key", and the fix is to add one
  rows = await abilities(base({ brain: () => new OpenAICompatBrain({ provider: "opencode", model: "free-m", base: ru, source: "byok" }) }));
  assert.match(row(rows, "brain").line, /^no key · free-m: 127\.0\.0\.1:\d+ wants a key$/); assert.doesNotMatch(row(rows, "brain").line, /your key/); assert.match(row(rows, "brain").fix!, /\/connect opencode/);
  refuse.close();
  // reachable, but the model isn't one it serves
  rows = await abilities(base({ brain: brainAt(m.url, "llama-9000") }));
  assert.equal(row(rows, "brain").status, "warn"); assert.match(row(rows, "brain").line, /doesn't list this model/);
  // the Gate said no: nothing is sent, and the row says it wasn't checked
  const s0 = modelsSeen(); rows = await abilities(base({ allow: async () => false }));
  assert.equal(row(rows, "brain").status, "warn"); assert.match(row(rows, "brain").line, /not checked/); assert.equal(modelsSeen(), s0);
  // the Musubi placeholder: down, and it makes no call
  rows = await abilities(base({ brain: () => new MusubiBrain("kin-1") }));
  assert.equal(row(rows, "brain").status, "down"); assert.match(row(rows, "brain").line, /^Musubi · kin-1: The Musubi subscription isn't available yet\.$/);
  // a provider that isn't connected: the router's own error, as the row
  rows = await abilities(base({ brain: () => { throw new Error("Anthropic isn't connected. Run /connect anthropic."); } }));
  assert.equal(row(rows, "brain").status, "down"); assert.equal(row(rows, "brain").line, "Anthropic isn't connected."); }

// ---- 5. no registry: why it isn't there, in plain words
{ let rows = await abilities(base({ registry: undefined, why: "hermes isn't installed (not found on PATH)" }));
  for (const id of ["edit", "search", "shell"]) { assert.equal(row(rows, id).status, "down"); assert.equal(row(rows, id).line, "the part I use for this isn't installed here"); assert.match(row(rows, id).fix!, /elakyn setup/); }
  noOrganNames(rows, "not installed");
  rows = await abilities(base({ registry: undefined, why: "tools are off for this launch (ELAKYN_TOOLS=off)" }));
  assert.equal(row(rows, "edit").status, "warn");
  for (const raw of ["I won't start Hermes tools without a fence. Bubblewrap isn't installed", "Hermes tools didn't answer tools/call in 660s", "Refusing /p/.venv/bin/python: it lives inside this project.", "the Hermes organ host is missing from this install"]) {
    const p = plainWhy(raw); assert.ok(!/hermes/i.test(p.line + p.fix), raw); } }

// ---- 6. the sandbox: from detection, not assumed
{ let rows = await abilities(base({ sandbox: { mode: "workspace", detected: { backend: "none", detail: "bubblewrap isn't installed (apt install bubblewrap)" } } }));
  assert.equal(row(rows, "fence").status, "down"); assert.match(row(rows, "fence").line, /^no OS sandbox \(bubblewrap isn't installed\), so my tools won't start$/);
  rows = await abilities(base({ sandbox: { mode: "workspace", unsafe: true, detected: { backend: "none", detail: "bubblewrap isn't installed" } } }));
  assert.equal(row(rows, "fence").status, "warn"); assert.match(row(rows, "fence").line, /--unsafe/);
  rows = await abilities(base({ sandbox: { mode: "workspace", detected: { backend: "bwrap", detail: "Linux bubblewrap" }, escape: { ok: false, detail: "a command inside the fence wrote outside the project" } } }));
  assert.equal(row(rows, "fence").status, "down");
  // no detection passed in: it asks the machine (whatever it has, the row agrees with detect())
  const { detect } = await import("../src/sandbox.ts"); const d = detect(true);
  rows = await abilities(base({ sandbox: { mode: "workspace" } }));
  assert.equal(row(rows, "fence").status, d.backend === "none" ? "down" : "ok"); }

// ---- 7. memory: the count and the journal chain, live
{ const c = new DevCore("/ws"); const e = c.journal("a", { x: 1 });
  assert.match(row(await abilities(base({ memory: c })), "memory").line, /^0 memories, journal intact$/);
  assert.equal(c.intake({ key: "k", kind: "fact", content: "likes tea", hash: sha("likes tea"), tag: { journalRef: e.hash } } as any).v, "committed");
  let rows = await abilities(base({ memory: c }));
  assert.equal(row(rows, "memory").status, "ok"); assert.equal(row(rows, "memory").line, "1 memory, journal intact");
  (c as any).entries[0].body = { x: 2 }; // tamper
  rows = await abilities(base({ memory: c }));
  assert.equal(row(rows, "memory").status, "down"); assert.equal(row(rows, "memory").line, "the journal was altered");
  rows = await abilities(base({ memory: { error: "can't read it: bad json" } }));
  assert.equal(row(rows, "memory").status, "down"); }

await reg.stop(); await m.close();
console.log("status ok: rows flip with the organ's health, the brain's host, the sandbox and the journal; no organ named in the rows");
