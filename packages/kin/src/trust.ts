// Folder trust, like Grok's: a folder holding files that make a harness run code on its own (MCP servers, hooks,
// plugins, git fsmonitor…) must be trusted before a spool starts there. Trust is pinned to what those files said
// when you agreed; if any of them changes, Kin asks again (the re-check Codex's project config never had).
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
export class TrustStore {
  private file: string; private map: Record<string, string>;
  constructor(home: string) { this.file = join(home, "trusted.json"); try { this.map = JSON.parse(readFileSync(this.file, "utf8")); } catch { this.map = {}; } }
  private key(dir: string) { try { return realpathSync(dir); } catch { return dir; } }
  check(dir: string): TrustCheck {
    const found = harnessConfigIn(dir); if (!found.length) return { ok: true, found, changed: false };
    const pinned = this.map[this.key(dir)]; const now = fingerprint(dir, found);
    return { ok: pinned === now, found, changed: !!pinned && pinned !== now };
  }
  grant(dir: string) { this.map[this.key(dir)] = fingerprint(dir, harnessConfigIn(dir)); this.save(); }
  revoke(dir?: string) { if (dir) delete this.map[this.key(dir)]; else this.map = {}; this.save(); }
  private save() { const d = join(this.file, ".."); mkdirSync(d, { recursive: true, mode: 0o700 }); const t = `${this.file}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(this.map, null, 2), { mode: 0o600 }); renameSync(t, this.file); }
}
