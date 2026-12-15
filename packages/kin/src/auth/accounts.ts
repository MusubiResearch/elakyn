// /connect and /models, the OpenCode way: four ways in (saved key, environment, local runtime, custom endpoint),
// labeled accounts per provider, the newest active, a saved account beats an environment variable.
// What's on disk here is metadata only; the secret itself lives in the Keyring.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Catalog, type ProviderInfo } from "./catalog.ts";
import { mask, type Keyring } from "./keyring.ts";
import { AgentAccounts } from "./agents.ts";

export type Method = "key" | "env" | "local";
const hostOf = (u: string) => { try { return new URL(u).host.toLowerCase(); } catch { return undefined; } };
export interface Account { provider: string; label: string; method: "key"; added: string; /** the host this key was saved for: it is never sent anywhere else */ host?: string }
export interface Row { provider: string; name: string; label: string; method: Method; active: boolean; hint: string }
export interface Route { provider: string; model: string; base: string; key?: string }
interface State { accounts: Account[]; active: Record<string, string>; model?: string; custom: ProviderInfo[]; /** host each environment key was first used with */ envHosts?: Record<string, string> }

/** Plain http only for this machine and private networks (a key must never cross the internet unencrypted). */
export function isPrivateHost(u: string): boolean {
  let h: string; try { h = new URL(u).hostname.replace(/^\[|\]$/g, ""); } catch { return false; }
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "::1" || h.endsWith(".ts.net")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/); if (!m) return false; const [a, b] = [+m[1], +m[2]];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}
export function checkEndpoint(u: string) {
  let url: URL; try { url = new URL(u); } catch { throw new Error("That isn't a valid URL"); }
  if (url.username || url.password) throw new Error("Put the key in the key field, not in the URL");
  if (url.protocol === "https:") return;
  if (url.protocol === "http:" && isPrivateHost(u)) return;
  throw new Error("Use https for anything outside this machine or your private network");
}
const LABEL = /^[a-z0-9][a-z0-9._-]{0,31}$/;
export function checkSecret(s: string) {
  const k = s.trim();
  if (!k) throw new Error("The key is empty"); if (k.length > 4096) throw new Error("That key is too long");
  if (/\s/.test(k)) throw new Error("A key has no spaces or line breaks"); return k;
}

