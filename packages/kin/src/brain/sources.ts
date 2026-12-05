// Which brain answers for a model, and where it comes from (byok, free or musubi).
import { isPrivateHost, type Route } from "../auth/accounts.ts";
import { AnthropicBrain } from "./anthropic.ts";
import type { Brain, BrainSource } from "./brain.ts";
import { MusubiBrain } from "./musubi.ts";
import { OpenAICompatBrain } from "./openai.ts";

/** free: this machine or a private network (no account, no bill), or a model its provider marks free. */
export function sourceOf(provider: string, model: string, base: string): BrainSource {
  if (provider === "musubi") return "musubi";
  if (isPrivateHost(base)) return "free";
  if (provider === "openrouter" && model.endsWith(":free")) return "free"; // OpenRouter's free variants, used with your key
  return "byok";
}

const isAnthropic = (provider: string, base: string) => { try { return provider === "anthropic" || new URL(base).hostname === "api.anthropic.com"; } catch { return provider === "anthropic"; } };

/** A route (provider/model -> base and key, from Accounts) or the bare ELAKYN_BASE_URL fallback, as a brain. */
export function brainFor(r: Route, o: { fetch?: typeof fetch } = {}): Brain {
  const source = sourceOf(r.provider, r.model, r.base);
  if (source === "musubi") return new MusubiBrain(r.model);
  if (isAnthropic(r.provider, r.base)) return new AnthropicBrain({ model: r.model, key: r.key, base: r.base, source, provider: r.provider, fetch: o.fetch });
  return new OpenAICompatBrain({ provider: r.provider, model: r.model, base: r.base, key: r.key, source, fetch: o.fetch });
}
