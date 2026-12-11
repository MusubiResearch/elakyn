// elakyn accounts: every agent's accounts, after Orca's "AI Provider Accounts" (several per agent, one active, a hot
// swap, and System default = the agent's own login). Keys are typed hidden or piped in, never taken as arguments
// (they'd land in shell history and `ps`), go straight to the keyring, and are shown only as their last four
// characters with the host they're bound to.
//   elakyn accounts                              list
//   elakyn accounts add <agent> [provider] [--name n]
//   elakyn accounts use <agent> <account|system>
//   elakyn accounts remove <agent> <account>
import { Accounts, SYSTEM, type AgentRow } from "../../../kin/src/index.ts";
import { AGENTS } from "./agents.ts";
import { accountsCli, readSecret } from "./auth.ts";
import { c, say, ttyIO, type IO } from "./term.ts";
import type { AccountsView } from "../app.ts";

/** The agents `elakyn spool add` knows, so their accounts can be kept before Kin drives them. */
export const spoolAgents = () => AGENTS.map(a => ({ id: a.id, name: a.name }));

/** What the app's /accounts popup shows: agents Kin drives (and any other with an account saved), each with System
 *  default and its named accounts, masked. Never a key. */
export function accountsView(a: Accounts): AccountsView {
  return { store: a.store, agents: a.agents.rows().filter(r => r.agent.driven || r.accounts.length).map(r => ({ id: r.agent.id, name: r.agent.name, system: r.agent.system, route: r.agent.route, active: r.active,
    accounts: r.accounts.map(x => ({ name: x.name, provider: x.providerName, hint: x.hint, host: x.host })) })) };
}

/** One block per agent: the active account marked, keys masked, the host each is bound to, and how a key reaches it. */
export function accountLines(rows: AgentRow[], o: { only?: string } = {}): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (o.only && r.agent.id !== o.only) continue;
    if (!o.only && !r.agent.driven && !r.accounts.length) continue; // an agent Kin doesn't drive, with nothing saved: left out
    out.push(`${c.bold(r.agent.name)} ${c.dim(`(${r.agent.id})`)}`);
    out.push(`  ${r.active === SYSTEM ? "●" : "○"} System default   ${c.dim(r.agent.system)}`);
    for (const a of r.accounts) out.push(`  ${r.active === a.name ? "●" : "○"} ${a.name.padEnd(16)} ${a.providerName.padEnd(14)} ${a.hint.padEnd(9)} ${c.dim(a.host)}`);
    out.push(`  ${c.dim(r.agent.route)}`);
  }
  return out;
}

/** Add an account for one agent: pick a provider (or take the one given), read the key hidden, save it. */
export async function addAccount(a: Accounts, agentId: string, provider: string | undefined, name: string | undefined, io: Pick<IO, "ask" | "interactive">, getKey: (prompt: string) => Promise<string | null>): Promise<{ ok: boolean; line: string }> {
  const agent = a.agents.agent(agentId); if (!agent) return { ok: false, line: `No agent called ${agentId}. Agents: ${a.agents.agents().map(x => x.id).join(", ")}` };
  let q = provider;
  if (!q) { if (!io.interactive) return { ok: false, line: "Which provider? elakyn accounts add <agent> <provider>" };
    const keyed = a.providers().filter(p => !p.local).slice(0, 12);
    console.log(keyed.map(p => `  ${p.id.padEnd(14)} ${p.name}`).join("\n"));
    q = (await io.ask(`Provider for ${agent.name}`, keyed[0]?.id)) ?? undefined; if (!q) return { ok: false, line: "Nothing was saved." }; }
  const p = a.catalog.find(q) ?? a.provider(q); if (!p) return { ok: false, line: `No provider called ${q}. See them: elakyn auth login` };
  if (p.local) return { ok: false, line: `${p.name} runs on this machine and needs no key.` };
  const key = await getKey(`${p.name} API key for ${agent.name}`); if (!key) return { ok: false, line: "No key entered, so nothing was saved." };
  const acc = a.agents.add(agent.id, p.id, key, name);
  const hint = a.agents.rows().find(r => r.agent.id === agent.id)?.accounts.find(x => x.name === acc.name)?.hint;
  return { ok: true, line: `${agent.name} now uses "${acc.name}" (${p.name} ${hint}, bound to ${acc.host}). Keys kept in: ${a.store}.${agent.driven ? "" : " Kin doesn't drive this agent yet, so the key waits here until she does."}` };
}