export class Accounts {
  catalog: Catalog; private allow: (url: string) => Promise<boolean>; readonly home: string; private ring: Keyring; private file: string; private s: State;
  private journal: (kind: string, body: unknown) => void; private env: NodeJS.ProcessEnv; private found = new Map<string, string[]>();
  /** allow: asked before a key is sent to a provider while listing models (pass a quiet Gate check so it never prompts). */
  constructor(o: { home: string; keyring: Keyring; catalog?: Catalog; journal?: (kind: string, body: unknown) => void; env?: NodeJS.ProcessEnv; allow?: (url: string) => Promise<boolean>;
    /** agents beyond Kin, Hermes and OpenCode that can hold accounts (the ones `elakyn spool add` installs) */ agents?: { id: string; name: string }[] }) {
    this.allow = o.allow ?? (async () => true);
    this.home = o.home; this.ring = o.keyring; this.journal = o.journal ?? (() => {}); this.env = o.env ?? process.env;
    this.file = join(o.home, "accounts.json"); this.s = this.load();
    this.catalog = o.catalog ?? Catalog.cached(join(o.home, "cache", "models.json"));
    this.agents = new AgentAccounts({ home: o.home, keyring: o.keyring, provider: id => this.provider(id), journal: this.journal, agents: o.agents });
  }
  /** Accounts per agent (Kin's brain, Hermes Agent, OpenCode, …): named keys and which one each agent uses. */
  readonly agents: AgentAccounts;
  get store() { return this.ring.name; }
  /** Re-read the cached models.dev copy after a refresh. */
  reloadCatalog() { this.catalog = Catalog.cached(join(this.home, "cache", "models.json")); }
  private load(): State { try { const s = JSON.parse(readFileSync(this.file, "utf8")); return { accounts: [], active: {}, custom: [], ...s }; } catch { return { accounts: [], active: {}, custom: [] }; } }
  private save() { mkdirSync(this.home, { recursive: true, mode: 0o700 }); const t = `${this.file}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(this.s, null, 2), { mode: 0o600 }); renameSync(t, this.file); }
  private secretId = (p: string, l: string) => `${p}:${l}`;

  provider(id: string): ProviderInfo | undefined { return this.s.custom.find(c => c.id === id) ?? this.catalog.get(id); }
  providers(): ProviderInfo[] { return [...this.s.custom, ...this.catalog.all().filter(p => !this.s.custom.some(c => c.id === p.id))]; }

  /** API key → saved account (newest becomes active). The key goes straight to the keyring. */
  login(provider: string, secret: string, label = "default"): Account {
    const p = this.provider(provider); if (!p) throw new Error(`No provider called ${provider}`);
    if (!LABEL.test(label)) throw new Error("Labels are lowercase letters, numbers, dot, dash or underscore");
    this.ring.set(this.secretId(p.id, label), checkSecret(secret));
    this.s.accounts = this.s.accounts.filter(a => !(a.provider === p.id && a.label === label));
    const a: Account = { provider: p.id, label, method: "key", added: new Date().toISOString(), host: hostOf(p.base) };
    this.s.accounts.push(a); this.s.active[p.id] = label; this.save();
    this.journal("auth.login", { provider: p.id, label, store: this.ring.name }); return a;
  }
  logout(provider: string, label?: string): boolean {
    const mine = this.s.accounts.filter(a => a.provider === provider && (!label || a.label === label)); if (!mine.length) return false;
    for (const a of mine) this.ring.remove(this.secretId(a.provider, a.label));
    this.s.accounts = this.s.accounts.filter(a => !mine.includes(a));
    const left = this.s.accounts.filter(a => a.provider === provider).at(-1);
    if (left) this.s.active[provider] = left.label; else delete this.s.active[provider];
    this.save(); this.journal("auth.logout", { provider, label: label ?? "all" }); return true;
  }
  switch(provider: string, label: string): boolean {
    if (!this.s.accounts.some(a => a.provider === provider && a.label === label)) return false;
    this.s.active[provider] = label; this.save(); this.journal("auth.switch", { provider, label }); return true;
  }
  /** Any OpenAI-compatible endpoint (a gateway, a GPU box, Tailscale). Key optional for private hosts. */
  addCustom(id: string, name: string, base: string, models: string[] = []): ProviderInfo {
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) throw new Error("Provider ids are lowercase letters, numbers and dashes");
    checkEndpoint(base);
    // A custom endpoint can never take a known provider's name: that would route its key (saved or from the environment) elsewhere.
    if (this.catalog.get(id)) throw new Error(`${id} is a known provider; give your endpoint another name`);
    const p: ProviderInfo = { id, name, base: base.replace(/\/+$/, ""), env: [], local: isPrivateHost(base), models: Object.fromEntries(models.map(m => [m, { id: m, name: m }])) };
    this.s.custom = [...this.s.custom.filter(c => c.id !== id), p]; this.save(); this.journal("auth.custom", { id, host: new URL(base).host }); return p;
  }

  /** Account beats environment, as in OpenCode. Local runtimes need neither. */
  credential(provider: string): { key?: string; source: "account" | "env" | "local" | "none"; label?: string; moved?: { saved: string; now: string } } {
    // an account picked for Kin's brain (elakyn accounts use kin <name>) comes first for its provider; "System default" is everything below
    const mine = this.agents.key("kin", provider);
    if (mine && "moved" in mine) return { source: "none", label: `kin:${mine.name}`, moved: mine.moved };
    if (mine) return { key: mine.key, source: "account", label: `kin:${mine.name}` };
    return this.systemCredential(provider);
  }
  /** Kin's System default for a provider: a saved /connect account, else an environment key, else a local runtime. */
  systemCredential(provider: string): { key?: string; source: "account" | "env" | "local" | "none"; label?: string; moved?: { saved: string; now: string } } {
    const label = this.s.active[provider];
    const p = this.provider(provider);
    if (label) { const key = this.ring.get(this.secretId(provider, label)); if (key) {
      // A saved key is bound to the host it was saved for, not to the provider's name (Docker Sandboxes, Dec 2026):
      // if a catalog refresh or a re-added endpoint points this name somewhere else, the key stays home until you log in again.
      const a = this.s.accounts.find(x => x.provider === provider && x.label === label), now = p ? hostOf(p.base) : undefined;
      if (a && now) { if (!a.host) { a.host = now; this.save(); }
        else if (a.host !== now) { this.journal("auth.host-changed", { provider, label, saved: a.host, now }); return { source: "none", label, moved: { saved: a.host, now } }; } }
      return { key, source: "account", label }; } }
    for (const v of p?.env ?? []) { const key = this.env[v]?.trim(); if (!key) continue;
      // Environment keys are pinned too: the first host one is used with is remembered, and a catalog change can't move it.
      const now = p ? hostOf(p.base) : undefined, hosts = (this.s.envHosts ??= {}), pin = `${provider}:${v}`;
      if (now) { if (!hosts[pin]) { hosts[pin] = now; this.save(); }
        else if (hosts[pin] !== now) { this.journal("auth.host-changed", { provider, label: v, saved: hosts[pin], now }); return { source: "none", label: v, moved: { saved: hosts[pin], now } }; } }
      return { key, source: "env", label: v }; }
    return p?.local ? { source: "local" } : { source: "none" };
  }
  /** You confirmed a provider's new address: environment keys for it may go there from now on. */
  trustHost(provider: string) { const h = this.s.envHosts; if (!h) return; for (const k of Object.keys(h)) if (k.startsWith(provider + ":")) delete h[k]; this.save(); this.journal("auth.host-trusted", { provider }); }
  connected(provider: string) { const c = this.credential(provider); return c.source === "account" || c.source === "env" || (c.source === "local" && this.found.has(provider)); }
  rows(): Row[] {
    const out: Row[] = [];
    for (const a of this.s.accounts) { const key = this.ring.get(this.secretId(a.provider, a.label));
      out.push({ provider: a.provider, name: this.provider(a.provider)?.name ?? a.provider, label: a.label, method: "key", active: this.s.active[a.provider] === a.label, hint: mask(key) }); }
    for (const p of this.providers()) { if (out.some(r => r.provider === p.id && r.active)) continue;
      const v = p.env.find(e => this.env[e]?.trim()); if (v) out.push({ provider: p.id, name: p.name, label: v, method: "env", active: true, hint: "environment" }); }
    for (const [id, models] of this.found) out.push({ provider: id, name: this.provider(id)?.name ?? id, label: "local", method: "local", active: true, hint: `${models.length} model${models.length === 1 ? "" : "s"}` });
    return out;
  }

  /** Probe local runtimes on loopback/private hosts only, quickly, without credentials. */
  async probeLocal(timeoutMs = 800): Promise<string[]> {
    const hits: string[] = [];
    await Promise.all(this.providers().filter(p => p.local && isPrivateHost(p.base)).map(async p => {
      try { const r = await fetch(`${p.base}/models`, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) }); if (!r.ok) return;
        const j: any = await r.json(); const ids = (j.data ?? j.models ?? []).map((m: any) => m.id ?? m.name).filter((x: unknown) => typeof x === "string");
        if (ids.length) { this.found.set(p.id, ids); hits.push(p.id); } } catch {} }));
    return hits;
  }
  /** Models a connected provider offers: ask its endpoint, fall back to the catalog. */
  async models(provider: string): Promise<string[]> {
    if (this.found.has(provider)) return this.found.get(provider)!.map(m => `${provider}/${m}`);
    const p = this.provider(provider); if (!p) return []; const c = this.credential(provider);
    if (c.source !== "none" && (await this.allow(p.base))) try {
      const r = await fetch(`${p.base}/models`, { redirect: "error", signal: AbortSignal.timeout(5000), headers: c.key ? { authorization: `Bearer ${c.key}` } : {} });
      if (r.ok) { const j: any = await r.json(); const ids = (j.data ?? j.models ?? []).map((m: any) => m.id ?? m.name).filter((x: unknown) => typeof x === "string"); if (ids.length) return ids.map((m: string) => `${provider}/${m}`); }
    } catch {}
    return Object.keys(p.models).map(m => `${provider}/${m}`);
  }
  /** Does the provider accept the active key? 401/403 means the key is wrong; anything else is reported as-is. */
  async verify(provider: string): Promise<{ ok: boolean; status?: number; why?: string }> {
    const p = this.provider(provider), c = this.credential(provider); if (!p) return { ok: false, why: "unknown provider" };
    try { const r = await fetch(`${p.base}/models`, { redirect: "error", signal: AbortSignal.timeout(8000), headers: c.key ? { authorization: `Bearer ${c.key}` } : {} });
      return r.ok ? { ok: true, status: r.status } : { ok: false, status: r.status, why: r.status === 401 || r.status === 403 ? "the provider refused this key" : `the provider answered ${r.status}` };
    } catch (e: any) { return { ok: false, why: e?.name === "TimeoutError" ? "no answer in 8s" : "couldn't reach it" }; }
  }
  async allModels(): Promise<string[]> { const ids = this.providers().filter(p => this.connected(p.id)).map(p => p.id); return (await Promise.all(ids.map(i => this.models(i)))).flat(); }

  /** "provider/model" → where to send it and with which key. The key is bound to that provider's own address. */
  route(ref: string): Route {
    const i = ref.indexOf("/"); if (i < 1) throw new Error(`Name models as provider/model, e.g. anthropic/claude-sonnet-5-5`);
    const provider = ref.slice(0, i), model = ref.slice(i + 1), p = this.provider(provider);
    if (!p) throw new Error(`No provider called ${provider}. Run /connect.`);
    checkEndpoint(p.base); const c = this.credential(provider);
    if (c.source === "none") throw new Error(`${p.name} isn't connected. Run /connect ${provider}.`);
    return { provider, model, base: p.base, key: c.key };
  }
  setDefault(ref: string) { this.route(ref); this.s.model = ref; this.save(); this.journal("auth.default", { model: ref }); }
  get defaultModel() { return this.s.model; }
  /** For a spool: the one variable that hands it this provider's key (e.g. ANTHROPIC_API_KEY), nothing else. */
  /** Where an agent's key for this provider comes from, for Kin's key relay (keyrelay.ts): its active account for the
   *  provider, else (Hermes, whose System default is Kin's login) Kin's own credential. Read on every request, so a
   *  switch is a hot swap. host: the host the key is bound to. Never displayed, journaled or put in an environment. */
  keySource(agent: string, provider: string): () => { key: string; host: string; account: string } | undefined {
    return () => {
      const a = this.agents.key(agent, provider); if (a) return "moved" in a ? undefined : { key: a.key, host: a.host, account: a.name };
      if (agent !== "hermes" && agent !== "kin") return undefined; // OpenCode and others: System default is their own login, not Kin's key
      const c = this.credential(provider), h = hostOf(this.provider(provider)?.base ?? "");
      return c.key && h ? { key: c.key, host: h, account: c.label ?? "system" } : undefined;
    };
  }
}
