// Any OpenAI-compatible chat API: OpenAI, OpenRouter, Groq, xAI, a gateway, Ollama, LM Studio, vLLM, llama.cpp.
// Streams text and tool calls (tool-call names and arguments arrive in pieces by index and are put back together here).
// Written fresh for Elakyn from the public API shape; no code copied.
import { type Brain, type BrainSource, type ChatMessage, type ChatRequest, type ChatResult, type Finish, type Ping, type ToolCall, failure, pingModels, sseLines, streamError } from "./brain.ts";

export interface OpenAICompatOptions { provider: string; model: string; base: string; key?: string; source: BrainSource; fetch?: typeof fetch }

const finishOf = (f: unknown): Finish => f === "stop" ? "stop" : f === "tool_calls" || f === "function_call" ? "tool_calls" : f === "length" ? "length" : f ? "other" : "stop";

export function toOpenAI(messages: ChatMessage[]): unknown[] {
  return messages.map(m => {
    if (m.role === "assistant" && m.tool_calls?.length) return { role: "assistant", content: m.content || null,
      tool_calls: m.tool_calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments } })) };
    if (m.role === "tool") return { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
    return { role: m.role, content: m.content };
  });
}

export class OpenAICompatBrain implements Brain {
  readonly source: BrainSource; readonly provider: string; readonly model: string; readonly base: string;
  private key?: string; private f: typeof fetch;
  constructor(o: OpenAICompatOptions) {
    this.source = o.source; this.provider = o.provider; this.model = o.model; this.base = o.base.replace(/\/+$/, ""); this.key = o.key; this.f = o.fetch ?? fetch;
  }
  get keyed() { return !!this.key; }
  ping(signal?: AbortSignal): Promise<Ping> { return pingModels(this.f, this.base, this.key ? { authorization: `Bearer ${this.key}` } : {}, signal); }
  async chat(req: ChatRequest): Promise<ChatResult> {
    const stream = !!req.onToken;
    const body: Record<string, unknown> = { model: this.model, messages: toOpenAI(req.messages), stream };
    if (req.tools?.length) body.tools = req.tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    if (req.maxTokens) body.max_tokens = req.maxTokens;
    const headers: Record<string, string> = { "content-type": "application/json", accept: stream ? "text/event-stream" : "application/json" };
    if (this.key) headers.authorization = `Bearer ${this.key}`;
    const r = await this.f(`${this.base}/chat/completions`, { method: "POST", redirect: "error", headers, body: JSON.stringify(body), signal: req.signal });
    if (!r.ok) throw await failure(r, "The model", { keyed: !!this.key, provider: this.provider });
    // some servers ignore stream:true and answer in one piece; both shapes are read
    if (!stream || !(r.headers.get("content-type") ?? "").includes("event-stream")) {
      const j: any = await r.json(); const m = j.choices?.[0]?.message ?? {};
      const content = typeof m.content === "string" ? m.content : ""; if (content && req.onToken) req.onToken(content);
      const toolCalls: ToolCall[] = (m.tool_calls ?? []).map((c: any, i: number) => ({ id: String(c.id ?? `call_${i}`), name: String(c.function?.name ?? ""), arguments: String(c.function?.arguments ?? "") }));
      return { content, toolCalls, finish: toolCalls.length ? "tool_calls" : finishOf(j.choices?.[0]?.finish_reason) };
    }
    let content = "", finish: Finish = "stop"; const calls = new Map<number, ToolCall>();
    for await (const { data } of sseLines(r.body as any, req.signal)) {
      if (!data || data === "[DONE]") continue;
      let j: any; try { j = JSON.parse(data); } catch { continue; }
      if (j.error) throw streamError("The model", j.error, this.provider);
      const ch = j.choices?.[0]; if (!ch) continue; const d = ch.delta ?? {};
      if (typeof d.content === "string" && d.content) { content += d.content; req.onToken?.(d.content); }
      for (const tc of d.tool_calls ?? []) {
        const i = typeof tc.index === "number" ? tc.index : calls.size; const c = calls.get(i) ?? { id: "", name: "", arguments: "" };
        if (tc.id) c.id = String(tc.id); if (tc.function?.name) c.name += String(tc.function.name); if (tc.function?.arguments) c.arguments += String(tc.function.arguments);
        calls.set(i, c);
      }
      if (ch.finish_reason) finish = finishOf(ch.finish_reason);
    }
    if (req.signal?.aborted) finish = "aborted";
    const toolCalls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({ ...c, id: c.id || `call_${i}` })).filter(c => c.name);
    if (toolCalls.length && finish === "stop") finish = "tool_calls";
    return { content, toolCalls, finish };
  }
}