export async function accountsCommand(argv: string[], o: { accounts?: Accounts; io?: IO; getKey?: (prompt: string) => Promise<string | null> } = {}): Promise<number> {
  const a = o.accounts ?? await accountsCli(undefined, spoolAgents()), io = o.io ?? ttyIO(), [, sub, ...rest] = argv;
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
  try {
    if (rest.some(x => x === "--key" || x.startsWith("--key="))) throw new Error("Keys aren't taken as arguments. Run `elakyn accounts add <agent> <provider>` and paste it, or pipe it in.");
    if (!sub || sub === "list") { const lines = accountLines(a.agents.rows()); console.log(lines.join("\n") + `\n\n${c.dim(`keys kept in: ${a.store} · switch with: elakyn accounts use <agent> <account|system>`)}`); return 0; }
    if (sub === "add") { const name = opt("--name"); if (!rest[0]) { console.log("elakyn accounts add <agent> [provider] [--name <name>]"); return 1; }
      const r = await addAccount(a, rest[0], rest[1], name, io, o.getKey ?? (p => readSecret(`${p} (hidden): `))); console.log(r.line); return r.ok ? 0 : 1; }
    if (sub === "use" || sub === "switch") { const [ag, acc] = rest; if (!ag || !acc) { console.log("elakyn accounts use <agent> <account|system>"); return 1; }
      const ok = a.agents.use(ag, acc); const n = a.agents.agent(ag)!.name;
      console.log(ok ? (acc.toLowerCase() === SYSTEM ? `${n} is back on System default (${a.agents.agent(ag)!.system}).` : `${n} now uses "${acc}". Its next request uses it.`) : `${n} has no account called ${acc}. See them: elakyn accounts`); return ok ? 0 : 1; }
    if (sub === "remove" || sub === "rm") { const [ag, acc] = rest; if (!ag || !acc) { console.log("elakyn accounts remove <agent> <account>"); return 1; }
      const ok = a.agents.remove(ag, acc); console.log(ok ? `Removed "${acc}" from ${a.agents.agent(ag)!.name}, key and all.` : "No saved account matches."); return ok ? 0 : 1; }
    console.log("elakyn accounts [list | add <agent> [provider] [--name n] | use <agent> <account|system> | remove <agent> <account>]"); return 1;
  } catch (e: any) { console.error(e.message ?? String(e)); return 1; }
}

/** After `elakyn spool add` installs an agent: offer to add an account for it (a key Kin keeps and hands over through her relay). */
export async function offerAccount(agentId: string, io: IO, o: { accounts?: () => Promise<Accounts>; getKey?: (prompt: string) => Promise<string | null> } = {}): Promise<void> {
  if (!io.interactive) return;
  const known = AGENTS.find(x => x.id === agentId), name = known?.name ?? agentId;
  // asked first; the account store (and the catalog it reads) is opened only after a yes
  const yes = await io.confirm(`Add an account for ${name} now? An API key Kin keeps and hands over through her relay; without one it uses ${agentId === "hermes" ? "my login for its model's provider" : "its own login"}.`);
  if (!yes) { say(`Left ${name} on its System default. Later: elakyn accounts add ${agentId}`); return; }
  const a = await (o.accounts ?? (() => accountsCli(undefined, spoolAgents())))();
  const r = await addAccount(a, agentId, undefined, undefined, io, o.getKey ?? (p => io.secret(p))); say(r.line);
}
