// OpenCode, the first spool in the rack. MIT-licensed; driven headless over ACP (`opencode acp`), which starts its own
// private server, needs no port, and exits when Kin closes stdin. It uses the provider logins OpenCode already has
// (`opencode auth login`). Its free models (OPENCODE_FREE) work with no key, but only inside OpenCode itself, i.e. when
// OpenCode runs as an agent here. They are not a free brain for Kin: OpenCode Zen answers a direct call from anything
// else with FreeUsageLimitError, so Kin's brain on Zen needs an OpenCode Zen API key (/connect, `elakyn auth login`).
import { AcpSpool, type AcpOptions } from "./acp.ts";
import { harnessState, installRoot, modeFrom, type SandboxMode } from "../sandbox.ts";
import { hasSecret, resolveBin } from "../safety.ts";
import type { KeyRelay, KeySource, Lease } from "../auth/keyrelay.ts";
export const OPENCODE_FREE = "opencode/deepseek-v4.1-flash-free";
// Kin, not OpenCode, decides what runs: every edit, shell command and fetch is set to "ask", so each one arrives as an
// ACP permission request and goes through her Gate (inside the workspace, writes pass; commands and network ask you).
export const OPENCODE_ASK_ALL = { permission: { edit: "ask", bash: "ask", webfetch: "ask", external_directory: "ask" } };
/** OpenCode's own base path for a provider (models.dev's api field), so a lease on Kin's key relay keeps OpenCode's
 *  request paths: the relay sends <host><this path>/… on with the key. Unknown providers use their catalog address's path. */
export const OPENCODE_PATHS: Record<string, string> = { opencode: "/zen/v1", anthropic: "/v1", openai: "/v1", openrouter: "/api/v1", xai: "/v1", groq: "/openai/v1", deepseek: "", mistral: "/v1" };
/** The config Kin hands OpenCode: every edit, command and fetch asks; and, for a named account, that provider pointed
 *  at a lease on Kin's key relay with a placeholder key. The real key is never in this config or OpenCode's environment. */
export function openCodeConfig(account?: { provider: string; lease: Lease }): string {
  if (!account) return JSON.stringify(OPENCODE_ASK_ALL);
  return JSON.stringify({ ...OPENCODE_ASK_ALL, provider: { [account.provider]: { options: { baseURL: account.lease.base, apiKey: account.lease.key } } } });
}
export function openCode(o: Omit<AcpOptions, "id" | "command"> & { bin?: string; sandboxMode?: SandboxMode; network?: boolean; unsafe?: boolean;
  /** OpenCode's active named account (elakyn accounts use opencode <name>), as a lease on Kin's key relay. Without one,
   *  OpenCode uses its own login (System default). */ account?: { provider: string; lease: Lease } }) {
  for (const [k, v] of Object.entries(o.env ?? {})) if (hasSecret(v)) throw new Error(`${k} looks like a key; keys reach OpenCode only through Kin's key relay`);
  const env = { ...o.env, OPENCODE_CONFIG_CONTENT: openCodeConfig(o.account) };
  const command = o.bin ?? process.env.ELAKYN_OPENCODE ?? "opencode";
  // its own login, database and cache stay writable; its install is readable in strict mode. Your keys, Kin's files and
  // the rest of your disk are outside the fence (ELAKYN_SANDBOX=workspace|read-only|strict|off, ELAKYN_NETWORK=off).
  let readable: string[] = []; try { readable = [installRoot(resolveBin(command, o.cwd))]; } catch {}
  const sandbox = o.sandbox ?? { mode: o.sandboxMode ?? modeFrom(process.env.ELAKYN_SANDBOX), network: o.network ?? process.env.ELAKYN_NETWORK !== "off", state: harnessState("opencode"), readable, unsafe: o.unsafe };
  return new AcpSpool({ id: "opencode", command, args: ["acp"], ...o, env, sandbox });
}

/** OpenCode's active named account as a lease on Kin's key relay, or undefined for System default (its own login).
 *  close() the lease when OpenCode stops. */
export async function openCodeAccount(accounts: { agents: { active(agent: string): { provider: string; host: string } | undefined }; provider(id: string): { base: string } | undefined;
  keySource(agent: string, provider: string): KeySource }, relay: KeyRelay): Promise<{ provider: string; lease: Lease } | undefined> {
  const a = accounts.agents.active("opencode"); if (!a) return undefined;
  let path = OPENCODE_PATHS[a.provider]; if (path === undefined) { try { path = new URL(accounts.provider(a.provider)?.base ?? "").pathname.replace(/\/+$/, ""); } catch { path = ""; } }
  // the host the key was saved for (never wherever the catalog points now); the relay itself refuses plain http off this machine
  let scheme = "https:"; try { scheme = new URL(accounts.provider(a.provider)?.base ?? "").protocol; } catch {}
  await relay.start();
  return { provider: a.provider, lease: relay.lease({ agent: "opencode", provider: a.provider, base: `${scheme}//${a.host}${path}`, key: accounts.keySource("opencode", a.provider) }) };
}
