// Rewind: a snapshot of the project before each turn, so a turn that went wrong can be undone, files and talk together.
// Kin never runs git in your repo (see shuttle.ts), so this isn't a worktree or a stash. Each snapshot is a list of
// files and their SHA-256, and each file's content is stored once under ~/.elakyn/rewind/<workspace>/blobs, so a turn
// that changed two files costs two files, not a copy of the repo. A stat cache (size + mtime) means unchanged files
// aren't read again. The same files are left out as in a helper's scratch copy: VCS, dependencies, build output and
// secrets (.env, keys). A rewind is itself snapshotted first, so `/rewind undo` puts things back.
//
// Layout: ~/.elakyn/rewind/<workspace-key>/blobs/<sha256>   (0600, written once)
//         ~/.elakyn/rewind/<workspace-key>/<session>.jsonl   one snapshot per line: {turn, at, said, files: {path: sha}}
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { defaultHome } from "./disk.ts";
import { SKIP } from "./shuttle.ts";

const SECRET = /^(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*|credentials(\.json)?)$/i;
export const REWIND_MAX_FILE = 2_000_000;
export const REWIND_MAX_FILES = 20_000;

export interface Snapshot { turn: number; at: number; said: string; files: Record<string, string>; kind?: "turn" | "before-rewind"; big?: number }
export interface RewindResult { ok: boolean; why?: string; written: string[]; removed: string[]; turn?: number }

const keyOf = (cwd: string) => { const abs = resolve(cwd); const base = abs.split(/[\\/]/).filter(Boolean).pop() ?? "root";
  return `${base.replace(/[^\w.-]/g, "_").slice(0, 40)}-${createHash("sha1").update(abs).digest("hex").slice(0, 8)}`; };

export class Rewind {
  readonly cwd: string; readonly dir: string; private blobs: string;
  private stat = new Map<string, { size: number; mtime: number; ctime: number; ino: number; sha: string; seen: number }>();
  /** Why snapshots are off for this folder (too many files), or undefined when they're on. */
  off?: string;
  constructor(cwd = process.cwd(), home = defaultHome()) {
    this.cwd = resolve(cwd); this.dir = join(home, "rewind", keyOf(cwd)); this.blobs = join(this.dir, "blobs");
    mkdirSync(this.blobs, { recursive: true, mode: 0o700 }); try { chmodSync(join(home, "rewind"), 0o700); chmodSync(this.dir, 0o700); chmodSync(this.blobs, 0o700); } catch {}
  }
  private log(session: string) { return join(this.dir, `${session.replace(/[^\w.-]/g, "_")}.jsonl`); }

  /** Every file a snapshot keeps, relative to the project, with forward slashes. */
  private walk(): { files: string[]; big: number } | undefined {
    const out: string[] = []; let big = 0;
    const go = (dir: string): boolean => {
      let names: string[]; try { names = readdirSync(dir); } catch { return true; }
      for (const n of names) {
        if (SKIP.has(n) || SECRET.test(n)) continue;
        const p = join(dir, n); let s; try { s = lstatSync(p); } catch { continue; }
        if (s.isSymbolicLink()) continue; // never followed, never restored: a link could point outside the project
        if (s.isDirectory()) { if (!go(p)) return false; continue; }
        if (!s.isFile()) continue;
        if (s.size > REWIND_MAX_FILE) { big++; continue; }
        out.push(relative(this.cwd, p).split(sep).join("/"));
        if (out.length > REWIND_MAX_FILES) return false;
      }
      return true;
    };
    return go(this.cwd) ? { files: out, big } : undefined;
  }
  private hashOf(rel: string): string | undefined {
    const p = join(this.cwd, rel); let s; try { s = statSync(p); } catch { return; }
    // trust the cache only for a file last changed well before we read it (git's "racy clean" rule): a write in the
    // same tick as our read would keep the same size and mtime
    const c = this.stat.get(rel);
    if (c && c.size === s.size && c.mtime === s.mtimeMs && c.ctime === s.ctimeMs && c.ino === s.ino && s.mtimeMs < c.seen - 2000) return c.sha;
    let data: Buffer; try { data = readFileSync(p); } catch { return; }
    const sha = createHash("sha256").update(data).digest("hex"), blob = join(this.blobs, sha);
    if (!existsSync(blob)) { writeFileSync(blob + ".tmp", data, { mode: 0o600 }); renameSync(blob + ".tmp", blob); }
    this.stat.set(rel, { size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs, ino: s.ino, sha, seen: Date.now() }); return sha;
  }
  private capture(): { files: Record<string, string>; big: number } | undefined {
    const w = this.walk();
    if (!w) { this.off = `this folder has more than ${REWIND_MAX_FILES} files, so I don't snapshot it`; return; }
    this.off = undefined; const files: Record<string, string> = {};
    for (const f of w.files) { const h = this.hashOf(f); if (h) files[f] = h; }
    return { files, big: w.big };
  }

