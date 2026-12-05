// A placeholder for a future, optional Musubi subscription. It is an interface only: there is no Musubi service yet,
// so this brain makes no network call, holds no key and never pretends to answer. Picking it says so plainly.
// Elakyn never needs it: your own key or a free model always works without it.
import { type Brain, BrainError, type ChatRequest, type ChatResult, type Ping } from "./brain.ts";

/** What a Musubi plan would have to provide. Nothing implements it yet. */
export interface MusubiPlan {
  /** Signed in and paid up. */
  active: boolean;
  /** Models the plan offers, named musubi/<model>. */
  models: string[];
  /** An OpenAI-compatible base URL Kin would call, with a short-lived token Kin holds (never an organ). */
  endpoint?: { base: string; token(): Promise<string> };
}

export const MUSUBI_NOT_YET = "The Musubi subscription isn't available yet. Use your own key (/connect) or a free model such as a local Ollama.";

export function musubiStatus(plan?: MusubiPlan): { available: boolean; why: string } {
  if (!plan || !plan.active || !plan.endpoint) return { available: false, why: MUSUBI_NOT_YET };
  return { available: true, why: "Musubi plan active" };
}

export class MusubiBrain implements Brain {
  readonly source = "musubi" as const; readonly provider = "musubi"; readonly base = ""; readonly model: string;
  constructor(model: string) { this.model = model; }
  async chat(_req: ChatRequest): Promise<ChatResult> { throw new BrainError(MUSUBI_NOT_YET); }
  /** There is nothing to reach yet, so nothing is called. */
  async ping(): Promise<Ping> { return { reached: false, why: MUSUBI_NOT_YET }; }
}
