// Where secrets live. Order: the OS keychain (macOS Keychain via `security`, Linux Secret Service via `secret-tool`),
// else a 0600 file in a 0700 folder, refused if its permissions were loosened (the way ssh treats keys).
// Secrets never pass through argv where another user could read them in `ps`: they go in over stdin.
// Nothing here logs, journals, or returns a secret except get().
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Keyring { name: string; get(id: string): string | undefined; set(id: string, secret: string): void; remove(id: string): void }
const SERVICE = "elakyn";
const has = (bin: string) => spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" }).status === 0;

/** macOS: the secret is passed on stdin to `security -w` (prompted form), never on the command line. */
class MacKeychain implements Keyring {
  name = "macOS Keychain";
  get(id: string) { const r = spawnSync("security", ["find-generic-password", "-s", SERVICE, "-a", id, "-w"], { encoding: "utf8" }); return r.status === 0 ? r.stdout.replace(/\n$/, "") : undefined; }
  set(id: string, secret: string) {
    // `security -i` reads its command from stdin, so the secret never appears in the process list.
    if (/[\r\n\0]/.test(secret)) throw new Error("A key can't contain line breaks");
    const q = (v: string) => `"${v.replace(/["\\]/g, m => "\\" + m)}"`;
    const r = spawnSync("security", ["-i"], { input: `add-generic-password -U -s ${q(SERVICE)} -a ${q(id)} -l ${q("Elakyn: " + id)} -w ${q(secret)}\n`, encoding: "utf8" });
    if (r.status !== 0 || /error/i.test(r.stderr)) throw new Error("Keychain refused the secret");
  }
  remove(id: string) { spawnSync("security", ["delete-generic-password", "-s", SERVICE, "-a", id], { stdio: "ignore" }); }
}
/** Linux desktop: libsecret's secret-tool reads the secret from stdin. */
class SecretService implements Keyring {
  name = "Secret Service";
  get(id: string) { const r = spawnSync("secret-tool", ["lookup", "service", SERVICE, "account", id], { encoding: "utf8", timeout: 5000 }); return r.status === 0 && r.stdout ? r.stdout.replace(/\n$/, "") : undefined; }
  set(id: string, secret: string) { const r = spawnSync("secret-tool", ["store", "--label", `Elakyn: ${id}`, "service", SERVICE, "account", id], { input: secret, timeout: 10000 }); if (r.status !== 0) throw new Error("Secret Service refused the secret"); }
  remove(id: string) { spawnSync("secret-tool", ["clear", "service", SERVICE, "account", id], { stdio: "ignore", timeout: 5000 }); }
}
/** Fallback for servers and containers: one JSON file, owner-only, written atomically. */
export class FileKeyring implements Keyring {
  name = "file (owner-only)"; private path: string;
  constructor(path: string) { this.path = path; }
  private load(): Record<string, string> {
    if (!existsSync(this.path)) return {};
    if (process.platform !== "win32") { const mode = statSync(this.path).mode & 0o777;
      if (mode & 0o077) throw new Error(`${this.path} is readable by others (mode ${mode.toString(8)}). Run: chmod 600 "${this.path}"`); }
    return JSON.parse(readFileSync(this.path, "utf8"));
  }
  private save(all: Record<string, string>) {
    const dir = dirname(this.path); mkdirSync(dir, { recursive: true, mode: 0o700 }); try { chmodSync(dir, 0o700); } catch {}
    const tmp = `${this.path}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 }); renameSync(tmp, this.path);
  }
  get(id: string) { return this.load()[id]; }
  set(id: string, secret: string) { const a = this.load(); a[id] = secret; this.save(a); }
  remove(id: string) { const a = this.load(); delete a[id]; this.save(a); }
}

/** ELAKYN_KEYRING=file forces the file store (tests, headless boxes). */
export function defaultKeyring(home: string): Keyring {
  if (process.env.ELAKYN_KEYRING !== "file") {
    if (process.platform === "darwin" && has("security")) return new MacKeychain();
    if (process.platform === "linux" && process.env.DBUS_SESSION_BUS_ADDRESS && has("secret-tool")) return new SecretService();
  }
  return new FileKeyring(join(home, "credentials.json"));
}
/** For display only: never more than the last four characters. */
export const mask = (s?: string) => !s ? "" : s.length <= 8 ? "••••" : `••••${s.slice(-4)}`;
