// Accounts for every agent in the spool (after Orca's "AI Provider Accounts"): each agent Kin works with (her own
// brain, Hermes Agent, OpenCode, and any agent added later with `elakyn spool add`) can have several named accounts,
// each an API key for one provider, plus "System default". One is active per agent and can be switched at any time;
// the next request uses it (a hot swap: nothing restarts).
//
//   System default  what the agent uses with no account picked:
//                     Kin       your /connect logins and environment keys (auth/accounts.ts), as before
//                     Hermes    Kin's login for the model's provider, handed over through her key relay
//                     OpenCode  OpenCode's own login (`opencode auth login`), in its own state folder
//                     others    their own login; Kin doesn't drive them yet, so their accounts wait for later
//   A named account  a key for one provider from the catalog, used when the agent talks to that provider.
//
// Rules, the same as every key Kin holds: the key lives only in the keyring (OS keychain, or a 0600 file under
// ~/.elakyn); this file keeps metadata only. A key is bound to its provider's host when it is saved and is never sent
// anywhere else (a catalog change can't move it). It never goes in argv, chat, the journal or an agent's environment:
// Kin uses her own in-process; every other agent reaches its provider through Kin's key relay (keyrelay.ts), which
// adds the key on Kin's side of the fence.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderInfo } from "./catalog.ts";
import { mask, type Keyring } from "./keyring.ts";

export const SYSTEM = "system";
export interface AgentInfo { id: string; name: string; /** what "System default" means for this agent, in a few words */ system: string;
  /** how a key reaches this agent, truthfully, for /accounts and the docs */ route: string; driven: boolean }
/** The agents Kin knows how to hand a key to. Others (from `elakyn spool add`) are added by id. */
export const KNOWN_AGENTS: AgentInfo[] = [
  { id: "kin", name: "Kin's brain", system: "your /connect logins and environment keys", route: "Kin calls the provider herself; the key never leaves her process", driven: true },
  { id: "hermes", name: "Hermes Agent", system: "Kin's login for the model's provider", route: "through Kin's key relay: Hermes gets a local address and a placeholder key", driven: true },
  { id: "opencode", name: "OpenCode", system: "OpenCode's own login (opencode auth login)", route: "through Kin's key relay: OpenCode's config points at a local address with a placeholder key", driven: true },
];
const OTHER = (id: string, name = id): AgentInfo => ({ id, name, system: "its own login", route: "kept for later: Kin doesn't drive this agent yet, so no key is handed to it", driven: false });

export interface AgentAccount { name: string; provider: string; /** the host this key was saved for: it is never sent anywhere else */ host: string; added: string }
export interface AgentRow { agent: AgentInfo; active: string; accounts: (AgentAccount & { hint: string; providerName: string })[] }
interface State { agents: Record<string, { active?: string; accounts: AgentAccount[] }> }
const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/, AGENT = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const hostOf = (u: string) => { try { return new URL(u).host.toLowerCase(); } catch { return undefined; } };

