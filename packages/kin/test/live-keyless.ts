// Optional live check against a REAL keyless model (not part of `npm test`: it needs the internet and a third-party
// service). Run with ELAKYN_LIVE=1. It talks to Pollinations' public OpenAI-compatible endpoint, which needs no key,
// through the same OpenAICompatBrain Kin uses for everything else. Nothing here is a mock.
import assert from "node:assert";
import { OpenAICompatBrain } from "../src/brain/openai.ts";
if (process.env.ELAKYN_LIVE !== "1") { console.log("live-keyless: skipped (set ELAKYN_LIVE=1 to call a real keyless model over the internet)"); process.exit(0); }
const base = process.env.ELAKYN_LIVE_BASE ?? "https://text.pollinations.ai/openai", model = process.env.ELAKYN_LIVE_MODEL ?? "openai";
const b = new OpenAICompatBrain({ provider: "live", model, base: base.replace(/\/chat\/completions$/, ""), source: "free" });
const toks: string[] = [];
const r = await b.chat({ messages: [{ role: "user", content: "Reply with exactly the word: woven" }], onToken: t => toks.push(t), signal: AbortSignal.timeout(60_000) });
console.log(`live-keyless: streamed ${toks.length} piece(s), finish=${r.finish}, text=${JSON.stringify(r.content.slice(0, 80))}`);
assert.ok(r.content.toLowerCase().includes("woven"), "a real answer came back");
await new Promise(r => setTimeout(r, Number(process.env.ELAKYN_LIVE_GAP_MS ?? 50_000))); // the free tier allows about one reply per 45 s per IP
const t = await b.chat({ messages: [{ role: "user", content: "What is in notes.txt? Use the tool." }], signal: AbortSignal.timeout(60_000),
  tools: [{ name: "read_file", description: "Read a text file in the project", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }] });
console.log(`live-keyless: tool call -> ${JSON.stringify(t.toolCalls)} finish=${t.finish}`);
assert.ok(t.toolCalls.some(c => c.name === "read_file" && JSON.parse(c.arguments).path.includes("notes")), "the real model asked for the tool");
console.log("live-keyless: all passed");
