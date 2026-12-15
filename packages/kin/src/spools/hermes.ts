// Hermes Agent as one of Kin's helpers: its own agent loop (`hermes acp`), running on the model KIN picks, not one
// Hermes chose. This is the other half of how Hermes serves her: as an organ (organs/hermes.ts) Kin calls its tools one
// by one; as a helper it takes a whole job, works it through, and reports back to her.
//
// Kin stays in charge:
//   - Model: Kin writes the helper's config from her own Route (provider, base, model). A key, if the model has one,
//     never reaches Hermes: its base_url is a lease on Kin's key relay (auth/keyrelay.ts) and its key is a placeholder;
//     the relay adds the real key (Hermes's active account, else Kin's login) on Kin's side of the fence. Every side job Hermes runs for itself (compression,
//     titles, its own approvals and judge) uses that same model, so nothing is sent to a provider you didn't pick.
//   - Edits: every write arrives as an ACP permission request and goes through her Gate (AcpSpool.permission).
//   - Commands: Hermes runs commands it thinks are safe without asking anyone, which would slip past the Gate. So the
//     helper has no shell: a deny rule blocks every terminal command before Hermes's own approval logic runs. Kin
//     keeps the shell herself, where each command is asked. (A later step can route commands back through her.)
//   - Fence: it runs in the OS fence like every spool. It needs the network to reach its model, so the fence leaves
//     the network on (the per-host allowlist on the roadmap will narrow it to the model's host). Your keys, SSH
//     folder and ~/.elakyn stay hidden; Hermes's own state lives in a folder Kin made for it.
// Hermes needs a model with at least 64K tokens of context. For Ollama, Kin tells Hermes the window Ollama really
// gives the model (ollama.ts): its OpenAI-style endpoint ignores a requested num_ctx, so asking for 64K was a fiction.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findHermes } from "../organs/hermes.ts";
import { AcpSpool, type AcpOptions } from "./acp.ts";
import { harnessState, installRoot, modeFrom, type SandboxMode } from "../sandbox.ts";
import { hasSecret, resolveBin } from "../safety.ts";
import type { Lease } from "../auth/keyrelay.ts";
import type { Route } from "../auth/accounts.ts";
import { isOllama, ollamaContextFix } from "../ollama.ts";

export const HERMES_MIN_CONTEXT = 64_000, HERMES_OLLAMA_CTX = 65_536;
/** Hermes's side jobs; each is pinned to the main model (Hermes's default would try OpenRouter, then Nous). */
export const HERMES_AUX = ["vision", "web_extract", "compression", "skills_hub", "approval", "mcp", "title_generation", "memory_query_rewrite",
  "tts_audio_tags", "triage_specifier", "kanban_decomposer", "profile_describer", "goal_judge", "curator", "monitor", "background_review", "moa_reference", "moa_aggregator"];

const q = (s: string | number) => JSON.stringify(s); // a JSON string is a valid YAML scalar

/** The helper's config.yaml: Kin's model, no key, no shell, side jobs on the same model. context: for Ollama, the window
 *  Ollama really loads the model with (ollamaContext), never a number Kin only asked for. */
export function hermesHelperConfig(r: Route, level: "guarded" | "trusted" | "wild" = "guarded", ollama = isOllama(r), context?: number): string {
  const model = r.model.includes("/") && r.provider !== "env" && r.model.startsWith(r.provider + "/") ? r.model.slice(r.provider.length + 1) : r.model;
  return [
    "# Written by Elakyn for Kin's Hermes helper. Kin rewrites it each time she starts the helper.",
    "model:", "  provider: custom", `  base_url: ${q(r.base.replace(/\/+$/, ""))}`, `  default: ${q(model)}`,
    ...(ollama && context ? [`  context_length: ${context}`, `  ollama_num_ctx: ${context}`] : []),
    // guarded and trusted: no shell (a deny rule blocks every command before Hermes's own approval logic).
    // wild: you said yes to Hermes's guards coming off for this job; its own hardline blocklist still holds, and
    // Kin's walls (the arena, the OS sandbox, the diff at the Gate) hold around it.
    ...(level === "wild" ? ["approvals:", `  mode: ${q("off")}`] : ["approvals:", "  mode: manual", "  deny:", `    - ${q("*")}`]),
    "auxiliary:", ...HERMES_AUX.flatMap(a => [`  ${a}:`, "    provider: main"]),
    "",
  ].join("\n");
}

