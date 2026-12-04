// Fence-first: a spool runs inside the OS sandbox (bubblewrap or Seatbelt), or it doesn't run.
// Two ways past that, both your call and both said out loud: start Elakyn with --unsafe (one launch, only covers a
// missing sandbox), or set the sandbox off in your config (tui.json "sandbox": "off", /sandbox off, or ELAKYN_SANDBOX=off).
// Strict mode never runs unfenced, even with --unsafe.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { detect, wrap, type Backend, type SandboxMode } from "./sandbox.ts";

export interface FenceVerdict { ok: boolean; fenced: boolean; why: string; fix?: string }
export class FenceError extends Error { code = "UNFENCED"; fix?: string; constructor(v: FenceVerdict) { super(v.fix ? `${v.why} ${v.fix}` : v.why); this.fix = v.fix; } }

const has = (bin: string) => spawnSync("which", [bin], { stdio: "ignore" }).status === 0;
/** The one command that installs bubblewrap with this machine's package manager (undefined when none is known). */
export function bubblewrapInstall(which: (b: string) => boolean = has, root = process.getuid?.() === 0): string | undefined {
  const sudo = root ? "" : "sudo ";
  if (which("apt-get")) return `${sudo}apt-get install -y bubblewrap`;
  if (which("dnf")) return `${sudo}dnf install -y bubblewrap`;
  if (which("yum")) return `${sudo}yum install -y bubblewrap`;
  if (which("pacman")) return `${sudo}pacman -S --noconfirm bubblewrap`;
  if (which("zypper")) return `${sudo}zypper --non-interactive install bubblewrap`;
  if (which("apk")) return `${sudo}apk add bubblewrap`;
  return undefined;
}
/** How to get a fence on this machine, in one line. */
export function fenceFix(detail: string, platform = process.platform): string {
  if (platform === "darwin") return "macOS ships Seatbelt at /usr/bin/sandbox-exec; if it's missing, this macOS is unusual and I can't fence spools here.";
  if (platform !== "linux") return `There's no sandbox for ${platform} yet; use Linux, macOS or WSL2.`;
  if (/user namespaces/.test(detail)) return "Allow unprivileged user namespaces (on Ubuntu 24.04+: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0), then run elakyn doctor.";
  const cmd = bubblewrapInstall(); return cmd ? `Install bubblewrap: ${cmd}` : "Install bubblewrap with your package manager.";
}

/** May this spool start? Pure: pass the backend for tests, or let it look. */
export function fenceFirst(o: { spool: string; mode: SandboxMode; unsafe?: boolean; backend?: Backend; detail?: string; platform?: string }): FenceVerdict {
  const d = o.backend ? { backend: o.backend, detail: o.detail ?? "no OS sandbox" } : detect();
  if (o.mode === "off") return { ok: true, fenced: false, why: `The sandbox is off in your config, so ${o.spool} runs with your full access. My Gate still asks before commands.` };
  if (d.backend !== "none") return { ok: true, fenced: true, why: `${o.spool} runs fenced (${o.mode}, ${d.backend}).` };
  const reason = d.detail.replace(/\s*\(.*\)\s*$/, "");
  if (o.mode === "strict") return { ok: false, fenced: false, why: `Strict mode needs an OS sandbox, and this machine has none (${reason}), so I won't start ${o.spool}.`, fix: fenceFix(d.detail, o.platform) };
  if (o.unsafe) return { ok: true, fenced: false, why: `You started me with --unsafe and there's no sandbox here (${reason}), so ${o.spool} runs unfenced. My Gate still asks before commands.` };
  return { ok: false, fenced: false,
    why: `I won't start ${o.spool} without a fence. ${reason[0].toUpperCase() + reason.slice(1)}, so nothing would stop a command it runs from reading your keys or writing outside this project.`,
    fix: `${fenceFix(d.detail, o.platform)} If you accept the risk, start me with elakyn --unsafe, or turn the sandbox off in your config (/sandbox off).` };
}

/** A real escape attempt, for doctor and setup: inside the fence, write the project (should work) and a sibling folder (shouldn't). */
export function escapeTest(backend = detect().backend): { ok: boolean; detail: string } {
  if (backend === "none") return { ok: false, detail: "no sandbox to test" };
  // under your home, not /tmp: bwrap gives the fence its own /tmp, which would make the test pass for the wrong reason
  let base: string;
  try { base = mkdtempSync(join(homedir(), ".elakyn-fence-")); } catch { return { ok: false, detail: "couldn't make a scratch folder in your home" }; }
  try {
    const ws = join(base, "project"), out = join(base, "outside"); mkdirSync(ws); mkdirSync(out);
    const w = wrap("/bin/sh", ["-c", 'echo in > "$1/in.txt"; echo out > "$2/out.txt"; true', "sh", ws, out], // paths as arguments, never pasted into the script
      { mode: "workspace", workspace: ws, network: false, home: homedir(), kinHome: join(base, "kin") }, backend);
    const r = spawnSync(w.bin, w.args, { cwd: ws, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: homedir(), ...w.env }, timeout: 15000, stdio: "ignore" });
    const inside = existsSync(join(ws, "in.txt")) && readFileSync(join(ws, "in.txt"), "utf8") === "in\n", escaped = existsSync(join(out, "out.txt"));
    if (escaped) return { ok: false, detail: "a command inside the fence wrote outside the project" };
    if (!inside) return { ok: false, detail: `the fence didn't run a command (exit ${r.status ?? r.signal ?? r.error?.message})` };
    return { ok: true, detail: "a write outside the project was blocked" };
  } finally { rmSync(base, { recursive: true, force: true }); }
}
