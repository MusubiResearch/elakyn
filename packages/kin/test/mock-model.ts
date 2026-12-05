// A MOCK model server for tests and the recorded demo. It is not a model: it answers from a script the test writes.
// It speaks two real wire formats so Kin's adapters are tested against the bytes a provider sends:
//   POST /v1/chat/completions   OpenAI-compatible, streamed (SSE, tool calls split into pieces) or in one piece
//   POST /v1/messages           Anthropic Messages, streamed (SSE events, tool_use with input_json_delta) or in one piece
//   GET  /v1/models             { data: [{ id }] }
// Every request is recorded (path, headers, parsed body) so a test can check exactly what Kin sent.
import { createServer, type IncomingMessage, type Server } from "node:http";

export interface Scripted { text?: string; toolCalls?: { name: string; arguments: Record<string, unknown> | string }[]; status?: number; error?: string; delayMs?: number; hangAfter?: number }
export interface Seen { path: string; headers: IncomingMessage["headers"]; body: any }
export type Script = (body: any, n: number, path: string) => Scripted;

/** Split a string into n roughly equal pieces (so arguments really arrive in fragments). */
const pieces = (s: string, n: number) => { const out: string[] = []; const k = Math.max(1, Math.ceil(s.length / n)); for (let i = 0; i < s.length; i += k) out.push(s.slice(i, i + k)); return out.length ? out : [""]; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function startMockModel(script: Script, o: { models?: string[]; chunkMs?: number } = {}): Promise<{ url: string; port: number; seen: Seen[]; close(): Promise<void>; server: Server }> {
  const seen: Seen[] = []; let n = 0;
  const server = createServer((q, r) => {
    let raw = ""; q.on("data", c => raw += c); q.on("end", async () => {
      let body: any = {}; try { body = raw ? JSON.parse(raw) : {}; } catch {}
      const path = (q.url ?? "").split("?")[0]; seen.push({ path, headers: q.headers, body });
      if (q.method === "GET" && path.endsWith("/models")) { r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ data: (o.models ?? ["mock-model"]).map(id => ({ id })) })); }
      const anthropic = path.endsWith("/messages"); if (!anthropic && !path.endsWith("/chat/completions")) { r.statusCode = 404; return r.end(); }
      const s = script(body, n++, path);
      if (s.status && s.status >= 400) { r.statusCode = s.status; r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ error: { message: s.error ?? "mock error" } })); }
      const calls = (s.toolCalls ?? []).map((c, i) => ({ id: `call_mock_${n}_${i}`, name: c.name, args: typeof c.arguments === "string" ? c.arguments : JSON.stringify(c.arguments) }));
      const text = s.text ?? ""; const gap = o.chunkMs ?? 2;
      if (s.delayMs) await sleep(s.delayMs);
      if (!body.stream) { // one piece
        r.setHeader("content-type", "application/json");
        if (anthropic) return r.end(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", stop_reason: calls.length ? "tool_use" : "end_turn",
          content: [...(text ? [{ type: "text", text }] : []), ...calls.map(c => ({ type: "tool_use", id: c.id, name: c.name, input: JSON.parse(c.args) }))] }));
        return r.end(JSON.stringify({ choices: [{ index: 0, finish_reason: calls.length ? "tool_calls" : "stop",
          message: { role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })) } : {}) } }] }));
      }
      r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const send = async (line: string) => { if (r.destroyed) return; r.write(line); await sleep(gap); };
      let sent = 0; const hang = s.hangAfter ?? Infinity;
      if (anthropic) {
        const ev = (type: string, data: object) => send(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        await ev("message_start", { message: { id: "msg_mock", role: "assistant", content: [] } });
        let idx = 0;
        if (text) { await ev("content_block_start", { index: idx, content_block: { type: "text", text: "" } });
          for (const p of pieces(text, 6)) { if (sent++ >= hang) return; await ev("content_block_delta", { index: idx, delta: { type: "text_delta", text: p } }); }
          await ev("content_block_stop", { index: idx }); idx++; }
        for (const c of calls) { await ev("content_block_start", { index: idx, content_block: { type: "tool_use", id: c.id, name: c.name, input: {} } });
          for (const p of pieces(c.args, 3)) await ev("content_block_delta", { index: idx, delta: { type: "input_json_delta", partial_json: p } });
          await ev("content_block_stop", { index: idx }); idx++; }
        await ev("message_delta", { delta: { stop_reason: calls.length ? "tool_use" : "end_turn" } });
        await ev("message_stop", {}); return r.end();
      }
      const chunk = (delta: object, finish: string | null = null) => send(`data: ${JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      await chunk({ role: "assistant" });
      for (const p of text ? pieces(text, 6) : []) { if (sent++ >= hang) return; await chunk({ content: p }); }
      for (const [i, c] of calls.entries()) {
        await chunk({ tool_calls: [{ index: i, id: c.id, type: "function", function: { name: c.name, arguments: "" } }] });
        for (const p of pieces(c.args, 3)) await chunk({ tool_calls: [{ index: i, function: { arguments: p } }] });
      }
      await chunk({}, calls.length ? "tool_calls" : "stop"); await send("data: [DONE]\n\n"); r.end();
    });
  });
  await new Promise<void>(res => server.listen(0, "127.0.0.1", () => res())); const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}/v1`, port, seen, server, close: () => new Promise<void>(res => { server.closeAllConnections?.(); server.close(() => res()); }) };
}
