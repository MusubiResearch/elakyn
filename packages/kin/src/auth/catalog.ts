// Which providers exist and how to reach them. Same source OpenCode uses (models.dev), cached for a day;
// a small built-in list keeps /connect working offline. Kin's loop speaks the OpenAI chat API, so every entry
// resolves to an OpenAI-compatible base URL.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface ModelInfo { id: string; name: string; context?: number; output?: number; cost?: { input?: number; output?: number }; tools?: boolean; reasoning?: boolean }
export interface ProviderInfo { id: string; name: string; base: string; env: string[]; local?: boolean; doc?: string; models: Record<string, ModelInfo>; popular?: number }

// Native SDK providers that also serve the OpenAI chat API at these addresses.
const COMPAT_BASE: Record<string, string> = {
  openai: "https://api.openai.com/v1", anthropic: "https://api.anthropic.com/v1", xai: "https://api.x.ai/v1", groq: "https://api.groq.com/openai/v1",
  mistral: "https://api.mistral.ai/v1", google: "https://generativelanguage.googleapis.com/v1beta/openai", togetherai: "https://api.together.xyz/v1",
  cerebras: "https://api.cerebras.ai/v1", openrouter: "https://openrouter.ai/api/v1", deepinfra: "https://api.deepinfra.com/v1/openai", perplexity: "https://api.perplexity.ai",
};
// Shown first in /connect, in this order (the rest follow alphabetically).
const POPULAR = ["opencode", "anthropic", "openai", "google", "xai", "openrouter", "deepseek", "moonshotai", "zai", "groq", "mistral", "ollama", "lmstudio", "vllm"];
// Local runtimes: discovered by probing, no account needed.
export const LOCAL: ProviderInfo[] = [
  { id: "ollama", name: "Ollama (local)", base: "http://127.0.0.1:11434/v1", env: ["OLLAMA_API_KEY"], local: true, models: {} },
  { id: "lmstudio", name: "LM Studio (local)", base: "http://127.0.0.1:1234/v1", env: ["LMSTUDIO_API_KEY"], local: true, models: {} },
  { id: "vllm", name: "vLLM (local)", base: "http://127.0.0.1:8000/v1", env: ["VLLM_API_KEY"], local: true, models: {} },
];
const BUILTIN: ProviderInfo[] = [
  { id: "opencode", name: "OpenCode Zen", base: "https://opencode.ai/inference/openai/v1", env: ["OPENCODE_API_KEY"], models: {} },
  { id: "anthropic", name: "Anthropic", base: COMPAT_BASE.anthropic, env: ["ANTHROPIC_API_KEY"], models: {} },
  { id: "openai", name: "OpenAI", base: COMPAT_BASE.openai, env: ["OPENAI_API_KEY"], models: {} },
  { id: "google", name: "Google", base: COMPAT_BASE.google, env: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"], models: {} },
  { id: "xai", name: "xAI", base: COMPAT_BASE.xai, env: ["XAI_API_KEY"], models: {} },
  { id: "openrouter", name: "OpenRouter", base: COMPAT_BASE.openrouter, env: ["OPENROUTER_API_KEY"], models: {} },
  { id: "deepseek", name: "DeepSeek", base: "https://api.deepseek.com", env: ["DEEPSEEK_API_KEY"], models: {} },
  { id: "groq", name: "Groq", base: COMPAT_BASE.groq, env: ["GROQ_API_KEY"], models: {} },
  { id: "mistral", name: "Mistral", base: COMPAT_BASE.mistral, env: ["MISTRAL_API_KEY"], models: {} },
];

const trim = (u: string) => u.replace(/\/+$/, "");
/** Turn the models.dev document into providers Kin can talk to (unreachable shapes are skipped, not guessed). */
export function fromModelsDev(doc: any): ProviderInfo[] {
  const out: ProviderInfo[] = [];
  for (const [id, p] of Object.entries<any>(doc ?? {})) {
    const base = p.npm === "@ai-sdk/openai-compatible" && typeof p.api === "string" && !p.api.includes("${") ? p.api : COMPAT_BASE[id];
    if (!base || !/^https?:\/\//.test(base)) continue;
    const models: Record<string, ModelInfo> = {};
    for (const [mid, m] of Object.entries<any>(p.models ?? {})) {
      if (m.type && m.type !== "chat") continue; if (m.status === "deprecated") continue;
      models[mid] = { id: mid, name: m.name ?? mid, context: m.limit?.context, output: m.limit?.output, cost: m.cost ? { input: m.cost.input, output: m.cost.output } : undefined, tools: m.tool_call, reasoning: m.reasoning };
    }
    out.push({ id, name: p.name ?? id, base: trim(base), env: Array.isArray(p.env) ? p.env : [], doc: p.doc, models });
  }
  return out;
}
export class Catalog {
  private list: ProviderInfo[];
  constructor(list: ProviderInfo[] = BUILTIN) { this.list = Catalog.merge(list); }
  private static merge(list: ProviderInfo[]) {
    const by = new Map<string, ProviderInfo>(); for (const p of [...BUILTIN, ...list]) by.set(p.id, { ...by.get(p.id), ...p, models: { ...by.get(p.id)?.models, ...p.models } });
    for (const l of LOCAL) by.set(l.id, { ...l, ...(by.get(l.id) ? { name: l.name } : {}), local: true, base: by.get(l.id)?.local ? by.get(l.id)!.base : l.base, models: by.get(l.id)?.models ?? {} });
    const rank = (id: string) => { const i = POPULAR.indexOf(id); return i < 0 ? 999 : i; };
    return [...by.values()].map(p => ({ ...p, popular: rank(p.id) })).sort((a, b) => a.popular! - b.popular! || a.name.localeCompare(b.name));
  }
  /** Load the cached models.dev copy (any age) without touching the network. */
  static cached(path: string): Catalog { try { return new Catalog(fromModelsDev(JSON.parse(readFileSync(path, "utf8")))); } catch { return new Catalog(); } }
  static stale(path: string, maxAgeMs = 864e5) { try { return Date.now() - statSync(path).mtimeMs > maxAgeMs; } catch { return true; } }
  /** Refresh from models.dev. The caller asks the Gate first; the body is size-capped and parsed, never executed. */
  static async refresh(path: string, url = "https://models.dev/api.json"): Promise<Catalog> {
    const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`models.dev answered ${r.status}`);
    const text = await r.text(); if (text.length > 20_000_000) throw new Error("catalog too large"); const doc = JSON.parse(text);
    mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return new Catalog(fromModelsDev(doc));
  }
  all() { return this.list; }
  get(id: string) { return this.list.find(p => p.id === id); }
  find(q: string) { const s = q.toLowerCase(); return this.list.find(p => p.id === s || p.name.toLowerCase() === s); }
  model(ref: string): ModelInfo | undefined { const [p, ...m] = ref.split("/"); return this.get(p)?.models[m.join("/")]; }
}
