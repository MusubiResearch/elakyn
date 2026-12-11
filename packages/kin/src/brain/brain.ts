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
  /** Whether a key goes with each call (false: none is set). Lets /status say "no key" instead of "your key". */
  readonly keyed?: boolean;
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

/** What went wrong with a call, so the advice can fit: no key sent, a key refused, out of quota or on the wrong plan,
 *  rate limited, the host not answering, the host failing, or something else. */
export type BrainErrorKind = "no-key" | "bad-key" | "quota" | "rate" | "unreachable" | "server" | "other";
export class BrainError extends Error {
  status?: number; kind: BrainErrorKind; provider?: string;
  constructor(message: string, status?: number, kind: BrainErrorKind = "other", provider?: string) { super(message); this.status = status; this.kind = kind; this.provider = provider; }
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

/** The most an error body is read (a provider's JSON error can be long; we parse all of it, then keep one line). */
export const MAX_ERROR_BODY = 16_384;
/** Cut a provider's message to about n characters at a word boundary, so a URL in it is never cut in the middle. */
export function cutWords(s: string, n = 500): string {
  const t = s.replace(/\s+/g, " ").trim(); if (t.length <= n) return t;
  const head = t.slice(0, n + 1), sp = head.lastIndexOf(" ");
  return (sp > n / 2 ? head.slice(0, sp) : t.slice(0, n)).replace(/[\s,;:.(]+$/, "") + "…";
}
// Quota or plan, not a passing rate limit: a 402, or words providers use for "you need to pay / sign up / upgrade".
// OpenCode Zen's free models answer FreeUsageLimitError outside the OpenCode app; OpenAI says insufficient_quota.
const QUOTA = /FreeUsageLimit|insufficient_quota|quota|billing|credit balance|out of credits|payment required|subscribe|subscription|upgrade your plan|plan limit|usage limit/i;
/** Read a provider's error body (JSON or text) into one cleaned line and the provider's own error type, if it gave one. */
export function errorText(body: string): { msg: string; type: string } {
  let msg = "", type = "";
  try { const j = JSON.parse(body); const e = j?.error;
    msg = String((typeof e === "object" && e ? e.message ?? e.error : e) ?? j?.message ?? j?.detail ?? "");
    type = String((typeof e === "object" && e ? e.type ?? e.code : "") || j?.type || j?.code || ""); if (type === "error") type = "";
  } catch { msg = /^\s*</.test(body) ? "" : body; } // an HTML error page says nothing useful
  return { msg: cutWords(redactSecrets(msg.replace(/[\u0000-\u001f\u007f]+/g, " "))), type: redactSecrets(type).slice(0, 60) };
}
/** Which kind of failure a status and message are. keyed: did this call carry a key? */
export function kindOf(status: number | undefined, text: string, keyed: boolean): BrainErrorKind {
  if (status === 402 || QUOTA.test(text)) return "quota";
  if (status === 401 || status === 403) return keyed ? "bad-key" : "no-key";
  if (status === 429) return "rate";
  if (status && status >= 500) return "server";
  return "other";
}
/** A short, key-free description of a failed answer. who: how to name the model; keyed: whether a key was sent. */
export async function failure(r: Response, who: string, o: { keyed?: boolean; provider?: string } = {}): Promise<BrainError> {
  let body = "";
  try { // the whole body up to MAX_ERROR_BODY, read in pieces, so a long JSON error still parses
    const reader = r.body?.getReader(); const dec = new TextDecoder();
    if (reader) { for (;;) { const { done, value } = await reader.read(); if (done) break; body += dec.decode(value, { stream: true }); if (body.length >= MAX_ERROR_BODY) { body = body.slice(0, MAX_ERROR_BODY); try { await reader.cancel(); } catch {} break; } } }
  } catch {}
  const { msg, type } = errorText(body), kind = kindOf(r.status, `${type} ${msg}`, !!o.keyed);
  const why = { quota: "says this account can't use it (quota or plan)", "bad-key": "refused the key", "no-key": "wants a key", rate: "is rate limiting us", server: `had a problem (${r.status})`, other: `answered ${r.status}`, unreachable: "didn't answer" }[kind];
  // no key ever appears here: we only echo the provider's own message, with anything key-shaped removed
  return new BrainError(`${who} ${why}${msg ? `: ${msg}` : type ? `: ${type}` : ""}`, r.status, kind, o.provider);
}
/** A mid-stream error event, cleaned the same way. */
export function streamError(who: string, e: unknown, provider?: string): BrainError {
  const { msg, type } = errorText(JSON.stringify({ error: e })); const kind = kindOf(undefined, `${type} ${msg}`, true);
  return new BrainError(`${who} stopped: ${msg || type || "error"}`, undefined, kind === "other" ? "other" : kind, provider);
}

const isZen = (provider?: string, base?: string) => provider === "opencode" || /(^|\.)opencode\.ai$/.test((() => { try { return new URL(base ?? "").hostname; } catch { return ""; } })());
/** What to do about a failed call, in Kin's words, for the kind of failure it was. Never mentions a key's value. */
export function brainAdvice(e: unknown, o: { provider?: string; base?: string; model?: string } = {}): string {
  const be = e instanceof BrainError ? e : undefined, provider = be?.provider ?? o.provider;
  const kind: BrainErrorKind = be?.kind ?? (isNetworkError(e) ? "unreachable" : "other");
  const name = provider && provider !== "env" ? provider : "the provider";
  const connect = provider && provider !== "env" ? `/connect ${provider}` : "/connect";
  if (kind === "quota" && isZen(provider, o.base)) return "OpenCode Zen needs an API key for Kin; free models only work inside the OpenCode app. Add one with /connect or `elakyn auth login`.";
  switch (kind) {
    case "quota": return `This account is out of quota or its plan doesn't cover this model. Add credit or a key with a plan that does (${connect}), or pick another model with /models.`;
    case "no-key": return isZen(provider, o.base) ? "OpenCode Zen needs an API key for Kin. Add one with /connect or `elakyn auth login`." : `${name} needs an API key. Add one with ${connect}, or pick a local model with /models.`;
    case "bad-key": return `${name} refused the key. Replace it with ${connect}.`;
    case "rate": return "It's rate limiting us. Wait a minute and try again, or pick another model with /models.";
    case "server": return "It may be a passing outage. Try again in a minute, or pick another model with /models.";
    case "unreachable": return o.base && isPrivateBase(o.base) ? "Start it (for Ollama: ollama serve), or pick another model with /models." : "Check your connection, or pick another model with /models.";
    default: return "Check /status, or pick another model with /models.";
  }
}
export const isNetworkError = (e: any) => !(e instanceof BrainError) && (e?.name === "TypeError" || e?.name === "TimeoutError" || /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket|network/i.test(String(e?.message ?? "") + String(e?.cause?.code ?? "")));
const isPrivateBase = (u: string) => { try { const h = new URL(u).hostname; return h === "localhost" || /^(127\.|10\.|192\.168\.)/.test(h) || h === "::1" || h === "[::1]"; } catch { return false; } };
