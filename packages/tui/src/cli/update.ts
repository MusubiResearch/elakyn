// elakyn update [--channel stable|next] [version] [--rollback] · elakyn uninstall [--yes | --keep-data]
// update runs the very installer that put Elakyn here (it's built into the binary), so the download, the SHA-256 check,
// the --version smoke test and the atomic swap with .old rollback are one piece of code, not two.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
// @ts-ignore: Bun imports the script as text, and --compile embeds it
import installer from "../../../../scripts/install.sh" with { type: "text" };
import { defaultHome } from "../../../kin/src/disk.ts";
import { loadInstall } from "./prefs.ts";
import { c, flagValue, hasFlag, say, ttyIO, type IO } from "./term.ts";

export const PATH_MARK = "# added by the elakyn installer";

/** Run the embedded installer with these arguments. */
export function runInstaller(args: string[], env: NodeJS.ProcessEnv = verifierEnv()): number {
  const dir = mkdtempSync(join(tmpdir(), "elakyn-update-")), file = join(dir, "install.sh");
  try { writeFileSync(file, installer as string, { mode: 0o700 }); return spawnSync("bash", [file, ...args], { stdio: "inherit", env }).status ?? 1; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

/** A release binary can check the next release's signature itself (elakyn __verify-sig), so the installer gets it as a
 *  fallback for machines with no minisign and no OpenSSL 3. From source there's no binary to hand over. */
export function verifierEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const fromSource = existsSync(new URL(import.meta.url).pathname);
  return fromSource ? env : { ...env, ELAKYN_VERIFY_BIN: process.execPath };
}

/** A copy a package manager put here updates through that manager, not the installer (which would add a second copy). */
export function managedBy(bin = process.execPath): { name: string; how: string } | undefined {
  if (/\/Cellar\/elakyn\//.test(bin) || /\/(homebrew|linuxbrew)\//.test(bin)) return { name: "Homebrew", how: "brew upgrade elakyn" };
  if (/[\\/]node_modules[\\/]@elakyn[\\/]/.test(bin)) return { name: "npm", how: "npm i -g elakyn@latest   (or: bun add -g elakyn@latest)" };
  if (bin === "/usr/bin/elakyn") return { name: "your system's package manager", how: "paru -Syu elakyn-bin   (or your AUR helper)" };
}

export async function updateCommand(argv: string[]): Promise<number> {
  const rest = argv.slice(1), inst = loadInstall(), args = ["--update"];
  const pm = !hasFlag(rest, "--rollback") && managedBy();
  if (pm) { say(`This copy came from ${pm.name}, so update it there:`); console.log(`\n      ${pm.how}\n`); return 0; }
  if (hasFlag(rest, "--rollback")) return runInstaller(["--rollback"]);
  const ch = flagValue(rest, "--channel");
  if (ch && ch !== "stable" && ch !== "next") { console.log("Channels are stable and next."); return 1; }
  if (ch) args.push("--channel", ch);
  // a source install updates with git, and Kin never runs git: hand the command over instead
  if (inst.method === "source" || hasFlag(rest, "--from-source")) {
    say("This copy was built from source, and updating it means a git pull, which I leave to you:");
    console.log(`\n      curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash -s -- --from-source\n`); return 0; }
  const v = rest.find((a, i) => !a.startsWith("-") && rest[i - 1] !== "--channel"); if (v) args.push(v);
  return runInstaller(args);
}

/** Every shell file the installer may have written a PATH line to. */
export function rcFiles(home = process.env.HOME ?? homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const z = env.ZDOTDIR ?? home, xdg = env.XDG_CONFIG_HOME ?? join(home, ".config");
  return [join(z, ".zshrc"), join(z, ".zprofile"), join(home, ".bashrc"), join(home, ".profile"), join(home, ".bash_profile"), join(home, ".bash_login"), join(xdg, "fish/conf.d/elakyn.fish")];
}
/** Remove our PATH lines (and only ours). Returns the files changed. */
export function unpath(env: NodeJS.ProcessEnv = process.env): string[] {
  const changed: string[] = [];
  for (const f of rcFiles(env.HOME ?? homedir(), env)) { if (!existsSync(f)) continue;
    if (f.endsWith("elakyn.fish")) { rmSync(f, { force: true }); changed.push(f); continue; }
    const text = readFileSync(f, "utf8"); if (!text.includes(PATH_MARK)) continue;
    writeFileSync(f, text.split("\n").filter(l => !l.includes(PATH_MARK)).join("\n")); changed.push(f); }
  return changed;
}

export async function uninstall(o: { io?: IO; home?: string; yes?: boolean; keepData?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<number> {
  const io = o.io ?? ttyIO(), env = o.env ?? process.env, home = resolve(o.home ?? defaultHome()), user = resolve(env.HOME ?? homedir());
  if (home === "/" || home === user) { console.log(`Refusing: ${home} isn't an Elakyn folder.`); return 1; }   // we only ever remove named paths inside it
  const gone = (p: string) => { const f = join(home, p); if (!existsSync(f)) return false; rmSync(f, { recursive: true, force: true }); return true; };
  const removed = ["bin", "versions", "src", "install.json", "cache", "logs"].filter(gone);
  const rc = unpath(env);
  say(`Removed Elakyn's programs${removed.length ? ` (${removed.join(", ")})` : ""}${rc.length ? ` and its PATH lines from ${rc.map(f => f.replace(user, "~")).join(", ")}` : ""}.`);

  const data = ["sessions", "journal.jsonl", "memory.json"].filter(p => existsSync(join(home, p)));
  if (data.length) {
    let del = o.yes === true;
    if (!del && !o.keepData && io.interactive) del = (await io.confirm(`Also delete your threads and Kin's ledger (${data.join(", ")} in ${home.replace(user, "~")})? This can't be undone.`)) === true;
    if (del) { data.forEach(gone); say("Deleted your threads and the ledger."); }
    else say(`Kept your threads and the ledger in ${home.replace(user, "~")}. They'll be there if you install again.`);
  }
  let left: string[] = []; try { left = readdirSync(home); } catch {}
  if (!left.length) { try { rmdirSync(home); } catch {} say("Nothing of Elakyn is left on this machine."); }
  else console.log(c.dim(`  Still in ${home.replace(user, "~")}: ${left.join(", ")}. Delete the folder to remove your settings too; keys in your OS keychain are under the service name "elakyn".`));
  return 0;
}

export async function uninstallCommand(argv: string[]): Promise<number> {
  return uninstall({ yes: hasFlag(argv, "--yes"), keepData: hasFlag(argv, "--keep-data"), io: ttyIO(!!process.stdin.isTTY && !hasFlag(argv, "--non-interactive")) });
}
