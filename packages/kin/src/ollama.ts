// How much context Ollama really gives a model. Ollama's OpenAI-style endpoint (/v1/chat/completions), the one Hermes
// and Kin talk to, takes no context size: it loads the model with the Modelfile's num_ctx, else the server's default
// (OLLAMA_CONTEXT_LENGTH). Hermes's `ollama_num_ctx` asks for a bigger window, and that endpoint ignores it, so Hermes
// believed it had 64K while every request ran at what Ollama loaded. Kin doesn't guess: she reads the real number from
// Ollama's own API (what's loaded, from /api/ps; else the Modelfile's num_ctx, from /api/show) and tells Hermes that.
// A model under Hermes's floor doesn't qualify for it, and /status says how to get a bigger window.
// Only Kin's own process asks, and only the model's own host (the same one her brain already talks to).

export const isOllama = (r: { provider: string; base: string }) => r.provider === "ollama" || /:11434(\/|$)/.test(r.base);
export type OllamaContext = { n?: number; source: "loaded" | "modelfile" | "unknown" };
type Fetch = typeof fetch;

/** The server's root, from a base like http://127.0.0.1:11434/v1. */
export const ollamaRoot = (base: string) => base.replace(/\/+$/, "").replace(/\/v1$/, "");
const bare = (m: string) => m.replace(/^ollama\//, "").replace(/:latest$/, "");
const num = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;

/** The context Ollama gives `model` through its OpenAI-style endpoint. warm: when it isn't loaded and its Modelfile sets
 *  no num_ctx, load it (an empty /api/generate, which loads without generating) and read what Ollama chose. */
export async function ollamaContext(base: string, model: string, o: { fetch?: Fetch; signal?: AbortSignal; warm?: boolean } = {}): Promise<OllamaContext> {
  const f = o.fetch ?? fetch, root = ollamaRoot(base), want = bare(model), signal = o.signal ?? AbortSignal.timeout(10_000);
  const loaded = async () => { try { const r = await f(`${root}/api/ps`, { signal }); if (!r.ok) return undefined;
    const j: any = await r.json(); const m = (j?.models ?? []).find((x: any) => bare(String(x?.name ?? x?.model ?? "")) === want || bare(String(x?.model ?? "")) === want);
    return num(m?.context_length); } catch { return undefined; } };
  const now = await loaded(); if (now) return { n: now, source: "loaded" };
  try { const r = await f(`${root}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: want }), signal });
    if (r.ok) { const j: any = await r.json(); const n = Number(/(?:^|\n)\s*num_ctx\s+(\d+)/.exec(String(j?.parameters ?? ""))?.[1]);
      if (num(n)) return { n, source: "modelfile" }; } } catch {}
  if (o.warm) { try { const r = await f(`${root}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: want }), signal });
    await r.text(); if (r.ok) { const n = await loaded(); if (n) return { n, source: "loaded" }; } } catch {} }
  return { source: "unknown" };
}

/** How to give an Ollama model a real window of `need` tokens: a Modelfile alias (or the server-wide setting). */
export function ollamaContextFix(model: string, need: number): string {
  const m = bare(model), alias = `${m.replace(/:.*$/, "")}-${Math.round(need / 1024)}k`;
  return `Make a ${Math.round(need / 1024)}K alias: a Modelfile with "FROM ${m}" and "PARAMETER num_ctx ${need}", then ollama create ${alias} -f Modelfile and pick ollama/${alias}. Or start Ollama with OLLAMA_CONTEXT_LENGTH=${need}.`;
}
