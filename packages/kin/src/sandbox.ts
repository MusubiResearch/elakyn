// The OS sandbox. Kin's Gate decides what a spool may do; this makes the kernel hold it to that, so an approved command
// (or one a harness runs without asking) still can't write outside the project, read your keys, or touch Kin's own files.
// The whole harness process runs inside it, and everything it starts inherits the fence.
//
//   macOS: Seatbelt (sandbox-exec), the same kernel sandbox Codex, Gemini CLI and Grok Build use there.
//   Linux: bubblewrap (bwrap), the namespace sandbox Flatpak and Codex use. Landlock-only fallback is still to build.
//   Elsewhere, or with neither installed: no sandbox. "strict" then refuses to start; the other modes start, say so plainly,
//   and the Gate is the only line, as before.
//
// Modes (named after Grok Build's profiles):
//   workspace  read your files except secret folders; write the project, temp, and the harness's own state. Default.
//   read-only  read like workspace; write only temp and the harness's own state.
//   strict     read only the project, system folders and the harness's install; write only temp and its own state.
// Network is a separate switch (on by default: a harness needs its model provider). Per-host network rules are later work.
//
// Paths go to Seatbelt as -D parameters and to bwrap as separate argv entries, never pasted into a profile or a shell,
// so a folder name can't inject a rule.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

export type SandboxMode = "workspace" | "read-only" | "strict" | "off";
export type Backend = "seatbelt" | "bwrap" | "none";
export const MODES: SandboxMode[] = ["workspace", "read-only", "strict", "off"];

export interface SandboxPolicy {
  mode: SandboxMode;
  workspace: string;
  network?: boolean;            // default true
  /** The harness's own state (its login, database, cache): writable in every mode. */
  state?: string[];
  /** Extra places it may read in strict mode (its install folder). */
  readable?: string[];
  home?: string;                // for tests
  kinHome?: string;             // ~/.elakyn
  /** With network off: one loopback port the fence may listen on and connect to (the checkpoint bridge's). bwrap gives the
   *  fence its own loopback, so this matters on macOS, where Seatbelt shares the host's and denies it all otherwise. */
  loopback?: number;
}

// Folders a coding agent never needs and an attacker always wants. Hidden in every mode (empty folder / empty file).
export function secretPaths(home = homedir(), kinHome = process.env.ELAKYN_HOME ?? join(home, ".elakyn")): string[] {
  return [kinHome, ".ssh", ".aws", ".gnupg", ".kube", ".azure", ".config/gcloud", ".config/gh", ".docker/config.json", ".netrc", ".npmrc", ".pypirc",
    ".git-credentials", ".config/git/credentials", ".password-store", ".local/share/keyrings", "Library/Keychains", ".config/op", ".vault-token",
    ".terraform.d/credentials.tfrc.json", ".cargo/credentials.toml", ".gem/credentials", ".config/hub", ".claude.json", ".codex/auth.json",
    ".grok/credentials.json", ".gemini/oauth_creds.json", ".hermes/auth.json", ".hermes/.env", "Library/Application Support/Google/Chrome", ".config/google-chrome",
    "Library/Application Support/Firefox", ".mozilla"].map(p => (isAbsolute(p) ? p : join(home, p)));
}
// Inside the project, the files that make git or a harness run a program on its own (GitSpawn, hooks): read-only always.
export const PROTECTED_IN_PROJECT = [".git/config", ".git/hooks", ".git/info", ".elakyn"];
// System folders strict mode may read.
const SYSTEM_RO = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/etc", "/opt", "/nix", "/System", "/Library", "/private/etc",
  "/private/var/db/timezone", "/Applications/Xcode.app"];

const has = (bin: string) => spawnSync("which", [bin], { stdio: "ignore" }).status === 0;
const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };

let cached: { backend: Backend; detail: string } | undefined;
/** Which sandbox this machine can run. Linux checks that bwrap actually starts (user namespaces can be switched off). */
export function detect(force = false): { backend: Backend; detail: string } {
  if (cached && !force) return cached;
  if (process.env.ELAKYN_SANDBOX_BACKEND === "none") return (cached = { backend: "none", detail: "turned off by ELAKYN_SANDBOX_BACKEND" });
  if (process.platform === "darwin") cached = existsSync("/usr/bin/sandbox-exec") ? { backend: "seatbelt", detail: "macOS Seatbelt" } : { backend: "none", detail: "sandbox-exec is missing" };
  else if (process.platform === "linux") {
    if (!has("bwrap")) cached = { backend: "none", detail: "bubblewrap isn't installed (apt install bubblewrap, dnf install bubblewrap, pacman -S bubblewrap)" };
    else { const r = spawnSync("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-net", "--die-with-parent", "true"], { stdio: "ignore", timeout: 5000 });
      cached = r.status === 0 ? { backend: "bwrap", detail: "Linux bubblewrap" } : { backend: "none", detail: "bubblewrap can't start here (user namespaces are off)" }; }
  } else cached = { backend: "none", detail: `no sandbox for ${process.platform} yet` };
  return cached;
}