  /** Snapshot the project as it is before turn `turn` of this session. Returns false when snapshots are off here. */
  snapshot(session: string, turn: number, said: string, kind: Snapshot["kind"] = "turn"): boolean {
    const c = this.capture(); if (!c) return false;
    const s: Snapshot = { turn, at: Date.now(), said: said.replace(/\s+/g, " ").slice(0, 120), files: c.files, kind, ...(c.big ? { big: c.big } : {}) };
    appendFileSync(this.log(session), JSON.stringify(s) + "\n", { mode: 0o600 }); return true;
  }
  /** This session's snapshots, oldest first. */
  list(session: string): Snapshot[] {
    const f = this.log(session); if (!existsSync(f)) return [];
    return readFileSync(f, "utf8").split("\n").flatMap(l => { try { return l ? [JSON.parse(l) as Snapshot] : []; } catch { return []; } });
  }
  /** The turn snapshots you can rewind to (one per turn, the latest if a turn was snapshotted twice). */
  turns(session: string): Snapshot[] {
    const by = new Map<number, Snapshot>(); for (const s of this.list(session)) if ((s.kind ?? "turn") === "turn") by.set(s.turn, s);
    return [...by.values()].sort((a, b) => a.turn - b.turn);
  }

  /** Put the project back to how it was before `turn`. Snapshots the present first (kind before-rewind), so undo() can
   *  bring it back. Files a snapshot leaves out (dependencies, secrets, big files) are never touched. */
  rewindTo(session: string, turn: number): RewindResult {
    const target = this.turns(session).find(s => s.turn === turn);
    if (!target) return { ok: false, why: `there's no snapshot from before turn ${turn + 1}`, written: [], removed: [] };
    if (!this.snapshot(session, turn, "(before rewind)", "before-rewind")) return { ok: false, why: this.off, written: [], removed: [] };
    return { ...this.apply(target.files), turn };
  }
  /** Undo the last rewind: back to how the project was just before it. */
  undo(session: string): RewindResult {
    const last = [...this.list(session)].reverse().find(s => s.kind === "before-rewind");
    if (!last) return { ok: false, why: "there's no rewind to undo", written: [], removed: [] };
    const r = this.apply(last.files);
    appendFileSync(this.log(session), JSON.stringify({ ...last, kind: "undone", at: Date.now() }) + "\n", { mode: 0o600 });
    return { ...r, turn: last.turn };
  }
  private apply(want: Record<string, string>): RewindResult {
    const now = this.capture(); if (!now) return { ok: false, why: this.off, written: [], removed: [] };
    for (const [f, sha] of Object.entries(want)) if (!existsSync(join(this.blobs, sha))) return { ok: false, why: `a stored copy of ${f} is missing, so I changed nothing`, written: [], removed: [] };
    const written: string[] = [], removed: string[] = [];
    for (const [f, sha] of Object.entries(want)) {
      if (now.files[f] === sha) continue;
      const p = this.inside(f); if (!p) continue;
      mkdirSync(dirname(p), { recursive: true }); if (!this.realInside(dirname(p))) continue; // never write through a symlinked folder
      writeFileSync(p + ".elakyn-rewind", readFileSync(join(this.blobs, sha))); renameSync(p + ".elakyn-rewind", p);
      this.stat.delete(f); written.push(f);
    }
    for (const f of Object.keys(now.files)) if (!(f in want)) { const p = this.inside(f); if (p && this.realInside(dirname(p))) { rmSync(p, { force: true }); this.stat.delete(f); removed.push(f); } }
    return { ok: true, written, removed };
  }
  /** A path from a snapshot, only if it lands inside the project. */
  private inside(rel: string): string | undefined {
    const p = resolve(this.cwd, rel); return p.startsWith(this.cwd + sep) ? p : undefined;
  }
  private realInside(dir: string): boolean {
    try { const root = realpathSync(this.cwd), d = realpathSync(dir); return d === root || d.startsWith(root + sep); } catch { return false; }
  }
  /** Forget this session's snapshots (blobs other sessions share stay). */
  forget(session: string) { rmSync(this.log(session), { force: true }); }
}