export function hermesHelper(o: Omit<AcpOptions, "id" | "command" | "model"> & { route: Route; home: string; bin?: string; sandboxMode?: SandboxMode; unsafe?: boolean; level?: "guarded" | "trusted" | "wild"; checkpoint?: { socket: string; port?: number };
  /** For Ollama: the context Ollama really gives the model (ollamaContext). Under Hermes's floor, the helper doesn't start. */ context?: number;
  /** A lease on Kin's key relay for a keyed model: Hermes is pointed at it with a placeholder key. Required when the route has a key. */ lease?: Lease }) {
  if (o.level === "wild" && (o.unsafe || o.sandboxMode === "off")) throw new Error("Wild mode never runs unfenced: it needs the OS sandbox on (or a remote box).");
  if (o.route.key && !o.lease) throw new Error("A key reaches Hermes only through Kin's key relay. Give the helper a lease.");
  if (isOllama(o.route) && o.context !== undefined && o.context < HERMES_MIN_CONTEXT)
    throw new Error(`Ollama runs ${o.route.model} with ${o.context.toLocaleString("en-US")} tokens of context, and Hermes needs ${HERMES_MIN_CONTEXT.toLocaleString("en-US")}. ${ollamaContextFix(o.route.model, HERMES_OLLAMA_CTX)}`);
  mkdirSync(o.home, { recursive: true, mode: 0o700 });
  const seen: Route = o.lease ? { provider: o.route.provider, model: o.route.model, base: o.lease.base } : { ...o.route, key: undefined };
  writeFileSync(join(o.home, "config.yaml"), hermesHelperConfig(seen, o.level, isOllama(o.route), o.context) /* the real address, not the relay's */, { mode: 0o600 });
  const command = o.bin ?? process.env.ELAKYN_HERMES ?? "hermes";
  let readable: string[] = []; try { readable = [installRoot(resolveBin(command, o.cwd))]; } catch {}
  // Hermes 1.0's launcher finds its packages under <HERMES_HOME>/installs and takes a lock there. The helper's
  // HERMES_HOME is its own folder, so it gets a link to Hermes's installs, and the fence lets it write only that
  // install's locks and leases (see organs/hermes.ts findHermes).
  const extraState: string[] = [];
  try { const f = findHermes(o.cwd, process.env, command);
    if (f.state) { symlinkSync(dirname(f.state), join(o.home, "installs"));
      for (const d of ["locks", "leases"]) { mkdirSync(join(f.state, d), { recursive: true }); extraState.push(join(f.state, d)); }
      readable.push(...[f.src, dirname(dirname(f.python)), f.state].filter((x): x is string => !!x), ...f.readable); } } catch {}
  // the placeholder only (Hermes's custom provider wants some key); the real one stays with Kin. Nothing in o.env may
  // carry a key either: it is checked here, so a caller can't slip one in.
  for (const [k, v] of Object.entries(o.env ?? {})) if (hasSecret(v) || (o.route.key && v.includes(o.route.key))) throw new Error(`${k} looks like a key; keys reach Hermes only through Kin's key relay`);
  const env: Record<string, string> = { HERMES_HOME: o.home, PYTHONUNBUFFERED: "1", ...(o.lease ? { OPENAI_API_KEY: o.lease.key } : {}), ...o.env };
  const sandbox = o.sandbox ?? { mode: o.sandboxMode ?? modeFrom(process.env.ELAKYN_SANDBOX), network: true, state: [o.home, ...harnessState("hermes"), ...extraState], readable, unsafe: o.unsafe, checkpoint: o.checkpoint };
  return new AcpSpool({ ...o, id: "hermes", command, args: ["acp"], env, sandbox });
}

/** A helper on another machine: `hermes acp` over SSH, so a bigger box (say, one running qwen3:14b) does the work while
 *  Kin stays here. Its edits still come back to her Gate as ACP permission requests. The remote folder is the helper's
 *  workspace there; Kin brings changes home only through the diff you approve. The host comes from your SSH config. */
export function remoteHelper(o: Omit<AcpOptions, "id" | "command" | "args"> & { host: string; remoteDir: string; remoteBin?: string }) {
  if (!/^[\w.@-]+$/.test(o.host)) throw new Error(`"${o.host}" isn't a plain SSH host name`);
  if (!/^[\w./~-]+$/.test(o.remoteDir)) throw new Error(`"${o.remoteDir}" isn't a plain folder path`);
  const bin = o.remoteBin ?? "hermes"; if (!/^[\w./~-]+$/.test(bin)) throw new Error(`"${bin}" isn't a plain command`);
  return new AcpSpool({ ...o, id: `hermes@${o.host}`, command: "ssh", args: ["-T", "-o", "BatchMode=yes", o.host, `cd ${o.remoteDir} && ${bin} acp`],
    sandbox: o.sandbox ?? { mode: modeFrom(process.env.ELAKYN_SANDBOX), network: true } });
}
