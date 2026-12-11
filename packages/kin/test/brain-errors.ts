// Provider errors from the live test: the whole JSON body is parsed (not a 300-char cut), the message is cut at a word
// so a URL in it stays whole, a quota or plan refusal isn't called rate limiting, and the advice fits the failure.
import assert from "node:assert"; import { createServer } from "node:http";
import { OpenAICompatBrain } from "../src/brain/openai.ts"; import { AnthropicBrain } from "../src/brain/anthropic.ts";
import { BrainError, brainAdvice, cutWords, errorText, kindOf, MAX_ERROR_BODY } from "../src/brain/brain.ts";

const KEY = "sk-" + "errkey".repeat(5); // fake, split so scanners stay quiet
const ZEN = "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going";
let answer: { status: number; body: string; type?: string } = { status: 200, body: "{}" };
const srv = createServer((q, r) => { q.resume(); q.on("end", () => { r.writeHead(answer.status, { "content-type": answer.type ?? "application/json" }); r.end(answer.body); }); });
await new Promise<void>(res => srv.listen(0, "127.0.0.1", () => res()));
const base = `http://127.0.0.1:${(srv.address() as any).port}/v1`;
const ask = async (b: OpenAICompatBrain | AnthropicBrain) => { try { await b.chat({ messages: [{ role: "user", content: "hi" }] }); } catch (e) { return e as BrainError; } throw new Error("expected a failure"); };

// OpenCode Zen without a key: 429 + FreeUsageLimitError. Long JSON (padding before the message) still parses.
answer = { status: 429, body: JSON.stringify({ type: "error", pad: "x".repeat(900), error: { type: "FreeUsageLimitError", message: ZEN } }) };
{ const e = await ask(new OpenAICompatBrain({ provider: "opencode", model: "deepseek-v4.1-flash-free", base, source: "byok" }));
  assert.ok(e instanceof BrainError); assert.equal(e.kind, "quota", "a free-usage limit is a plan problem, not rate limiting");
  assert.doesNotMatch(e.message, /rate limiting/); assert.ok(e.message.includes("https://opencode.ai);"), "the URL is whole: " + e.message);
  assert.ok(e.message.includes("keep going"), "the whole message, parsed from a body over 300 chars");
  const tip = brainAdvice(e, { provider: "opencode", base });
  assert.equal(tip, "OpenCode Zen needs an API key for Kin; free models only work inside the OpenCode app. Add one with /connect or `elakyn auth login`.");
  assert.doesNotMatch(tip, /ELAKYN_BASE_URL/); }
// OpenAI's insufficient_quota is quota too, and the advice is about the plan, not the URL
answer = { status: 429, body: JSON.stringify({ error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" } }) };
{ const e = await ask(new OpenAICompatBrain({ provider: "openai", model: "x", base, key: KEY, source: "byok" }));
  assert.equal(e.kind, "quota"); assert.match(brainAdvice(e), /quota|plan/); assert.match(brainAdvice(e), /\/connect openai/); }
// a plain 429 is still rate limiting
answer = { status: 429, body: JSON.stringify({ error: { message: "Too many requests, slow down" } }) };
{ const e = await ask(new OpenAICompatBrain({ provider: "openai", model: "x", base, key: KEY, source: "byok" })); assert.equal(e.kind, "rate"); assert.match(e.message, /rate limiting/); assert.match(brainAdvice(e), /Wait a minute/); }
// 401 with no key sent: "no key"; with a key: "bad key". The key never shows up in the error.
answer = { status: 401, body: JSON.stringify({ error: { message: `Invalid API key ${KEY}` } }) };
{ const e = await ask(new OpenAICompatBrain({ provider: "openrouter", model: "x", base, source: "byok" })); assert.equal(e.kind, "no-key"); assert.match(brainAdvice(e), /needs an API key.*\/connect openrouter/); }
{ const e = await ask(new OpenAICompatBrain({ provider: "openrouter", model: "x", base, key: KEY, source: "byok" })); assert.equal(e.kind, "bad-key");
  assert.ok(!e.message.includes(KEY), "no key in the error"); assert.match(brainAdvice(e), /refused the key.*\/connect openrouter/); }
{ const e = await ask(new AnthropicBrain({ provider: "anthropic", model: "x", base, key: KEY })); assert.equal(e.kind, "bad-key"); }
// a body bigger than the cap is read up to the cap and still gives a clean line (no crash, no megabytes in a message)
answer = { status: 500, body: "<html>" + "y".repeat(MAX_ERROR_BODY * 4) + "</html>", type: "text/html" };
{ const e = await ask(new OpenAICompatBrain({ provider: "x", model: "x", base, key: KEY, source: "byok" })); assert.equal(e.kind, "server"); assert.ok(e.message.length < 200, "an HTML page isn't pasted into chat"); }
// unreachable: a closed port is a network error, with advice to check the connection (or start a local runtime)
{ let err: unknown; try { await new OpenAICompatBrain({ provider: "ollama", model: "x", base: "http://127.0.0.1:9/v1", source: "free" }).chat({ messages: [{ role: "user", content: "hi" }] }); } catch (e) { err = e; }
  assert.match(brainAdvice(err, { base: "http://127.0.0.1:9/v1" }), /ollama serve/); assert.match(brainAdvice(err, { base: "https://api.example.com/v1" }), /connection/); }

// the pieces
assert.equal(cutWords("short"), "short");
{ const long = "word ".repeat(80) + "https://example.com/a/very/long/path?q=1 tail"; const c = cutWords(long, 420);
  assert.ok(c.length <= 421); assert.ok(!/https:\/\/\S*…$/.test(c) || c.includes("q=1"), "never cut inside a URL"); assert.ok(c.endsWith("…")); }
{ const url = "see https://opencode.ai/docs/zen/pricing for plans"; const c = cutWords("x ".repeat(240) + url, 500); assert.ok(!c.includes("https://opencode.ai/docs/z…") ); }
assert.deepEqual(errorText(JSON.stringify({ error: "plain string" })), { msg: "plain string", type: "" });
assert.equal(kindOf(402, "", true), "quota"); assert.equal(kindOf(403, "", false), "no-key"); assert.equal(kindOf(503, "", true), "server");
srv.close();
console.log("brain-errors ok");
