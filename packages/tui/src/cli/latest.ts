// Is there a newer Elakyn? One read of the latest GitHub release, at most once a day, through Kin's Gate. Nothing is
// downloaded here: /update and `elakyn update` run the embedded installer, which checks SHA-256 and keeps .old to roll back.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const LATEST_URL = "https://api.github.com/repos/MusubiResearch/elakyn/releases/latest";
const DAY = 24 * 60 * 60 * 1000;

/** 0.10.2 vs 0.9.9 compared as numbers; a pre-release (0.11.0-rc.1) is older than its release. */
export function newer(a: string, b: string): boolean {
  const p = (v: string) => { const [core, pre] = v.replace(/^v/, "").split("-", 2); return { n: core.split(".").map(x => Number(x) || 0), pre }; };
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) > (y.n[i] ?? 0);
  return !x.pre && !!y.pre;
}

export interface Latest { version: string; url: string; checked: string }
/** The latest release, from cache when checked in the last day. allow is the Gate (false: no call, undefined result). */
export async function latest(o: { home: string; allow: (url: string) => Promise<boolean>; fetch?: typeof fetch; now?: number; force?: boolean }): Promise<Latest | undefined> {
  const file = join(o.home, "cache", "latest.json"), now = o.now ?? Date.now();
  if (!o.force) { try { const c = JSON.parse(readFileSync(file, "utf8")) as Latest; if (now - Date.parse(c.checked) < DAY) return c; } catch {} }
  if (!(await o.allow(LATEST_URL))) return undefined;
  try {
    const r = await (o.fetch ?? fetch)(LATEST_URL, { redirect: "error", headers: { accept: "application/vnd.github+json", "user-agent": "elakyn" }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return undefined; const j = await r.json() as { tag_name?: string; html_url?: string };
    if (!j.tag_name) return undefined;
    const l = { version: j.tag_name.replace(/^v/, ""), url: j.html_url ?? "", checked: new Date(now).toISOString() };
    try { mkdirSync(join(o.home, "cache"), { recursive: true }); writeFileSync(file, JSON.stringify(l) + "\n", { mode: 0o600 }); } catch {}
    return l;
  } catch { return undefined; }
}