export function modeFrom(v: string | undefined): SandboxMode {
  const m = (v ?? "workspace").trim().toLowerCase(); if ((MODES as string[]).includes(m)) return m as SandboxMode;
  throw new Error(`Unknown sandbox mode "${v}". Use one of: ${MODES.join(", ")}.`);
}

/** Folders a harness keeps its own state in (XDG layout and macOS), created so they can be mounted. */
export function harnessState(name: string, home = homedir()): string[] {
  const xdg = (k: string, d: string) => process.env[k] && isAbsolute(process.env[k]!) ? process.env[k]! : join(home, d);
  const dirs = [join(xdg("XDG_DATA_HOME", ".local/share"), name), join(xdg("XDG_CACHE_HOME", ".cache"), name), join(xdg("XDG_STATE_HOME", ".local/state"), name),
    join(xdg("XDG_CONFIG_HOME", ".config"), name)];
  if (process.platform === "darwin") dirs.push(join(home, "Library/Caches", name), join(home, "Library/Application Support", name));
  for (const d of dirs) try { mkdirSync(d, { recursive: true, mode: 0o700 }); } catch {}
  return dirs;
}
/** The folder a binary is installed in (the package root for an npm install), readable in strict mode. */
export function installRoot(bin: string): string {
  let d = dirname(real(bin));
  for (let i = 0; i < 6; i++) { if (existsSync(join(d, "package.json"))) return d; const up = dirname(d); if (up === d) break; d = up; }
  return dirname(real(bin));
}

/** Kin's own scratch places inside her home (a helper's copy of the project in ~/.elakyn/shuttle, its HERMES_HOME in
 *  ~/.elakyn/helper-*), which the secret-folder hide covers. Both backends give these back, and only these: never Kin's
 *  home itself or anything in another secret folder. Strict mode gives back nothing. */
function scratchBack(mode: SandboxMode, ws: string, secrets: string[], state: string[]): { kinHome: string; rw: string[]; ro: string[] } {
  const kinHome = secrets[0] && existsSync(secrets[0]) ? real(secrets[0]) : "";
  const scratch = (d: string) => !!kinHome && existsSync(d) && d !== kinHome && d.startsWith(kinHome + sep) && !secrets.slice(1).some(x => d === x || d.startsWith(x + sep));
  if (mode === "strict") return { kinHome, rw: [], ro: [] };
  return { kinHome, rw: [...(mode === "workspace" && scratch(ws) ? [ws] : []), ...state.filter(scratch)], ro: mode === "read-only" && scratch(ws) ? [ws] : [] };
}

export interface Wrapped { bin: string; args: string[]; backend: Backend; mode: SandboxMode; note?: string; env?: Record<string, string> }

/** Wrap a command in the sandbox. Throws for strict mode when no sandbox exists (it never silently runs unfenced). */
export function wrap(bin: string, args: string[], p: SandboxPolicy, backend = detect().backend): Wrapped {
  if (p.mode === "off") return { bin, args, backend: "none", mode: "off", note: "sandbox off" };
  if (backend === "none") {
    if (p.mode === "strict") throw new Error(`Strict mode needs an OS sandbox, and this machine has none: ${detect().detail}.`);
    return { bin, args, backend, mode: p.mode, note: `no OS sandbox: ${detect().detail}` };
  }
  const home = p.home ?? homedir(), ws = real(p.workspace), net = p.network !== false;
  const secrets = secretPaths(home, p.kinHome ?? process.env.ELAKYN_HOME ?? join(home, ".elakyn"));
  const state = (p.state ?? []).map(real), readable = (p.readable ?? []).map(real);
  const protectedIn = PROTECTED_IN_PROJECT.map(x => join(ws, x));
  const port = Number.isInteger(p.loopback) && p.loopback! > 0 && p.loopback! < 65536 ? p.loopback : undefined;
  return backend === "seatbelt" ? seatbelt(bin, args, p.mode, ws, net, secrets, state, readable, protectedIn, home, port)
    : bwrap(bin, args, p.mode, ws, net, secrets, state, readable, protectedIn);
}