export class AgentAccounts {
  private file: string; private s: State; private ring: Keyring; private provider: (id: string) => ProviderInfo | undefined;
  private journal: (kind: string, body: unknown) => void; private extra = new Map<string, AgentInfo>();
  constructor(o: { home: string; keyring: Keyring; provider: (id: string) => ProviderInfo | undefined; journal?: (kind: string, body: unknown) => void;
    /** agents beyond the known three, e.g. the ones `elakyn spool add` installs */ agents?: { id: string; name: string }[] }) {
    this.file = join(o.home, "agent-accounts.json"); this.ring = o.keyring; this.provider = o.provider; this.journal = o.journal ?? (() => {});
    for (const a of o.agents ?? []) this.addAgent(a.id, a.name);
    this.home = o.home; this.s = this.load();
  }
  private home: string;
  private load(): State { try { const s = JSON.parse(readFileSync(this.file, "utf8")); return { agents: {}, ...s }; } catch { return { agents: {} }; } }
  private save() { mkdirSync(this.home, { recursive: true, mode: 0o700 }); const t = `${this.file}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(this.s, null, 2), { mode: 0o600 }); renameSync(t, this.file); }
  private secretId = (agent: string, name: string) => `agent:${agent}:${name}`;
  private slot(agent: string) { return (this.s.agents[agent] ??= { accounts: [] }); }

  /** Make an agent known (one `elakyn spool add` installed). Known ids keep their own description. */
  addAgent(id: string, name = id) { const k = id.toLowerCase(); if (!AGENT.test(k) || KNOWN_AGENTS.some(a => a.id === k)) return; if (!this.extra.has(k)) this.extra.set(k, OTHER(k, name)); }
  agent(id: string): AgentInfo | undefined { const k = id.toLowerCase(); return KNOWN_AGENTS.find(a => a.id === k || a.name.toLowerCase() === k) ?? this.extra.get(k) ?? (this.s.agents[k] ? OTHER(k) : undefined); }
  agents(): AgentInfo[] { const ids = new Set([...KNOWN_AGENTS.map(a => a.id), ...this.extra.keys(), ...Object.keys(this.s.agents)]); return [...ids].map(id => this.agent(id)!).filter(Boolean); }
  private need(id: string) { const a = this.agent(id); if (!a) throw new Error(`No agent called ${id}. Agents: ${this.agents().map(x => x.id).join(", ")}`); return a; }

  /** Every agent, its accounts (masked: the last four characters and the host only) and which one is active. */
  rows(): AgentRow[] {
    return this.agents().map(agent => { const s = this.s.agents[agent.id];
      return { agent, active: s?.active ?? SYSTEM, accounts: (s?.accounts ?? []).map(a => ({ ...a, providerName: this.provider(a.provider)?.name ?? a.provider, hint: mask(this.ring.get(this.secretId(agent.id, a.name))) })) }; });
  }
  /** A key for this agent: straight to the keyring, bound to the provider's host. Becomes the active account. */
  add(agentId: string, provider: string, secret: string, name?: string): AgentAccount {
    const agent = this.need(agentId), p = this.provider(provider); if (!p) throw new Error(`No provider called ${provider}`);
    if (p.local) throw new Error(`${p.name} runs on this machine and needs no key`);
    const host = hostOf(p.base); if (!host) throw new Error(`${p.name} has no address I can bind a key to`);
    const label = (name ?? p.id).toLowerCase(); if (!NAME.test(label)) throw new Error("Account names are lowercase letters, numbers, dot, dash or underscore");
    if (label === SYSTEM) throw new Error(`"${SYSTEM}" is the agent's own login; pick another name`);
    const k = secret.trim(); if (!k) throw new Error("The key is empty"); if (k.length > 4096) throw new Error("That key is too long"); if (/\s/.test(k)) throw new Error("A key has no spaces or line breaks");
    this.ring.set(this.secretId(agent.id, label), k);
    const slot = this.slot(agent.id), a: AgentAccount = { name: label, provider: p.id, host, added: new Date().toISOString() };
    slot.accounts = [...slot.accounts.filter(x => x.name !== label), a]; slot.active = label; this.save();
    this.journal("accounts.add", { agent: agent.id, account: label, provider: p.id, host }); return a;
  }
  /** Switch the active account ("system" for the agent's own login). Takes effect on the agent's next request. */
  use(agentId: string, name: string): boolean {
    const agent = this.need(agentId), n = name.toLowerCase(), slot = this.slot(agent.id);
    if (n !== SYSTEM && !slot.accounts.some(a => a.name === n)) return false;
    slot.active = n; this.save(); this.journal("accounts.use", { agent: agent.id, account: n }); return true;
  }
  remove(agentId: string, name: string): boolean {
    const agent = this.need(agentId), n = name.toLowerCase(), slot = this.s.agents[agent.id]; if (!slot?.accounts.some(a => a.name === n)) return false;
    this.ring.remove(this.secretId(agent.id, n)); slot.accounts = slot.accounts.filter(a => a.name !== n); if (slot.active === n) slot.active = SYSTEM;
    this.save(); this.journal("accounts.remove", { agent: agent.id, account: n }); return true;
  }
  /** The active named account, if one is picked (undefined: System default). */
  active(agentId: string): AgentAccount | undefined { const a = this.agent(agentId); const s = a && this.s.agents[a.id]; return s?.active && s.active !== SYSTEM ? s.accounts.find(x => x.name === s.active) : undefined; }
  /** The active account's key for this agent and provider, only while the provider still lives at the host the key was
   *  saved for. moved: it doesn't (the key stays home). For Kin's own process and the key relay only; never displayed. */
  key(agentId: string, provider: string): { key: string; name: string; host: string } | { moved: { saved: string; now: string }; name: string } | undefined {
    const a = this.active(agentId); if (!a || a.provider !== provider) return undefined;
    const now = hostOf(this.provider(provider)?.base ?? ""); if (now !== a.host) { this.journal("accounts.host-changed", { agent: this.agent(agentId)!.id, account: a.name, saved: a.host, now }); return { moved: { saved: a.host, now: now ?? "?" }, name: a.name }; }
    const key = this.ring.get(this.secretId(this.agent(agentId)!.id, a.name)); return key ? { key, name: a.name, host: a.host } : undefined;
  }
}
