// What Kin can do right now, by ability, from live checks. The rows name abilities (brain, edit, search, run commands,
// web, sandbox, memory, this folder), never the organs underneath; /status's "Built on" section (credits.ts) and
// /status details name the open-source parts plainly. Each row is ok, warn or down with one line
// on why and one on how to fix it. Every row comes from a real check made when you ask: the brain's host is pinged,
// the organs are asked for their health and their tools, the sandbox is detected, the journal is verified. Nothing
// here is assumed. The organ behind an ability (its name and licence) is kept in `via`, for the details view only.
import type { Brain } from "./brain/brain.ts";
import { fenceFix } from "./fence.ts";
import { nameOf } from "./credits.ts";
import type { FolderTrust } from "./gate.ts";
import { isPrivateHost } from "./auth/accounts.ts";
import type { Capability } from "./organs/organ.ts";
import type { OrganRegistry } from "./organs/registry.ts";
import { WEB_PROVIDERS, type WebChoice } from "./organs/web.ts";
import { detect, type Backend, type SandboxMode } from "./sandbox.ts";
import { isOllama, ollamaContext, ollamaContextFix } from "./ollama.ts";
import { HELPER_NEEDS } from "./route.ts";

export type Level = "ok" | "warn" | "down";
export type AbilityId = "brain" | "edit" | "search" | "shell" | "web" | "fence" | "memory" | "trust";
export interface AbilityRow { id: AbilityId; title: string; status: Level; line: string; fix?: string; via?: string }

export const ABILITY_TITLES: Record<AbilityId, string> = {
  brain: "Brain", edit: "Edit files", search: "Search the project", shell: "Run commands", web: "Web search", fence: "Sandbox", memory: "Memory", trust: "This folder",
};

/** The part behind an ability, by organ id, for the `via` lines (details only). Its licence and version are read live
 *  in credits.ts, never written here. */
export const partName = (id: string) => nameOf(id);

/** Where the fix will be read: inside the app (slash commands work) or in a shell (elakyn doctor). */
export type Where = "app" | "shell";

export interface StatusInput {
  /** The brain for the current model. May throw (a provider that isn't connected); that becomes the row. */
  brain(): Brain;
  /** May Kin reach the brain's host now? The app asks its Gate; doctor passes yes (or no for --offline). */
  allow?(url: string): Promise<boolean>;
  /** Her organs, already started. Absent when they couldn't start (why says why) or are off for this launch. */
  registry?: OrganRegistry;
  why?: string;
  sandbox: { mode: SandboxMode; unsafe?: boolean; detected?: { backend: Backend; detail: string }; escape?: { ok: boolean; detail: string } };
  web: { choice?: WebChoice; keySaved: boolean };
  memory: { count(): number; verifyJournal(): boolean } | { error: string };
  /** Where this folder stands with the Gate (gate.folder(cwd)). Adds the "This folder" row when given. */
  trust?: FolderTrust;
  where?: Where;
  /** A Hermes helper may take jobs on this model: on Ollama, the row warns when the window Ollama really loads it with
   *  is under Hermes's floor. fetch: how that is read (a stub in tests). */
  hermes?: boolean; fetch?: typeof fetch;
}

const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };
const SOURCE = { byok: "your key", free: "free", musubi: "Musubi" } as const;
const say = (w: Where, app: string, shell: string) => w === "app" ? app : shell;

