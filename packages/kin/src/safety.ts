// The rules that keep Elakyn from repeating other terminals' mistakes. Each one names the class of bug it closes.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// ---- 1. terminal escape injection: model, tool and spool text can't drive the terminal (OSC 52 clipboard writes,
//         window titles, fake hyperlinks, cursor tricks). Keep \n and \t; drop every other C0/C1 control and ESC sequence.
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[@-Z\\-_])/g;
export const clean = (s: string) => s.replace(ANSI, "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/[\u202a-\u202e\u2066-\u2069]/g, "");

// ---- 2. secrets in transcripts and prompts: one list, used by memory intake, saved sessions and what goes to a model.
const SECRET = [/sk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{20,}/g, /gh[pousr]_[A-Za-z0-9]{30,}/g, /github_pat_[A-Za-z0-9_]{40,}/g, /AKIA[0-9A-Z]{16}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g, /AIza[0-9A-Za-z_-]{35}/g, /xai-[A-Za-z0-9]{40,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:Bearer|Authorization:\s*Bearer)\s+[A-Za-z0-9._~+/-]{24,}=*/g];
export const redactSecrets = (s: string) => SECRET.reduce((c, re) => c.replace(re, "[secret removed]"), s);
export const hasSecret = (s: string) => SECRET.some(re => { re.lastIndex = 0; const hit = re.test(s); re.lastIndex = 0; return hit; });

// ---- 3. path escapes: "/ws-evil" is not inside "/ws", ".." is resolved, and symlinks are followed to where they really point.
function real(p: string): string { // realpath of the deepest existing ancestor, plus the not-yet-created tail
  let cur = resolve(p); const tail: string[] = [];
  for (;;) { try { return join(realpathSync(cur), ...tail.reverse()); } catch { const up = dirname(cur); if (up === cur) return resolve(p); tail.push(cur.slice(up.length + (up.endsWith(sep) ? 0 : 1))); cur = up; } }
}
export function inside(root: string, p: string): boolean { const r = relative(real(root), real(p)); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); }

