// elakyn spool add <agent> · elakyn spool list
// Shows the agent's own official install command and runs it only after a y/N. Never installs anything on its own.
import { spawnSync } from "node:child_process";
import { AGENTS, agent, findAgents } from "./agents.ts";
import { c, mark, say, ttyIO, type IO } from "./term.ts";
import { offerAccount } from "./accounts.ts";

// env passed explicitly: Bun doesn't hand a child a PATH changed at runtime unless it's given
const onPath = (bin: string, env: NodeJS.ProcessEnv = process.env) => spawnSync("sh", ["-c", 'command -v "$1"', "sh", bin], { stdio: "ignore", env }).status === 0;

export function spoolList(): number {
  for (const f of findAgents()) console.log(`  ${f.path ? mark.ok() : mark.none()} ${f.id.padEnd(9)} ${f.path ? `${f.version ?? ""}  ${c.dim(f.path)}` : c.dim(f.note ?? "not installed · elakyn spool add " + f.id)}`);
  return 0;
}

export async function spoolAdd(id: string | undefined, io: IO = ttyIO(), run = (cmd: string) => spawnSync("bash", ["-c", cmd], { stdio: "inherit" }).status ?? 1, env: NodeJS.ProcessEnv = process.env,
  /** after it installs: offer to add an account for it (elakyn accounts add); tests pass their own */ offer: (id: string, io: IO) => Promise<void> = (i, x) => offerAccount(i, x)): Promise<number> {
  const a = id ? agent(id) : undefined;
  if (!a) { console.log(`Which one? ${AGENTS.map(x => x.id).join(", ")}\n  elakyn spool add <agent>`); return id ? 1 : 0; }
  const have = findAgents(process.cwd(), env).find(f => f.id === a.id);
  if (have?.path) { say(`${a.name} is already here: ${have.version ?? "installed"} at ${have.path}.${a.drives ? ` I use its tools for ${a.drives}.` : " I don't drive it yet; /status in the app shows where it stands."}`); return 0; }
  if (a.needs && !onPath(a.needs, env)) { say(`${a.name} installs with ${a.needs}, which isn't on your PATH. Install Node.js 22 or newer, then run this again.`); return 1; }
  say(`${a.name} has its own installer. This is the command its makers publish:`);
  console.log(`\n      ${c.bold(a.install)}\n`);
  console.log(`  It's their script, not mine, and it installs ${a.name} only. Read it first if you like: ${a.from}`);
  if (!io.interactive) { console.log("  I didn't run it, because there's no terminal to ask you in. Run it yourself, or run this again in a terminal."); return 0; }
  const yes = await io.confirm(`Run it now?`);
  if (!yes) { say("Left it alone. Nothing was installed."); return 0; }
  const code = run(a.install);
  if (code !== 0) { say(`The ${a.name} installer stopped (exit ${code}). Nothing of mine changed.`); return code; }
  const now = findAgents(process.cwd(), env).find(f => f.id === a.id);
  if (now?.path) await offer(a.id, io).catch(e => say(`Didn't save an account: ${e?.message ?? e}`));
  say(now?.path ? `${a.name} ${now.version ?? ""} is ready.${a.drives ? ` I use its tools for ${a.drives}.` : " I don't drive it yet; it joins as a part of me in a later release, and /status in the app shows where it stands."}`
    : `${a.name} installed. Open a new terminal so it's on your PATH, then run elakyn doctor.`);
  return 0;
}

export async function spoolCommand(argv: string[]): Promise<number> {
  const [, sub, name] = argv;
  if (sub === "add") return spoolAdd(name);
  if (!sub || sub === "list") return spoolList();
  console.log("elakyn spool [list | add <opencode|claude|codex|grok|hermes>]"); return 1;
}
