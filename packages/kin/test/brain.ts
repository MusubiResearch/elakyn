// Sprint 2: Kin's brain. Every adapter is tested against a local MOCK server (test/mock-model.ts) that sends the real
// wire format, streamed and in one piece, with tool calls split into fragments.
import assert from "node:assert"; import { createServer } from "node:http"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { startMockModel } from "./mock-model.ts";
import { OpenAICompatBrain, toOpenAI } from "../src/brain/openai.ts"; import { AnthropicBrain, toAnthropic, ANTHROPIC_VERSION } from "../src/brain/anthropic.ts";
import { MusubiBrain, MUSUBI_NOT_YET, musubiStatus } from "../src/brain/musubi.ts"; import { brainFor, sourceOf } from "../src/brain/sources.ts";
import type { ChatMessage, ToolSpec } from "../src/brain/brain.ts";
import { DevCore } from "../src/core.ts"; import { Gate } from "../src/gate.ts"; import { ModelLoop } from "../src/loop.ts";
import { Accounts } from "../src/auth/accounts.ts"; import { FileKeyring } from "../src/auth/keyring.ts"; import { Catalog, fromModelsDev } from "../src/auth/catalog.ts";
import { secretPaths } from "../src/sandbox.ts";

const KEY = "sk-" + "mockkey".repeat(4); // fake, split so scanners stay quiet
const tools: ToolSpec[] = [{ name: "read_file", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "write_file", description: "Write a file", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } } }];