// ---- 4. files that make tools run code by themselves (repo hooks, MCP configs, git fsmonitor, editor tasks, interpreter
//         shims). Writing one inside the workspace still asks, and their presence makes a folder need your trust.
const EXEC_CONFIG = [/(^|\/)\.git\/(config|hooks\/)/, /(^|\/)\.gitmodules$/, /(^|\/)opencode\.jsonc?$/, /(^|\/)\.opencode\//, /(^|\/)\.mcp\.json$/,
  /(^|\/)\.(claude|grok|codex|gemini|cursor|goose|hermes|elakyn)\//, /(^|\/)\.vscode\/(tasks|settings|launch)\.json$/, /(^|\/)\.envrc$/, /(^|\/)\.npmrc$/,
  /(^|\/)(\.venv|venv)\/bin\//, /(^|\/)\.husky\//, /(^|\/)\.pre-commit-config\.yaml$/, /(^|\/)AGENTS\.md$/, /(^|\/)CLAUDE\.md$/];
export const isExecConfig = (rel: string) => EXEC_CONFIG.some(re => re.test(rel.split(sep).join("/")));
// ---- 5. secret-bearing files: reading one asks, even inside the workspace.
const SECRET_FILE = [/(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$/, /\.(pem|key|p12|pfx|keystore|jks)$/, /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/,
  /(^|\/)\.ssh\//, /(^|\/)\.aws\/credentials$/, /(^|\/)\.netrc$/, /(^|\/)\.git-credentials$/, /(^|\/)\.pypirc$/, /(^|\/)\.docker\/config\.json$/,
  /(^|\/)\.kube\/config$/, /(^|\/)\.config\/gh\/hosts\.yml$/, /(^|\/)\.(grok|codex|claude)\/(auth|\.credentials|credentials)\.json$/, /(^|\/)opencode\.db$/];
export const isSecretFile = (p: string) => SECRET_FILE.some(re => re.test(p.split(sep).join("/")));

// ---- 6. "allowlisted by name" bypasses (Codex `git show --output`, Gemini `grep … ; curl`, Claude prefix tricks):
//         a command can only be remembered when it is one plain command with no shell syntax and no flag that writes or runs.
const META = /[;&|`<>\n\r]|\$\(|\$\{|\$[A-Za-z_]|\\$|<\(|>\(/;
const DANGEROUS = new Set(["rm", "rmdir", "mv", "dd", "mkfs", "chmod", "chown", "chgrp", "chattr", "kill", "pkill", "killall", "sudo", "su", "doas",
  "curl", "wget", "nc", "ncat", "ssh", "scp", "rsync", "eval", "exec", "source", ".", "bash", "sh", "zsh", "fish", "dash", "ksh", "pwsh", "powershell",
  "python", "python3", "node", "bun", "deno", "perl", "ruby", "php", "osascript", "xargs", "env", "nohup", "time", "timeout", "nice", "watch", "crontab", "launchctl", "systemctl"]);
const RISKY_ARG = /^(-c|--config|--config-env|-C|--output|-o|--exec|-exec|-execdir|-ok|--upload-pack|--receive-pack|--pre|--compress-program|-delete|--delete|-f|--force|-rf|-fr|--hard|--no-verify|-e|--eval|-p|--print)(=.*)?$/;
const DANGEROUS_SUB: Record<string, string[]> = { git: ["push", "reset", "clean", "checkout", "restore", "rebase", "filter-branch", "update-ref", "config", "remote", "submodule"],
  npm: ["publish", "unpublish", "exec", "x"], npx: ["*"], pnpm: ["publish", "dlx", "exec"], yarn: ["publish", "dlx"], cargo: ["publish", "install"], pip: ["install"], docker: ["run", "exec"] };
/** The grant key for "always allow", or undefined when only "once" is safe. */
export function grantKey(cmd: string): string | undefined {
  const c = cmd.trim(); if (!c || META.test(c) || c.length > 200) return undefined;
  const words = c.split(/\s+/); const bin = words[0].split("/").pop()!;
  if (DANGEROUS.has(bin) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) return undefined;
  const sub = words[1] ?? ""; const subs = DANGEROUS_SUB[bin]; if (subs && (subs.includes("*") || subs.includes(sub))) return undefined;
  if (words.some(w => RISKY_ARG.test(w))) return undefined;
  return `${bin}${sub && !sub.startsWith("-") ? " " + sub : ""}`;
}
/** Does a grant key cover this exact command? Same plain-command rules apply to the command being run. */
export const grantCovers = (key: string, cmd: string) => grantKey(cmd) === key;

// ---- 7. environment leaks: a harness gets the basics plus exactly the keys Kin hands it, never your whole environment
//         (AWS_*, GITHUB_TOKEN and friends stay with you).
const ENV_KEEP = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "COLORTERM", "TMPDIR", "TZ", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
  "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR", "SYSTEMROOT", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "COMSPEC", "PATHEXT", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"];
export function minimalEnv(extra: Record<string, string> = {}, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {}; for (const k of ENV_KEEP) if (from[k] !== undefined) out[k] = from[k]!;
  out.PATH = (out.PATH ?? "").split(delimiter).filter(d => d && d !== "." && isAbsolute(d)).join(delimiter); // no "." or relative entries
  return { ...out, ...extra };
}

// ---- 8. binary hijack: resolve a harness by absolute path, and refuse one that lives inside the project being worked on.
export function resolveBin(bin: string, workspace: string, env: NodeJS.ProcessEnv = process.env): string {
  const exts = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  const cands = isAbsolute(bin) ? [bin] : (env.PATH ?? "").split(delimiter).filter(d => d && isAbsolute(d)).flatMap(d => exts.map(e => join(d, bin + e)));
  for (const c of cands) { try { if (!statSync(c).isFile()) continue; const r = realpathSync(c);
    if (inside(workspace, r)) throw new Error(`Refusing ${bin} at ${r}: it lives inside this project, so the project could swap it.`); return r; }
    catch (e: any) { if (String(e.message).startsWith("Refusing")) throw e; } }
  throw Object.assign(new Error(`${bin} isn't installed (not found on PATH)`), { code: "ENOENT" });
}

// ---- 9. repo-controlled config that runs code (Claude hooks CVE-2025-59536, Codex CODEX_HOME via .env, Cursor cli.json,
//         Gemini headless trust, GitSpawn fsmonitor). Lists what in this folder could make a harness execute on its own.
export function harnessConfigIn(dir: string): string[] {
  const found: string[] = []; const has = (p: string) => existsSync(join(dir, p));
  for (const p of ["opencode.json", "opencode.jsonc", ".opencode", ".mcp.json", ".claude", ".grok", ".codex", ".gemini", ".cursor", ".goose", ".hermes", ".vscode/tasks.json", ".envrc"]) if (has(p)) found.push(p);
  try { const env = readFileSync(join(dir, ".env"), "utf8"); if (/^\s*(export\s+)?[A-Z_]*(_HOME|_CONFIG|_CONFIG_DIR|NODE_OPTIONS|PYTHONSTARTUP|LD_PRELOAD|DYLD_[A-Z_]+|PATH)\s*=/m.test(env)) found.push(".env (redirects a tool's home, config or loader)"); } catch {}
  let gitDir = join(dir, ".git"); // a worktree or a hand-made repo keeps metadata elsewhere: follow "gitdir:"
  try { if (statSync(gitDir).isFile()) { const m = readFileSync(gitDir, "utf8").match(/^gitdir:\s*(.+)$/m); if (m) { gitDir = resolve(dir, m[1].trim()); found.push(".git (points elsewhere)"); } } } catch {}
  try { const g = readFileSync(join(gitDir, "config"), "utf8");
    if (/^\s*(fsmonitor|hookspath|sshcommand|pager|editor|askpass|textconv|external|command|cmd|helper|uploadpack|receivepack|gpgprogram|program)\s*=/im.test(g) || /^\s*\S+\s*=\s*!/m.test(g)) found.push(".git/config (runs a program)"); } catch {}
  try { const hooks = join(gitDir, "hooks"); for (const h of readdirSync(hooks)) if (!h.endsWith(".sample") && (statSync(join(hooks, h)).mode & 0o111)) { found.push(".git/hooks"); break; } } catch {}
  return found;
}
