// One Body: Kin is the only mind. A harness she absorbs (Hermes, later OpenCode) becomes an organ: a set of tools with
// no loop, no memory and no voice of its own. The user never talks to an organ, and an organ never asks the user
// anything. Every call reaches it through the registry, which runs Kin's Gate first; the organ itself runs inside the
// fence. An organ that's missing or down makes Kin weaker, not broken: its tools drop out and health says why.
import type { Effect } from "../core.ts";

/** What a tool is for. Kin routes by this, never by which organ (brand) offers it. */
export type Capability = "edit" | "search" | "shell" | "web" | "media" | "other";
export const CAPABILITIES: Capability[] = ["edit", "search", "shell", "web", "media", "other"];

/** What Kin will do before a call: the arguments it actually sends (paths made absolute, risky ones dropped) and the
 *  effects her Gate must allow. A plan with no effects is refused: every call has to pass the Gate. */
/** preview: what a file edit would change, shown on the approval card so you see the exact change you're allowing. It is
 *  only shown, never journaled, and never decides anything: the Gate still checks the write effect itself. */
export interface CallPlan { args: Record<string, unknown>; effects: Effect[]; preview?: EditPreview }
export interface EditPreview { path: string; before: string; after: string }

export interface OrganTool {
  name: string;
  description: string;
  /** JSON Schema for the arguments, as the organ reports it (minus anything Kin strips). */
  parameters: Record<string, unknown>;
  capability: Capability;
  /** Kin-side, never the organ's word: turns arguments into effects for the Gate. Throws to refuse the call. */
  plan(args: Record<string, unknown>, cwd: string): CallPlan;
  /** The audit's verdict on this tool (docs/research/organ-audit-hermes.md): kept as it is, or adapted with Kin's rules
   *  on top; note says how. Shown in /status details. */
  audit?: "keep" | "adapt"; note?: string;
}

export interface ToolOutput { ok: boolean; text: string }

export interface OrganHealth {
  ok: boolean;
  /** Running inside an OS sandbox. false only when the user chose that (--unsafe, or the sandbox off). */
  fenced: boolean;
  /** One plain line on what's wrong (or right). Kept internal: Kin decides what, if anything, the user hears. */
  why: string;
  tools: string[];
  /** Tools it would offer but can't here, with the reason (a missing key, an import that failed). */
  missing?: Record<string, string>;
}

export interface Organ {
  /** Internal id for the journal and the provenance views (/status, an expanded tool row, the sidebar's agents and the
   *  read-only agent view). Never used to route, and never in the chat text: the model never learns which organ ran. */
  readonly id: string;
  /** The fence it was started in, once started: which sandbox and mode. Recorded in the journal with every call. */
  readonly fence?: { backend: string; mode: string };
  /** Its version as it reports it once started (for Hermes, what its own package metadata says). */
  readonly version?: string;
  start(): Promise<void>;
  list_tools(): Promise<OrganTool[]>;
  /** Raw and ungated. Only the registry calls this, after the Gate said yes. */
  call_tool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolOutput>;
  health(): Promise<OrganHealth>;
  stop(): Promise<void>;
}