// ---------------- OpenAI-compatible: streaming text, streamed tool calls in pieces, one-piece answers ----------------
const m = await startMockModel((body, n) => {
  const last = body.messages.at(-1);
  if (last.role === "tool") return { text: `Done. The file says: ${last.content}` };
  if (/two tools/.test(last.content)) return { text: "On it.", toolCalls: [{ name: "read_file", arguments: { path: "a.txt" } }, { name: "write_file", arguments: { path: "b.txt", content: "x\ny \"quoted\"" } }] };
  if (/bad key/.test(last.content)) return { status: 401, error: `invalid key ${KEY}` };
  return { text: "Hello from the mock, in several pieces." };
});
{
  const b = new OpenAICompatBrain({ provider: "mock", model: "mock-model", base: m.url, key: KEY, source: "byok" });
  const toks: string[] = []; const r = await b.chat({ messages: [{ role: "user", content: "hi" }], onToken: t => toks.push(t) });
  assert.equal(r.content, "Hello from the mock, in several pieces."); assert.ok(toks.length > 3, "it really streamed"); assert.equal(toks.join(""), r.content);
  assert.equal(r.finish, "stop"); assert.deepEqual(r.toolCalls, []);
  assert.equal(m.seen.at(-1)!.headers.authorization, `Bearer ${KEY}`, "the key goes only in the Authorization header"); assert.equal(m.seen.at(-1)!.body.stream, true);

  // tool calls: names and arguments arrive in fragments by index and are put back together
  const s = await b.chat({ messages: [{ role: "user", content: "use two tools" }], tools, onToken: () => {} });
  assert.equal(s.finish, "tool_calls"); assert.equal(s.content, "On it."); assert.equal(s.toolCalls.length, 2);
  assert.deepEqual(s.toolCalls.map(c => c.name), ["read_file", "write_file"]);
  assert.deepEqual(JSON.parse(s.toolCalls[1].arguments), { path: "b.txt", content: "x\ny \"quoted\"" }); assert.ok(s.toolCalls.every(c => c.id.startsWith("call_mock_")));
  const sent = m.seen.at(-1)!.body; assert.equal(sent.tools[0].type, "function"); assert.deepEqual(sent.tools[0].function.parameters.required, ["path"]);

  // the same in one piece (no onToken: stream false)
  const one = await b.chat({ messages: [{ role: "user", content: "use two tools" }], tools });
  assert.equal(m.seen.at(-1)!.body.stream, false); assert.equal(one.toolCalls.length, 2); assert.equal(JSON.parse(one.toolCalls[0].arguments).path, "a.txt");

  // tool results go back in OpenAI's shape
  const history: ChatMessage[] = [{ role: "user", content: "use two tools" }, { role: "assistant", content: "On it.", tool_calls: s.toolCalls }, { role: "tool", tool_call_id: s.toolCalls[0].id, content: "file text" }];
  const wire = toOpenAI(history) as any[]; assert.equal(wire[1].tool_calls[0].function.name, "read_file"); assert.equal(wire[2].role, "tool"); assert.equal(wire[2].tool_call_id, s.toolCalls[0].id);
  const back = await b.chat({ messages: history, tools, onToken: () => {} }); assert.equal(back.content, "Done. The file says: file text");

  // a refused key: a plain message with no key in it
  await assert.rejects(b.chat({ messages: [{ role: "user", content: "bad key" }] }), (e: any) => { assert.match(e.message, /refused the key/); assert.ok(!e.message.includes(KEY), "no key in the error"); assert.equal(e.status, 401); return true; });

  // no key: no Authorization header at all (a free local server)
  const free = new OpenAICompatBrain({ provider: "ollama", model: "x", base: m.url, source: "free" }); await free.chat({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(m.seen.at(-1)!.headers.authorization, undefined);
}
// a redirect never carries the key elsewhere
{ const hits: string[] = []; const other = createServer((q, r) => { hits.push(String(q.headers.authorization)); r.end("{}"); }); await new Promise<void>(res => other.listen(0, "127.0.0.1", () => res()));
  const bounce = createServer((q, r) => { r.writeHead(307, { location: `http://127.0.0.1:${(other.address() as any).port}/v1/chat/completions` }); r.end(); }); await new Promise<void>(res => bounce.listen(0, "127.0.0.1", () => res()));
  const b = new OpenAICompatBrain({ provider: "x", model: "y", base: `http://127.0.0.1:${(bounce.address() as any).port}/v1`, key: KEY, source: "byok" });
  await assert.rejects(b.chat({ messages: [{ role: "user", content: "hi" }] })); assert.equal(hits.length, 0, "the redirect was refused");
  other.close(); bounce.close(); }
// esc mid-stream: what arrived is kept, finish says aborted
{ const slow = await startMockModel(() => ({ text: "one two three four five six seven eight nine ten" }), { chunkMs: 60 });
  const b = new OpenAICompatBrain({ provider: "mock", model: "m", base: slow.url, source: "free" }); const stop = new AbortController(); let got = "";
  const r = await b.chat({ messages: [{ role: "user", content: "hi" }], signal: stop.signal, onToken: t => { got += t; if (got.length > 8) stop.abort(); } });
  assert.equal(r.finish, "aborted"); assert.ok(r.content.length > 0 && r.content.length < 40, `kept partial: ${r.content}`); await slow.close(); }

// ---------------- Anthropic Messages: native headers, system split, tool_use and tool_result ----------------
const a = await startMockModel(body => {
  const last = body.messages.at(-1); const block = last.content.at(-1);
  if (block.type === "tool_result") return { text: `Read it: ${block.content}` };
  return { text: "Let me look.", toolCalls: [{ name: "read_file", arguments: { path: "notes/a.md" } }] };
});
{ const b = new AnthropicBrain({ model: "claude-mock", key: KEY, base: a.url });
  const toks: string[] = []; const r = await b.chat({ messages: [{ role: "system", content: "You are Kin." }, { role: "user", content: "read it" }], tools, onToken: t => toks.push(t) });
  const req = a.seen.at(-1)!; assert.equal(req.path, "/v1/messages"); assert.equal(req.headers["x-api-key"], KEY); assert.equal(req.headers["anthropic-version"], ANTHROPIC_VERSION);
  assert.equal(req.headers.authorization, undefined); assert.equal(req.body.system, "You are Kin."); assert.equal(req.body.tools[0].input_schema.type, "object"); assert.ok(req.body.max_tokens > 0);
  assert.equal(r.finish, "tool_calls"); assert.equal(r.content, "Let me look."); assert.equal(toks.join(""), "Let me look.");
  assert.deepEqual(r.toolCalls.map(c => [c.name, JSON.parse(c.arguments)]), [["read_file", { path: "notes/a.md" }]]);
  const history: ChatMessage[] = [{ role: "system", content: "You are Kin." }, { role: "user", content: "read it" }, { role: "assistant", content: r.content, tool_calls: r.toolCalls }, { role: "tool", tool_call_id: r.toolCalls[0].id, content: "# notes" }];
  const w = toAnthropic(history); assert.equal(w.messages.length, 3); assert.equal(w.messages[1].content[1].type, "tool_use"); assert.equal((w.messages[2].content[0] as any).tool_use_id, r.toolCalls[0].id);
  const done = await b.chat({ messages: history, tools, onToken: () => {} }); assert.equal(done.content, "Read it: # notes"); assert.equal(done.finish, "stop");
  const one = await new AnthropicBrain({ model: "claude-mock", key: KEY, base: a.url }).chat({ messages: [{ role: "user", content: "read it" }], tools });
  assert.equal(a.seen.at(-1)!.body.stream, false); assert.equal(one.toolCalls[0].name, "read_file");
  // two tool results in a row become one user turn (the API wants turns to alternate)
  const two = toAnthropic([{ role: "user", content: "x" }, { role: "assistant", content: "", tool_calls: [{ id: "1", name: "a", arguments: "{}" }, { id: "2", name: "b", arguments: "{}" }] },
    { role: "tool", tool_call_id: "1", content: "A" }, { role: "tool", tool_call_id: "2", content: "B" }]);
  assert.equal(two.messages.length, 3); assert.equal(two.messages[2].content.length, 2); }

// ---------------- where a brain comes from ----------------
assert.equal(sourceOf("ollama", "llama3.1", "http://127.0.0.1:11434/v1"), "free");
assert.equal(sourceOf("box", "qwen", "http://192.168.1.9:8000/v1"), "free", "a server on your private network is free");
assert.equal(sourceOf("openrouter", "meta-llama/llama-3.3-70b-instruct:free", "https://openrouter.ai/api/v1"), "free");
assert.equal(sourceOf("openrouter", "anthropic/claude-sonnet-4", "https://openrouter.ai/api/v1"), "byok");
assert.equal(sourceOf("openai", "gpt-5", "https://api.openai.com/v1"), "byok"); assert.equal(sourceOf("musubi", "kin-1", ""), "musubi");
assert.ok(brainFor({ provider: "anthropic", model: "c", base: "https://api.anthropic.com/v1", key: "k" }) instanceof AnthropicBrain);
assert.ok(brainFor({ provider: "openai", model: "g", base: "https://api.openai.com/v1", key: "k" }) instanceof OpenAICompatBrain);
assert.ok(brainFor({ provider: "musubi", model: "kin-1", base: "" }) instanceof MusubiBrain);
// Musubi: an interface only. It says so, and makes no call
assert.deepEqual(musubiStatus(), { available: false, why: MUSUBI_NOT_YET });
await assert.rejects(new MusubiBrain("kin-1").chat({ messages: [] }), /isn't available yet/);

// ---------------- the loop picks the brain: BYOK through /connect accounts, keys from the keyring ----------------
const home = mkdtempSync(join(tmpdir(), "elakyn-brain-")); const ring = new FileKeyring(join(home, "credentials.json"));
const cat = new Catalog(fromModelsDev({ mockai: { name: "MockAI", npm: "@ai-sdk/openai-compatible", api: m.url, env: [], models: { "mock-model": { name: "Mock" } } } }));
const acc = new Accounts({ home, keyring: ring, catalog: cat }); acc.login("mockai", KEY);
assert.ok(secretPaths("/h", home).includes(home), "Kin's home (where the file keyring lives) is one of the paths the fence hides");
{ const core = new DevCore("/ws"); const asked: any[] = []; const gate = new Gate(core, { async ask(e) { asked.push(e); return "once"; } });
  const loop = new ModelLoop(core, gate); loop.setRouter(r => acc.route(r)); loop.setModel("mockai/mock-model");
  assert.equal(loop.brain().source, "free", "a mock on 127.0.0.1 counts as free (this machine)");
  let streamed = ""; const out = await loop.stream([{ role: "user", content: "hi" }], t => streamed += t);
  assert.equal(out, "Hello from the mock, in several pieces."); assert.equal(streamed, out);
  assert.equal(m.seen.at(-1)!.headers.authorization, `Bearer ${KEY}`); assert.match(asked[0].url, /127\.0\.0\.1/, "the Gate was asked about the model's host");
  assert.ok(!JSON.stringify(core.read()).includes(KEY), "no key in the journal");
  // musubi/: no gate question, no request, a plain answer
  const before = m.seen.length + a.seen.length; loop.setModel("musubi/kin-1"); await assert.rejects(loop.turn([{ role: "user", content: "hi" }]), /isn't available yet/);
  assert.equal(m.seen.length + a.seen.length, before); assert.equal(asked.length, 1);
  // the bare ELAKYN_BASE_URL path still works, with no key
  const bare = new ModelLoop(core, gate, () => [], m.url, "mock-model"); assert.equal(await bare.turn([{ role: "user", content: "hi" }]), "Hello from the mock, in several pieces."); }

await m.close(); await a.close(); console.log("brain: all passed");
