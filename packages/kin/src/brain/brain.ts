// Kin's brain: the one place a model is called. Three sources, one interface:
//   byok    the user's own key for an OpenAI-compatible API or Anthropic's Messages API
//   free    a model that costs nothing: a local runtime (Ollama, LM Studio, vLLM, any OpenAI-compatible server on this
//           machine or a private network), or a model a provider marks free (OpenRouter ":free") used with the user's key
//   musubi  a future, optional Musubi subscription. Only the interface exists; it never makes a call.
// Nous Portal is not special here: it is at most one more OpenAI-compatible endpoint the user can add, never required.
//
// The brain speaks one message shape (OpenAI-style roles, tool_calls and tool results) and each adapter translates it.
// A key only ever goes to its own provider's address, redirects are refused, and no key enters a message, an error
// string or the journal.
import { redactSecrets } from "../safety.ts";

export type Role = "system" | "user" | "assistant" | "tool";
export interface ToolCall { id: string; name: string; arguments: string }
export interface ChatMessage { role: Role; content: string; tool_calls?: ToolCall[]; tool_call_id?: string }
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export type Finish = "stop" | "tool_calls" | "length" | "aborted" | "other";
export interface ChatResult { content: string; toolCalls: ToolCall[]; finish: Finish }
export interface ChatRequest {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  /** Streams when given: each piece of text as it arrives. Tool-call arguments are never streamed out. */
  onToken?(t: string): void;
  signal?: AbortSignal;
  maxTokens?: number;
}
export type BrainSource = "byok" | "free" | "musubi";
export interface Brain {
  readonly source: BrainSource;
  readonly provider: string;
  readonly model: string;
  /** The host the brain talks to (for the Gate's network check). Empty when it makes no calls. */
  readonly base: string;
  chat(req: ChatRequest): Promise<ChatResult>;
  /** A real, cheap check that the brain's host answers (its model list), for /status and doctor. Sends the key only to
   *  its own host, exactly as chat() does, and never returns it. */
  ping(signal?: AbortSignal): Promise<Ping>;
}

/** What a ping found. reached: something answered at the host. status: its HTTP status. models: the ids it listed. */
export interface Ping { reached: boolean; status?: number; models?: string[]; why?: string }

/** GET <base>/models with the given headers; any HTTP answer counts as reached. Shared by the adapters. */
export async function pingModels(f: typeof fetch, base: string, headers: Record<string, string>, signal?: AbortSignal): Promise<Ping> {
  if (!base) return { reached: false, why: "no address" };
  try {
    const r = await f(`${base}/models`, { redirect: "error", headers, signal: signal ?? AbortSignal.timeout(6000) });
    let models: string[] | undefined;
    if (r.ok) { try { const j: any = await r.json(); const ids = (j?.data ?? j?.models ?? []).map((m: any) => m?.id ?? m?.name).filter((x: unknown) => typeof x === "string"); if (ids.length) models = ids; } catch {} }
    else { try { await r.body?.cancel(); } catch {} }
    return { reached: true, status: r.status, models };
  } catch (e: any) {
    return { reached: false, why: e?.name === "TimeoutError" || e?.name === "AbortError" ? "no answer in time" : "couldn't connect" };
  }
}

export class BrainError extends Error {
  status?: number;
  constructor(message: string, status?: number) { super(message); this.status = status; }
}

/** Read a server-sent-events body line by line. Ends quietly when the signal aborts. */
export async function* sseLines(body: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>, signal?: AbortSignal): AsyncGenerator<{ event?: string; data: string }> {
  const dec = new TextDecoder(); let buf = "", event: string | undefined;
  try {
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true }); const lines = buf.split("\n"); buf = lines.pop()!;
      for (const raw of lines) { const l = raw.replace(/\r$/, "");
        if (!l) { event = undefined; continue; }
        if (l.startsWith("event:")) { event = l.slice(6).trim(); continue; }
        if (l.startsWith("data:")) yield { event, data: l.slice(5).trim() }; }
    }
    if (buf.startsWith("data:")) yield { event, data: buf.slice(5).trim() };
  } catch (e) { if (!signal?.aborted) throw e; }
}

/** A short, key-free description of a failed answer. */
export async function failure(r: Response, who: string): Promise<BrainError> {
  let detail = ""; try { detail = (await r.text()).slice(0, 300); } catch {}
  let msg = ""; try { const j = JSON.parse(detail); msg = String(j?.error?.message ?? j?.error ?? j?.message ?? ""); } catch {}
  const why = r.status === 401 || r.status === 403 ? "refused the key" : r.status === 429 ? "is rate limiting us" : `answered ${r.status}`;
  // no key ever appears here: we only echo the provider's own message, cut short, with anything key-shaped removed
  return new BrainError(`${who} ${why}${msg ? `: ${redactSecrets(msg).slice(0, 200)}` : ""}`, r.status);
}
