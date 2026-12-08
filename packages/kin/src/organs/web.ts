// Kin picks the web search provider, holds its key and makes every request herself. An organ's web tools (Hermes's
// web_search and web_extract) run inside the fence with no network and no key: their provider address points at a
// relay on the organ's own loopback, and each request the relay gets is handed to Kin, who checks it and sends it on.
//
//   What Kin checks per request: a web call she opened is in flight (one-time path prefix), the path is one this
//   provider uses for that tool, every page an extract asks for is one her Gate already allowed, the body is small,
//   and the answer is not a redirect. Then she adds the key (only here, only in a header, only to this provider's host).
//
// Providers: Tavily (search and extract; your key, or Tavily's keyless tier) and SearXNG (search; your own instance,
// no key). Both let Hermes's provider address be set, which is what makes the relay possible without touching its code.
import type { CoreBridge, Effect } from "../core.ts";
import { remember } from "../memory.ts";
import { checkEndpoint, isPrivateHost } from "../auth/accounts.ts";
import type { Keyring } from "../auth/keyring.ts";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type WebProviderId = "tavily" | "searxng";
export interface WebProviderInfo { id: WebProviderId; name: string; base?: string; key: "optional" | "none"; search: string; extract?: string; method: "GET" | "POST" }
export const WEB_PROVIDERS: Record<WebProviderId, WebProviderInfo> = {
  tavily: { id: "tavily", name: "Tavily", base: "https://api.tavily.com", key: "optional", search: "/search", extract: "/extract", method: "POST" },
  searxng: { id: "searxng", name: "SearXNG (your instance)", key: "none", search: "/search", method: "GET" },
};
export interface WebChoice { provider: WebProviderId; base?: string }
export const webKeyId = (p: WebProviderId) => `web:${p}`;

/** web.json in Kin's home: which provider and where. Never the key (that is in the keyring). */
export function loadWebChoice(home: string, env: NodeJS.ProcessEnv = process.env): WebChoice | undefined {
  const p = env.ELAKYN_WEB; if (p === "off") return undefined;
  if (p && p in WEB_PROVIDERS) return { provider: p as WebProviderId, base: env.ELAKYN_WEB_URL };
  try { const j = JSON.parse(readFileSync(join(home, "web.json"), "utf8")); if (j?.provider in WEB_PROVIDERS) return { provider: j.provider, base: j.base }; } catch {}
  return undefined;
}
export function saveWebChoice(home: string, c: WebChoice | undefined) {
  mkdirSync(home, { recursive: true, mode: 0o700 }); const f = join(home, "web.json"), t = `${f}.${process.pid}.tmp`;
  writeFileSync(t, JSON.stringify(c ?? { provider: "off" }), { mode: 0o600 }); renameSync(t, f);
}

/** A page Kin will let an extract ask for: http(s), not this machine, a private network or a cloud metadata address. */
export function publicWebUrl(u: string): string {
  let url: URL; try { url = new URL(u); } catch { throw new Error(`not a web address: ${String(u).slice(0, 80)}`); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`not a web address: ${String(u).slice(0, 80)}`);
  if (url.username || url.password) throw new Error("a web address with a login in it");
  const h = url.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateHost(u) || /^(0\.|169\.254\.|fe80:|fc|fd|::$|0\.0\.0\.0$)/i.test(h) || h === "metadata.google.internal") throw new Error(`that page is on a private network: ${h}`);
  return url.href;
}

interface Open { tool: "web_search" | "web_extract"; urls: Set<string>; used: number }
export interface RelayRequest { nonce: string; provider: string; method: string; path: string; query: string; body: string; content_type: string }
export interface RelayAnswer { status: number; body: string; content_type: string }

export class WebAccess {
  readonly provider: WebProviderInfo; readonly base: string;
  private keyring?: Keyring; private core: CoreBridge; private f: typeof fetch; private open = new Map<string, Open>(); private timeoutMs: number;
  constructor(o: { choice: WebChoice; keyring?: Keyring; core: CoreBridge; fetch?: typeof fetch; timeoutMs?: number }) {
    const p = WEB_PROVIDERS[o.choice.provider]; if (!p) throw new Error(`No web provider called ${o.choice.provider}`);
    const base = (o.choice.base ?? p.base ?? "").replace(/\/+$/, "");
    if (!base) throw new Error(`${p.name} needs the address of your instance.`);
    checkEndpoint(base); // https, or http only on this machine or a private network
    this.provider = p; this.base = base; this.keyring = o.keyring; this.core = o.core; this.f = o.fetch ?? fetch; this.timeoutMs = o.timeoutMs ?? 60_000;
  }
  get canExtract() { return !!this.provider.extract; }
  /** The tools this provider lets an organ offer. */
  tools(): ("web_search" | "web_extract")[] { return this.canExtract ? ["web_search", "web_extract"] : ["web_search"]; }
  /** The real host the Gate checks: the provider's, never a placeholder. */
  hostEffect(): Effect { return { t: "network", url: `${this.base}/` }; }