// ---- Linux: bubblewrap. Later mounts cover earlier ones, so the order is: base view, writable places, then hides and locks.
function bwrap(bin: string, args: string[], mode: SandboxMode, ws: string, net: boolean, secrets: string[], state: string[], readable: string[], protectedIn: string[]): Wrapped {
  const a: string[] = ["--die-with-parent", "--new-session", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try"];
  if (!net) a.push("--unshare-net");
  if (mode === "strict") {
    for (const d of SYSTEM_RO) if (existsSync(d)) a.push("--ro-bind", d, d);
    // usrmerge symlinks (/bin -> usr/bin) are bound as the folders they point to, which is what a program expects
    for (const d of [ws, ...readable, dirname(real(bin))]) if (existsSync(d)) a.push("--ro-bind", d, d);
  } else a.push("--ro-bind", "/", "/");
  a.push("--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp");
  if (mode === "workspace") a.push("--bind", ws, ws);
  for (const d of state) if (existsSync(d)) a.push("--bind", d, d);
  // Kin's scratch places in her home are hidden with it below; bind those back (see scratchBack)
  const sb = scratchBack(mode, ws, secrets, state), kinHome = sb.kinHome;
  const back: [string, string][] = [...sb.ro.map(d => ["--ro-bind", d] as [string, string]), ...sb.rw.map(d => ["--bind", d] as [string, string])];
  if (mode !== "strict") for (const s of secrets) { if (!existsSync(s)) continue;
    if (!statSync(s).isDirectory()) { a.push("--ro-bind", "/dev/null", s); continue; }
    // the mount points for the scratch binds are made in the empty tmpfs before it turns read-only (bwrap can't mkdir after)
    a.push("--tmpfs", s); if (real(s) === kinHome) for (const [, d] of back) a.push("--dir", d); a.push("--remount-ro", s); }
  for (const [flag, d] of back) a.push(flag, d, d);
  for (const p of protectedIn) if (existsSync(p)) a.push("--ro-bind", p, p);
  a.push("--chdir", ws, "--", bin, ...args);
  return { bin: "bwrap", args: a, backend: "bwrap", mode, env: { TMPDIR: "/tmp" } };
}

// ---- macOS: Seatbelt. Rules later in the profile win. Every path arrives as a parameter.
function seatbelt(bin: string, args: string[], mode: SandboxMode, ws: string, net: boolean, secrets: string[], state: string[], readable: string[], protectedIn: string[], home: string, loopback?: number): Wrapped {
  const params: string[] = []; let n = 0;
  const P = (path: string) => { const k = `P${n++}`; params.push("-D", `${k}=${path}`); return `(param "${k}")`; };
  const sub = (path: string) => `(subpath ${P(path)})`, lit = (path: string) => `(literal ${P(path)})`;
  const tmp = [real(tmpdir()), "/private/tmp", "/private/var/folders"];
  const r: string[] = ["(version 1)", "(allow default)"];
  // writes: nowhere, then the places this mode allows
  r.push("(deny file-write*)");
  const w = [...tmp, ...state, ...(mode === "workspace" ? [ws] : [])];
  r.push(`(allow file-write* ${w.map(sub).join(" ")} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$") (subpath "/dev/fd"))`);
  if (mode === "strict") { // reads: only system, project, its install and its state
    r.push("(deny file-read* (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/private/var/root\"))", `(deny file-read* ${sub(home)})`);
    r.push(`(allow file-read* ${[ws, ...readable, dirname(real(bin)), ...state, ...tmp].map(sub).join(" ")})`);
  }
  // secrets: unreadable and unwritable in every mode
  const sec = secrets.map(s => (existsSync(s) && statSync(s).isDirectory() ? sub(s) : lit(s))).join(" ");
  r.push(`(deny file-read* file-write* ${sec})`);
  // Kin's scratch places inside her home come back (see scratchBack), plus the metadata of the folders above them (not
  // their listings), so a helper can stat its way to its own working folder
  const sb = scratchBack(mode, ws, secrets, state);
  if (sb.rw.length) r.push(`(allow file-read* file-write* ${sb.rw.map(sub).join(" ")})`);
  if (sb.ro.length) r.push(`(allow file-read* ${sb.ro.map(sub).join(" ")})`);
  const up = new Set<string>(); for (const d of [...sb.rw, ...sb.ro]) for (let x = dirname(d); x.startsWith(sb.kinHome); x = dirname(x)) { up.add(x); if (x === sb.kinHome) break; }
  if (up.size) r.push(`(allow file-read-metadata ${[...up].map(lit).join(" ")})`);
  r.push(`(deny file-write* ${protectedIn.map(sub).join(" ")})`);
  if (!net) { r.push("(deny network*)", "(allow network* (remote unix-socket))");
    // the checkpoint bridge: one loopback port to listen on and reach, nothing else (the host's loopback is shared here)
    if (loopback) r.push(`(allow network-bind network-inbound (local ip "localhost:${loopback}"))`, `(allow network-outbound (remote ip "localhost:${loopback}"))`); }
  return { bin: "/usr/bin/sandbox-exec", args: [...params, "-p", r.join("\n"), bin, ...args], backend: "seatbelt", mode };
}

/** One line for the status bar and /sandbox. */
export function describe(mode: SandboxMode, network = true): string {
  const d = detect();
  if (mode === "off") return "sandbox off: commands run with your full access";
  if (d.backend === "none") return mode === "strict" ? `strict needs a sandbox: ${d.detail}` : `no OS sandbox (${d.detail}); the Gate is the only line`;
  const what = mode === "workspace" ? "writes only in this project" : mode === "read-only" ? "can't change your files" : "sees only this project";
  return `${mode} (${d.detail}): ${what}, keys hidden${network ? "" : ", no network"}`;
}

export { detect as detectSandbox, describe as describeSandbox };
