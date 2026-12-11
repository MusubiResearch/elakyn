// OpenCode, the first spool in the rack. MIT-licensed; driven headless over ACP (`opencode acp`), which starts its own
// private server, needs no port, and exits when Kin closes stdin. It uses the provider logins OpenCode already has
// (`opencode auth login`). Its free models (OPENCODE_FREE) work with no key, but only inside OpenCode itself, i.e. when
// OpenCode runs as an agent here. They are not a free brain for Kin: OpenCode Zen answers a direct call from anything
// else with FreeUsageLimitError, so Kin's brain on Zen needs an OpenCode Zen API key (/connect, `elakyn auth login`).
import { AcpSpool, type AcpOptions } from "./acp.ts";
import { harnessState, installRoot, modeFrom, type SandboxMode } from "../sandbox.ts";
import { resolveBin } from "../safety.ts";
export const OPENCODE_FREE = "opencode/deepseek-v4.1-flash-free";
// Kin, not OpenCode, decides what runs: every edit, shell command and fetch is set to "ask", so each one arrives as an
// ACP permission request and goes through her Gate (inside the workspace, writes pass; commands and network ask you).
export const OPENCODE_ASK_ALL = { permission: { edit: "ask", bash: "ask", webfetch: "ask", external_directory: "ask" } };
export function openCode(o: Omit<AcpOptions, "id" | "command"> & { bin?: string; sandboxMode?: SandboxMode; network?: boolean; unsafe?: boolean }) {
  const env = { OPENCODE_CONFIG_CONTENT: JSON.stringify(OPENCODE_ASK_ALL), ...o.env };
  const command = o.bin ?? process.env.ELAKYN_OPENCODE ?? "opencode";
  // its own login, database and cache stay writable; its install is readable in strict mode. Your keys, Kin's files and
  // the rest of your disk are outside the fence (ELAKYN_SANDBOX=workspace|read-only|strict|off, ELAKYN_NETWORK=off).
  let readable: string[] = []; try { readable = [installRoot(resolveBin(command, o.cwd))]; } catch {}
  const sandbox = o.sandbox ?? { mode: o.sandboxMode ?? modeFrom(process.env.ELAKYN_SANDBOX), network: o.network ?? process.env.ELAKYN_NETWORK !== "off", state: harnessState("opencode"), readable, unsafe: o.unsafe };
  return new AcpSpool({ id: "opencode", command, args: ["acp"], ...o, env, sandbox });
}