  /** Kin's plans for the two web tools, with the provider's real host. */
  plan(tool: string, a: Record<string, unknown>): { args: Record<string, unknown>; effects: Effect[] } {
    if (tool === "web_search") {
      const q = a.query; if (typeof q !== "string" || !q.trim()) throw new Error("query is missing");
      const args: Record<string, unknown> = { query: q }; if (typeof a.limit === "number") args.limit = Math.max(1, Math.min(20, Math.floor(a.limit)));
      return { args, effects: [this.hostEffect()] };
    }
    if (tool === "web_extract") {
      if (!this.canExtract) throw new Error(`${this.provider.name} can't read pages`);
      if (!Array.isArray(a.urls) || !a.urls.length) throw new Error("urls is missing"); if (a.urls.length > 10) throw new Error("at most 10 pages at a time");
      const urls = a.urls.map(u => publicWebUrl(String(u)));
      const args: Record<string, unknown> = { urls }; if (a.format === "markdown" || a.format === "text") args.format = a.format;
      return { args, effects: [this.hostEffect(), ...urls.map(url => ({ t: "network" as const, url }))] };
    }
    throw new Error(`no web tool called ${tool}`);
  }

  /** Start a web call: the relay answers only for this nonce, and only for these pages. */
  begin(tool: "web_search" | "web_extract", args: Record<string, unknown>): string {
    const nonce = crypto.randomUUID().replace(/-/g, "");
    this.open.set(nonce, { tool, urls: new Set(Array.isArray(args.urls) ? args.urls.map(String) : []), used: 0 }); return nonce;
  }
  end(nonce: string) { this.open.delete(nonce); }

  /** One request from an organ's relay. Everything is checked before anything leaves this machine. */
  async relay(r: RelayRequest): Promise<RelayAnswer> {
    const no = (status: number, why: string): RelayAnswer => { this.core.journal("web.refused", { provider: this.provider.id, path: String(r?.path).slice(0, 80), why });
      return { status, body: JSON.stringify({ error: why }), content_type: "application/json" }; };
    const call = this.open.get(String(r?.nonce)); if (!call) return no(403, "no web call in flight");
    if (r.provider !== this.provider.id) return no(403, "not the provider Kin chose");
    const want = call.tool === "web_search" ? this.provider.search : this.provider.extract;
    if (!want || r.path !== want) return no(403, `not a ${call.tool.replace("_", " ")} request`);
    if (r.method !== this.provider.method) return no(405, "wrong method");
    if ((r.body ?? "").length > 1_000_000) return no(413, "too large");
    let body: any; if (this.provider.method === "POST") { try { body = JSON.parse(r.body || "{}"); } catch { return no(400, "not JSON"); } }
    if (call.tool === "web_extract") { // only the pages the Gate already allowed
      const asked: string[] = Array.isArray(body?.urls) ? body.urls.map(String) : [];
      if (!asked.length || asked.some(u => !call.urls.has(u))) return no(403, "a page the Gate didn't allow");
    }
    if (++call.used > 2) return no(429, "too many requests for one call");
    const headers: Record<string, string> = { accept: "application/json", "user-agent": "elakyn-kin" };
    let send: string | undefined;
    if (this.provider.id === "tavily") {
      // Hermes's own fields only; its Authorization header never existed here (the relay drops headers) and the key is added now
      const key = this.keyring?.get(webKeyId("tavily"));
      if (key) headers.authorization = `Bearer ${key}`; else headers["x-tavily-access-mode"] = "keyless";
      headers["content-type"] = "application/json"; delete body.api_key; send = JSON.stringify(body);
    }
    let q = ""; if (this.provider.method === "GET") { // SearXNG: only the search fields go on
      const inP = new URLSearchParams(r.query ?? ""), outP = new URLSearchParams(); for (const k of ["q", "format", "pageno"]) { const v = inP.get(k); if (v !== null) outP.set(k, v); }
      if (!outP.get("q")) return no(400, "no query"); q = `?${outP.toString()}`; }
    const url = `${this.base}${want}${q}`;
    this.core.journal("web.relay", { provider: this.provider.id, host: new URL(this.base).host, path: want, tool: call.tool, pages: call.urls.size });
    try {
      const res = await this.f(url, { method: this.provider.method, headers, body: send, redirect: "error", signal: AbortSignal.timeout(this.timeoutMs) });
      const text = (await res.text()).slice(0, 5_000_000);
      this.core.journal("web.answer", { provider: this.provider.id, status: res.status, chars: text.length });
      if (res.status === 200 && text.trim()) remember(this.core, { source: "web", key: `web:${new URL(this.base).host}${want}`, kind: "result", content: text.slice(0, 400), mission: call.tool });
      return { status: res.status, body: text, content_type: res.headers.get("content-type") ?? "application/json" };
    } catch (e: any) { return no(502, e?.name === "TimeoutError" ? "the provider didn't answer in time" : "couldn't reach the provider"); }
  }
}

/** Kin's web access from her home (web.json + keyring), or undefined when no provider is chosen. */
export function webFromHome(home: string, keyring: Keyring | undefined, core: CoreBridge, env: NodeJS.ProcessEnv = process.env): WebAccess | undefined {
  const c = loadWebChoice(home, env); if (!c) return undefined;
  try { return new WebAccess({ choice: c, keyring, core }); } catch (e: any) { core.journal("web.unusable", { provider: c.provider, why: String(e?.message ?? e) }); return undefined; }
}