/** A raw reason an organ isn't working, turned into a plain line and fix that name no organ. */
export function plainWhy(raw: string | undefined, w: Where = "app"): { status: Level; line: string; fix: string } {
  const r = raw ?? "";
  if (/not trusted|isn't trusted/i.test(r)) return /you said no/i.test(r)
    ? { status: "warn", line: "you didn't trust this folder, so my tools are off here", fix: say(w, "Run /trust to be asked again.", "Open Elakyn here and run /trust to be asked again.") }
    : { status: "warn", line: "waiting: this folder isn't trusted yet", fix: say(w, "I'll ask before my tools start here. /trust asks now.", "Open Elakyn here; I ask once before my tools start.") };
  if (/chose in setup/i.test(r)) return { status: "warn", line: "off: you chose in setup not to let me use these tools", fix: "Run elakyn setup to switch them back on." };
  if (/ELAKYN_TOOLS=off|tools are off/i.test(r)) return { status: "warn", line: "off for this launch (ELAKYN_TOOLS=off)", fix: "Start Elakyn without ELAKYN_TOOLS=off." };
  if (/without a fence|needs an OS sandbox|Strict mode|UNFENCED/i.test(r))
    return { status: "down", line: "won't start without a sandbox", fix: `${fenceFix(detect().detail)}${w === "app" ? " Or start me with elakyn --unsafe." : ""}` };
  if (/isn't installed|aren't installed|can't tell which Python|ENOENT|no such file|not found|host is missing/i.test(r))
    return { status: "down", line: "the part I use for this isn't installed here", fix: "Run elakyn setup in a terminal; it shows what's missing and installs it after you say yes." };
  if (/stopped|exit|didn't answer|aren't running|killed/i.test(r))
    return { status: "down", line: "stopped working", fix: say(w, "Run /sandbox workspace to start it again, or restart Elakyn.", "It starts again the next time you open Elakyn.") };
  if (/not started/i.test(r)) return { status: "warn", line: "not started yet", fix: say(w, "It starts the first time you ask me something.", "It starts when you open Elakyn.") };
  return { status: "down", line: "didn't start", fix: say(w, "Run elakyn doctor in a terminal for the details.", "Run elakyn doctor --details to see which part failed.") };
}

async function brainRow(i: StatusInput, w: Where): Promise<AbilityRow> {
  const row = (status: Level, line: string, fix?: string, via?: string): AbilityRow => ({ id: "brain", title: ABILITY_TITLES.brain, status, line, fix, via });
  let b: Brain;
  try { b = i.brain(); } catch (e: any) { return row("down", String(e?.message ?? e).replace(/ Run \/connect.*$/, ""), say(w, "Run /connect to add a provider, or /models to pick another.", "Run elakyn auth login <provider>, or start Ollama.")); }
  // "your key" only when a key is set; a paid provider with none is "no key" (the live test showed "your key" with none)
  const label = `${b.source === "byok" && b.keyed === false ? "no key" : SOURCE[b.source]} · ${b.model}`;
  if (b.source === "musubi") { const p = await b.ping(); return row("down", `${label}: ${p.why ?? "not available"}`.replace(/ Use your own.*$/, ""), say(w, "Use your own key (/connect) or a free model such as a local Ollama (/models).", "Use your own key (elakyn auth login) or a free model such as a local Ollama.")); }
  const h = host(b.base), via = `${b.provider === "env" ? "ELAKYN_BASE_URL" : b.provider} at ${h}`;
  if (i.allow && !(await i.allow(b.base))) return row("warn", `${label}: not checked, because reaching ${h} wasn't allowed`, say(w, "Run /status again and allow it.", "Run elakyn doctor without --offline."), via);
  const p = await b.ping();
  if (!p.reached) return row("down", `${label}: can't reach ${h} (${p.why ?? "no answer"})`,
    isPrivateHost(b.base) ? "Start it (for Ollama: ollama serve), or pick another model." : say(w, "Check your connection, or pick another model with /models.", "Check your connection, or pick another model."), via);
  if ((p.status === 401 || p.status === 403) && b.keyed === false) return row("down", `${label}: ${h} wants a key`, say(w, `Run /connect ${b.provider} to add one.`, `Run elakyn auth login ${b.provider} to add one.`), via);
  if (p.status === 401 || p.status === 403) return row("down", `${label}: ${h} refused the key`, say(w, `Run /connect ${b.provider} to replace it.`, `Run elakyn auth login ${b.provider} to replace it.`), via);
  if ((p.status ?? 0) >= 500) return row("warn", `${label}: ${h} answered ${p.status}`, "It may be a passing outage. Try again in a minute.", via);
  const bare = (s: string) => s.replace(/:latest$/, "");
  if (p.models?.length && !p.models.some(m => bare(m) === bare(b.model) || bare(m).endsWith("/" + bare(b.model))))
    return row("warn", `${label}: ${h} answers, but doesn't list this model`, say(w, "Pick one it has with /models.", "Pick one it has: elakyn models."), via);
  if (i.hermes && isOllama(b)) { const need = HELPER_NEEDS.hermes.context, ctx = await ollamaContext(b.base, b.model, { fetch: i.fetch });
    if (ctx.n !== undefined && ctx.n < need) return row("warn", `${label} · reachable at ${h}, but Ollama runs it with ${ctx.n.toLocaleString("en-US")} tokens of context, and my Hermes helpers need ${need.toLocaleString("en-US")}`, ollamaContextFix(b.model, 65_536), via); }
  return row("ok", `${label} · reachable at ${h}`, undefined, via);
}

async function handRows(i: StatusInput, w: Where): Promise<AbilityRow[]> {
  const caps: [AbilityId & Capability, string][] = [["edit", "write and change files"], ["search", "read and search files"], ["shell", "run commands"]];
  const reg = i.registry, health = reg ? await reg.health() : {};
  const unfencedFix = i.sandbox.mode === "off" ? say(w, "Turn the sandbox on with /sandbox workspace.", "Turn the sandbox on: /sandbox workspace in the app.") : fenceFix(detect().detail);
  return caps.map(([cap, what]) => {
    const title = ABILITY_TITLES[cap];
    if (!reg) { const p = plainWhy(i.why, w); return { id: cap, title, status: p.status, line: p.line, fix: p.fix, via: i.why ? `not running: ${i.why}` : undefined }; }
    const organs = reg.route(cap), tools = reg.tools(cap);
    if (!tools.length) {
      const raw = reg.weaker()[0]?.why ?? Object.values(health).flatMap(h => Object.values(h.missing ?? {}))[0] ?? "nothing I have offers it";
      const p = plainWhy(raw, w); return { id: cap, title, status: p.status, line: p.line, fix: p.fix, via: `not running: ${raw}` };
    }
    const fenced = organs.every(o => health[o.id]?.fenced);
    const via = `${organs.map(o => partName(o.id)).join(", ")}, running ${fenced ? "fenced" : "unfenced"}`;
    return fenced ? { id: cap, title, status: "ok", line: `ready: I can ${what}, inside the sandbox`, via }
      : { id: cap, title, status: "warn", line: `ready, but not fenced: only my Gate stands between it and your files`, fix: unfencedFix, via };
  });
}

function webRow(i: StatusInput, w: Where): AbilityRow {
  const title = ABILITY_TITLES.web, c = i.web.choice;
  if (!c) return { id: "web", title, status: "warn", line: "off: no search provider chosen", fix: say(w, "Turn it on with /web tavily or /web searxng <your instance>.", "Turn it on in the app: /web tavily or /web searxng <your instance>.") };
  const p = WEB_PROVIDERS[c.provider];
  // never the key itself: only whether one is saved
  const which = c.provider === "tavily" ? `${p.name}, ${i.web.keySaved ? "your key is saved" : "keyless tier (no key saved)"}` : `${p.name} at ${host(c.base ?? "?")}`;
  if (!i.registry) { const q = plainWhy(i.why, w); return { id: "web", title, status: q.status, line: `${which}; ${q.line}`, fix: q.fix, via: i.why ? `not running: ${i.why}` : undefined }; }
  const organs = i.registry.route("web"), tools = i.registry.tools("web").map(t => t.name);
  if (!tools.includes("web_search")) {
    const raw = i.registry.weaker()[0]?.why ?? "my search tool didn't load"; const q = plainWhy(raw, w);
    return { id: "web", title, status: "down", line: `${which}; ${q.line === "didn't start" ? "my search tool didn't load" : q.line}`, fix: q.fix, via: `not running: ${raw}` };
  }
  return { id: "web", title, status: "ok", line: `${which}; each search asks before it reaches ${c.provider === "tavily" ? "api.tavily.com" : host(c.base ?? "")}`,
    via: `${organs.map(o => partName(o.id)).join(", ")} runs the search with no network; I make the request and add the key` };
}

function fenceRow(i: StatusInput, w: Where): AbilityRow {
  const title = ABILITY_TITLES.fence, { mode, unsafe } = i.sandbox, d = i.sandbox.detected ?? detect(true);
  const name = d.backend === "bwrap" ? "bubblewrap" : d.backend === "seatbelt" ? "Seatbelt" : "none";
  if (mode === "off") return { id: "fence", title, status: "warn", line: "off: commands run with your full access, and only my Gate stands in the way", fix: say(w, "Turn it on with /sandbox workspace.", "Turn it on: /sandbox workspace in the app, or \"sandbox\": \"workspace\" in ~/.elakyn/tui.json.") };
  if (d.backend === "none") {
    const reason = d.detail.replace(/\s*\(.*\)$/, "");
    if (unsafe && mode !== "strict") return { id: "fence", title, status: "warn", line: `no OS sandbox (${reason}); running unfenced for this launch (--unsafe)`, fix: fenceFix(d.detail) };
    return { id: "fence", title, status: "down", line: `no OS sandbox (${reason}), so my tools won't start`, fix: fenceFix(d.detail) };
  }
  if (i.sandbox.escape && !i.sandbox.escape.ok) return { id: "fence", title, status: "down", line: `${name} (${mode}): ${i.sandbox.escape.detail}`, fix: "Run elakyn doctor --json and file an issue with the output." };
  return { id: "fence", title, status: "ok", line: `${name} (${mode})${i.sandbox.escape ? `: ${i.sandbox.escape.detail}` : ""}`, via: d.detail };
}

function memoryRow(i: StatusInput): AbilityRow {
  const title = ABILITY_TITLES.memory, m = i.memory;
  if ("error" in m) return { id: "memory", title, status: "down", line: m.error, fix: "Restore ~/.elakyn/journal.jsonl from a backup; I won't wake on an altered journal." };
  if (!m.verifyJournal()) return { id: "memory", title, status: "down", line: "the journal was altered", fix: "Restore ~/.elakyn/journal.jsonl from a backup; I won't trust it until then." };
  const n = m.count(); return { id: "memory", title, status: "ok", line: `${n} ${n === 1 ? "memory" : "memories"}, journal intact` };
}

function trustRow(t: FolderTrust, w: Where): AbilityRow {
  const title = ABILITY_TITLES.trust;
  if (t.state === "always") return { id: "trust", title, status: "ok", line: `trusted, remembered${t.at ? ` since ${t.at.slice(0, 10)}` : ""}: my tools start here without asking`, fix: say(w, "/trust revoke forgets it.", "elakyn trust --revoke forgets it."), via: "kept in ~/.elakyn/trusted.json (mine, not any organ's)" };
  if (t.state === "once") return { id: "trust", title, status: "ok", line: "trusted for this launch: I'll ask again next time", fix: say(w, "/trust revoke takes it back now.", "") };
  if (t.state === "denied") return { id: "trust", title, status: "warn", line: "not trusted: you said no, so my tools stay off here this launch", fix: say(w, "Run /trust to be asked again.", "Open Elakyn here and run /trust.") };
  return { id: "trust", title, status: "warn", line: t.changed ? "trusted before, but files that make tools run code changed since, so I'll ask again" : "not trusted yet: I ask once before my tools start here", fix: say(w, "/trust asks now.", "Open Elakyn here; I ask once before my tools start.") };
}

/** Every ability, in order, from live checks. */
export async function abilities(i: StatusInput): Promise<AbilityRow[]> {
  const w = i.where ?? "app";
  const [brain, hands] = await Promise.all([brainRow(i, w), handRows(i, w)]);
  return [brain, ...hands, webRow(i, w), fenceRow(i, w), memoryRow(i), ...(i.trust ? [trustRow(i.trust, w)] : [])];
}

/** For the details view and setup: which part provides each ability, and whether it runs fenced. */
export async function underneath(registry: OrganRegistry | undefined, why?: string): Promise<string[]> {
  if (!registry) return [`Edit, search, shell: not running (${why ?? "not started"})`];
  const health = await registry.health(), out: string[] = [];
  const words: Record<Capability, string> = { edit: "edit", search: "search", shell: "shell", web: "web", media: "images", other: "other" };
  for (const [id, h] of Object.entries(health)) {
    const caps = (["edit", "search", "shell", "web", "media", "other"] as Capability[]).filter(c => registry.route(c).some(o => o.id === id));
    const what = caps.length ? caps.map(c => words[c]).join(", ") : "nothing right now";
    out.push(h.ok ? `${what[0].toUpperCase() + what.slice(1)}: provided by ${partName(id)}, running ${h.fenced ? "fenced" : "unfenced"}` : `${partName(id)}: not running (${h.why})`);
  }
  return out;
}

/** The marks for a row, for plain terminals. */
export const LEVEL_MARK: Record<Level, string> = { ok: "✓", warn: "⚠", down: "✗" };
