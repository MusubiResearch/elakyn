// Can this model use tools for real? Hermes Agent's docs warn that small local models often fake tool calls: they
// write a JSON blob or a pretend result in the text instead of asking through the API. One short, private probe tells
// the difference: Kin offers a read_file tool and asks what is in a file only the tool can see. A real call names the
// tool with the right path in tool_calls; a faked one leaves tool_calls empty and talks about it in the text instead.
// Nothing is read: the probe stops at the request. It goes through the same brain (and so the same Gate host check)
// as every other call.
import { join } from "node:path";
import type { Brain, ToolSpec } from "./brain/brain.ts";
import type { Route } from "./auth/accounts.ts";
import { isOllama, ollamaContext } from "./ollama.ts";
import { recordToolCheck, type ModelProfile } from "./route.ts";

export type ToolCheck = { ok: true; ms: number } | { ok: false; why: "faked" | "no-call" | "wrong-args" | "error"; detail: string; ms: number };
export const PROBE_FILE = "kin-probe-7f3a.txt";
export const PROBE_TOOL: ToolSpec = { name: "read_file", description: "Read a text file in the current project and return its contents.",
  parameters: { type: "object", properties: { path: { type: "string", description: "Path of the file to read" } }, required: ["path"] } };

/** Looks like a tool call written into the text instead of made: a JSON object naming the tool, or a <tool_call> tag. */
export function looksFaked(text: string): boolean {
  return /<tool_call>|"name"\s*:\s*"read_file"|read_file\s*\(|"function"\s*:/.test(text);
}

export async function checkToolUse(brain: Brain, opts: { signal?: AbortSignal } = {}): Promise<ToolCheck> {
  const t0 = Date.now(); const ms = () => Date.now() - t0;
  try {
    const r = await brain.chat({ signal: opts.signal, tools: [PROBE_TOOL], maxTokens: 512, messages: [
      { role: "system", content: "You can call tools. When a tool is needed, call it; do not describe the call or guess its result." },
      { role: "user", content: `What is written in the file ${PROBE_FILE}? You can't know without reading it, so use the read_file tool.` } ] });
    const call = r.toolCalls.find(c => c.name === PROBE_TOOL.name);
    if (!call) return looksFaked(r.content) ? { ok: false, why: "faked", detail: r.content.slice(0, 160), ms: ms() } : { ok: false, why: "no-call", detail: r.content.slice(0, 160), ms: ms() };
    let path = ""; try { path = String(JSON.parse(call.arguments || "{}").path ?? ""); } catch {}
    return path.includes(PROBE_FILE) ? { ok: true, ms: ms() } : { ok: false, why: "wrong-args", detail: call.arguments.slice(0, 160), ms: ms() };
  } catch (e: any) { return { ok: false, why: "error", detail: String(e?.message ?? e).slice(0, 160), ms: ms() }; }
}

/** Kin's words for a failed check, for setup and /status. */
export function describeToolCheck(model: string, c: ToolCheck): string {
  if (c.ok) return `${model} can use tools.`;
  return { faked: `${model} wrote a pretend tool call instead of making one, so I can't trust it with tools.`,
    "no-call": `${model} answered without using the tool, so I can't count on it for edits or commands.`,
    "wrong-args": `${model} called the tool with the wrong arguments.`,
    error: `I couldn't finish the tool check with ${model}.` }[c.why] + " I'll still chat with it; a larger model works better for tools.";
}

/** Setup's check, kept: the verdict goes into ~/.elakyn/models.json (where hand_off and the helper choice read it),
 *  stamped with the address it was made against, so a new model or base URL doesn't inherit it. For Ollama the window it
 *  really loaded the model with is kept too (the check just loaded it), so a model under a helper's floor doesn't qualify. */
export async function keepToolCheck(home: string, ref: string, route: Route, check: ToolCheck, o: { local?: boolean; fetch?: typeof fetch } = {}): Promise<ModelProfile> {
  const context = isOllama(route) ? (await ollamaContext(route.base, route.model, { fetch: o.fetch })).n : undefined;
  return recordToolCheck(join(home, "models.json"), ref, route.base, check, { local: o.local, context });
}
