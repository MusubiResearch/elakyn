// Anthropic's own Messages API (x-api-key, anthropic-version), streamed. Used for the anthropic provider instead of its
// OpenAI-compatible layer, because tool use is native here. Kin's messages are translated both ways:
//   system messages      -> the top-level system string
//   assistant tool_calls -> tool_use blocks      tool results -> one user turn of tool_result blocks
// Written fresh for Elakyn from Anthropic's public API reference; no code copied.
import { type Brain, type BrainSource, type ChatMessage, type ChatRequest, type ChatResult, type Finish, type Ping, type ToolCall, failure, pingModels, sseLines, streamError } from "./brain.ts";

export const ANTHROPIC_VERSION = "2023-06-01";
export interface AnthropicOptions { model: string; key?: string; base?: string; source?: BrainSource; provider?: string; fetch?: typeof fetch; maxTokens?: number }

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown } | { type: "tool_result"; tool_use_id: string; content: string };
export function toAnthropic(messages: ChatMessage[]): { system: string; messages: { role: "user" | "assistant"; content: Block[] }[] } {
  const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n\n");
  const out: { role: "user" | "assistant"; content: Block[] }[] = [];
  const push = (role: "user" | "assistant", blocks: Block[]) => { if (!blocks.length) return; const last = out.at(-1);
    if (last && last.role === role) last.content.push(...blocks); else out.push({ role, content: blocks }); }; // the API wants turns to alternate
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") { push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id ?? "", content: m.content }]); continue; }
    if (m.role === "assistant") {
      const blocks: Block[] = m.content ? [{ type: "text", text: m.content }] : [];
      for (const c of m.tool_calls ?? []) { let input: unknown = {}; try { input = c.arguments ? JSON.parse(c.arguments) : {}; } catch { input = {}; }
        blocks.push({ type: "tool_use", id: c.id, name: c.name, input }); }
      push("assistant", blocks); continue;
    }
    push("user", [{ type: "text", text: m.content }]);
  }
  return { system, messages: out };
}
const finishOf = (s: unknown): Finish => s === "end_turn" || s === "stop_sequence" ? "stop" : s === "tool_use" ? "tool_calls" : s === "max_tokens" ? "length" : s ? "other" : "stop";

export class AnthropicBrain implements Brain {
  readonly source: BrainSource; readonly provider: string; readonly model: string; readonly base: string;
  private key?: string; private f: typeof fetch; private max: number;
  constructor(o: AnthropicOptions) {
    this.model = o.model; this.key = o.key; this.base = (o.base ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");
    this.source = o.source ?? "byok"; this.provider = o.provider ?? "anthropic"; this.f = o.fetch ?? fetch; this.max = o.maxTokens ?? 4096;
  }
  get keyed() { return !!this.key; }
  ping(signal?: AbortSignal): Promise<Ping> { return pingModels(this.f, this.base, { "anthropic-version": ANTHROPIC_VERSION, ...(this.key ? { "x-api-key": this.key } : {}) }, signal); }
  async chat(req: ChatRequest): Promise<ChatResult> {
    const { system, messages } = toAnthropic(req.messages); const stream = !!req.onToken;
    const body: Record<string, unknown> = { model: this.model, max_tokens: req.maxTokens ?? this.max, messages, stream };
    if (system) body.system = system;
    if (req.tools?.length) body.tools = req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    const headers: Record<string, string> = { "content-type": "application/json", "anthropic-version": ANTHROPIC_VERSION };
    if (this.key) headers["x-api-key"] = this.key;
    const r = await this.f(`${this.base}/messages`, { method: "POST", redirect: "error", headers, body: JSON.stringify(body), signal: req.signal });
    if (!r.ok) throw await failure(r, "Anthropic", { keyed: !!this.key, provider: this.provider });
    if (!stream || !(r.headers.get("content-type") ?? "").includes("event-stream")) {
      const j: any = await r.json(); let content = ""; const toolCalls: ToolCall[] = [];
      for (const b of j.content ?? []) { if (b.type === "text") content += b.text; if (b.type === "tool_use") toolCalls.push({ id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }); }
      if (content && req.onToken) req.onToken(content);
      return { content, toolCalls, finish: finishOf(j.stop_reason) };
    }
    let content = "", finish: Finish = "stop"; const blocks = new Map<number, { kind: string; id: string; name: string; json: string }>();
    for await (const { event, data } of sseLines(r.body as any, req.signal)) {
      let j: any; try { j = JSON.parse(data); } catch { continue; }
      const type = j.type ?? event;
      if (type === "error") throw streamError("Anthropic", j.error ?? "error", this.provider);
      if (type === "content_block_start") { const b = j.content_block ?? {}; blocks.set(j.index, { kind: b.type, id: b.id ?? "", name: b.name ?? "", json: "" });
        if (b.type === "text" && b.text) { content += b.text; req.onToken?.(b.text); } }
      else if (type === "content_block_delta") { const d = j.delta ?? {};
        if (d.type === "text_delta" && d.text) { content += d.text; req.onToken?.(d.text); }
        if (d.type === "input_json_delta") { const b = blocks.get(j.index); if (b) b.json += d.partial_json ?? ""; } }
      else if (type === "message_delta" && j.delta?.stop_reason) finish = finishOf(j.delta.stop_reason);
    }
    if (req.signal?.aborted) finish = "aborted";
    const toolCalls = [...blocks.entries()].sort((a, b) => a[0] - b[0]).filter(([, b]) => b.kind === "tool_use")
      .map(([, b]) => ({ id: b.id, name: b.name, arguments: b.json || "{}" }));
    return { content, toolCalls, finish };
  }
}
