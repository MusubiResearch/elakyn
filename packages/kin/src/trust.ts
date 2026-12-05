// Folder trust, like Grok's. Two uses:
// - check(): a folder holding files that make a harness run code on its own (MCP servers, hooks, plugins, git
//   fsmonitor…) must be trusted before a spool starts there.
// - trusted(): Kin's Gate asks once before her tools start in any folder you haven't trusted (the "trust" effect);
//   an "always" answer is kept here, in Kin's own ~/.elakyn/trusted.json, never in an organ's state.
// Trust is pinned to what those files said when you agreed; if any of them changes, Kin asks again (the re-check
// Codex's project config never had).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harnessConfigIn } from "./safety.ts";

function fingerprint(dir: string, found: string[]): string {
  const h = createHash("sha256"); let budget = 2_000_000;
  const add = (p: string, depth: number) => { if (budget <= 0) return; let st; try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) { if (depth > 3) return; for (const n of readdirSync(p).sort()) { h.update(`\n#${n}`); add(join(p, n), depth + 1); } }
    else if (st.isFile()) { const b = readFileSync(p).subarray(0, Math.min(st.size, budget)); budget -= b.length; h.update(`${st.mode & 0o111}:`); h.update(b); } };
  for (const f of found) { const rel = f.split(" ")[0]; h.update(`\n@${rel}`); add(join(dir, rel), 0); }
  return h.digest("hex");
}
export interface TrustCheck { ok: boolean; found: string[]; changed: boolean }
/** One remembered "always": the folder, the fingerprint of its run-on-their-own files, and when you said yes. */
export interface TrustRecord { dir: string; at?: string }
export class TrustStore {
  private file: string; private map: Record<string, string>; private when: Record<string, string>;
  constructor(home: string) { this.file = join(home, "trusted.json"); try { this.map = JSON.parse(readFileSync(this.file, "utf8")); } catch { this.map = {}; }
    try { this.when = JSON.parse(readFileSync(`${this.file.slice(0, -5)}-at.json`, "utf8")); } catch { this.when = {}; } }
  readonly where = () => this.file;
  private key(dir: string) { try { return realpathSync(dir); } catch { return dir; } }
  check(dir: string): TrustCheck {
    const found = harnessConfigIn(dir); if (!found.length) return { ok: true, found, changed: false };
    const pinned = this.map[this.key(dir)]; const now = fingerprint(dir, found);
    return { ok: pinned === now, found, changed: !!pinned && pinned !== now };
  }
  /** For Kin's tools: has this folder been trusted with "always", and is it still what you trusted? Unlike check(), a
   *  folder with no run-on-their-own files isn't trusted until you say so. changed: its config files changed since. */
  trusted(dir: string): TrustCheck & { at?: string } {
    const k = this.key(dir), found = harnessConfigIn(dir), pinned = this.map[k];
    if (pinned === undefined) return { ok: false, found, changed: false };
    const ok = pinned === fingerprint(dir, found); return { ok, found, changed: !ok, at: this.when[k] };
  }
  /** Every folder trusted with "always". */
  list(): TrustRecord[] { return Object.keys(this.map).sort().map(dir => ({ dir, at: this.when[dir] })); }
  grant(dir: string) { const k = this.key(dir); this.map[k] = fingerprint(dir, harnessConfigIn(dir)); this.when[k] = new Date().toISOString(); this.save(); }
  /** Forget one folder (true if it was trusted), or every folder. */
  revoke(dir?: string): boolean { let had = true; if (dir) { const k = this.key(dir); had = k in this.map; delete this.map[k]; delete this.when[k]; } else { this.map = {}; this.when = {}; } this.save(); return had; }
  private save() { const d = join(this.file, ".."); mkdirSync(d, { recursive: true, mode: 0o700 });
    for (const [f, v] of [[this.file, this.map], [`${this.file.slice(0, -5)}-at.json`, this.when]] as const) {
      const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(v, null, 2), { mode: 0o600 }); renameSync(t, f); } }
}
