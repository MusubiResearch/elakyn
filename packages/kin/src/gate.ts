// The broker's "ask" made real: she pauses, asks you, and remembers what you allowed.
import type { CoreBridge, Effect } from "./core.ts";
import { existsSync, readFileSync, realpathSync, writeFileSync, renameSync } from "node:fs";
import { grantKey } from "./safety.ts";
import type { TrustStore } from "./trust.ts";
export type Answer = "once" | "always" | "deny";
/** extra.preview: the change a file edit would make, for the card to show. It's display only and never journaled. */
export interface Asker { ask(effect: Effect, why: string, extra?: { preview?: { path: string; before: string; after: string } }): Promise<Answer> }

// What an "always" remembers. undefined = this effect can only ever be allowed once:
// spending, any command with shell syntax (; && | $( ) …), dangerous commands (rm, curl, sudo, bash -c, git push…),
// and flags that write or run things (git -c, --output, find -exec, rg --pre…). That closes the "allowed by name" bypasses.
const scope = (e: Effect): string | undefined => {
  if (e.t === "read" || e.t === "write") return `${e.t}:${e.path}`;
  if (e.t === "exec") { const k = grantKey(e.cmd); return k ? `exec:${k}` : undefined; }
  if (e.t === "network") { try { return `network:${new URL(e.url).host}`; } catch { return undefined; } }
  return e.t === "send" ? `send:${e.to}` : undefined;
};

/** Where one folder stands with Kin's Gate: trusted for good, for this launch, refused for this launch, or not asked. */
export type FolderTrust = { state: "always"; at?: string } | { state: "once" } | { state: "denied" } | { state: "ask"; changed: boolean };

export class Gate {
  private core: CoreBridge; private asker: Asker; private grants = new Set<string>();
  private file?: string; private project: string; private all = new Set<string>();
  /** Folder trust: "always" answers live in this store (Kin's ~/.elakyn/trusted.json); once and deny last this launch. */
  private trust?: TrustStore; private folders = new Map<string, boolean>();
  /** file keeps "always" grants across restarts; project scopes them, so a grant in one repo never applies in another. */
  constructor(core: CoreBridge, asker: Asker, file?: string, opts: { project?: string; trust?: TrustStore } = {}) {
    this.core = core; this.asker = asker; this.file = file; this.project = opts.project ?? ""; this.trust = opts.trust;
    if (file && existsSync(file)) for (const k of JSON.parse(readFileSync(file, "utf8")) as string[]) {
      this.all.add(k); const i = k.indexOf("::"); if (i >= 0 && k.slice(0, i) === this.project) this.grants.add(k.slice(i + 2)); }
  }
  private persist() {
    if (!this.file) return; for (const k of [...this.all]) if (k.startsWith(this.project + "::")) this.all.delete(k);
    for (const g of this.grants) this.all.add(`${this.project}::${g}`);
    writeFileSync(this.file + ".tmp", JSON.stringify([...this.all]), { mode: 0o600 }); renameSync(this.file + ".tmp", this.file);
  }
  /** Resolves true if the effect may run. Every decision is journaled. */
  async check(e: Effect, opts: { quiet?: boolean; preview?: { path: string; before: string; after: string } } = {}): Promise<boolean> {
    if (e.t === "trust") return this.checkFolder(e, opts);
    const d = this.core.decide(e), key = scope(e);
    if (d.d === "allow") { this.core.journal("gate.allow", { e }); return true; }
    if (d.d === "deny") { this.core.journal("gate.deny", { e, why: d.why }); return false; }
    if (key && this.grants.has(key)) { this.core.journal("gate.granted", { e, key }); return true; }
    if (opts.quiet) { this.core.journal("gate.skipped", { e, why: "idle work never interrupts you" }); return false; }
    const a = await this.asker.ask(e, d.why, opts.preview && e.t === "write" && opts.preview.path === e.path ? { preview: opts.preview } : undefined);
    this.core.journal("gate.asked", { e, why: d.why, answer: a });
    if (a === "always") { if (key) { this.grants.add(key); this.persist(); } else this.core.journal("gate.once-only", { e, why: "this can't be remembered safely, so it was allowed once" }); }
    if (a === "once" && e.t === "network" && key) this.onceHosts.add(key);
    return a !== "deny";
  }
  /** Hosts you answered "Allow once" for in this launch. check() still asks again for each new call (once means once);
   *  this only lets a read-only look that follows, like /status pinging the model you just allowed, skip a second card.
   *  It never grants anything by itself and is not saved. */
  private onceHosts = new Set<string>();
  allowedOnceThisLaunch(e: Effect): boolean { const k = e.t === "network" ? scope(e) : undefined; return !!k && this.onceHosts.has(k); }
  /** Before her tools start in a folder: asked once per launch, unless you trusted it with "always" (and the files there
   *  that make tools run code on their own haven't changed since). An "always" goes to the trust store, not to grants. */
  private async checkFolder(e: Extract<Effect, { t: "trust" }>, opts: { quiet?: boolean }): Promise<boolean> {
    const t = this.trust?.trusted(e.dir);
    if (t?.ok) { this.core.journal("gate.trusted", { e }); return true; }
    const seen = this.folders.get(this.dirKey(e.dir));
    if (seen !== undefined) { this.core.journal(seen ? "gate.granted" : "gate.deny", { e, why: seen ? "trusted for this launch" : "you said no for this launch" }); return seen; }
    const d = this.core.decide(e);
    if (d.d === "allow") { this.core.journal("gate.allow", { e }); return true; }
    if (d.d === "deny") { this.core.journal("gate.deny", { e, why: d.why }); return false; }
    if (opts.quiet) { this.core.journal("gate.skipped", { e, why: "not trusted yet, and nothing asks here" }); return false; }
    const why = t?.changed ? "changed since trusted" : d.why;
    const a = await this.asker.ask(e, why);
    this.core.journal("gate.asked", { e, why, answer: a });
    if (a === "always") { if (this.trust) this.trust.grant(e.dir); else this.core.journal("gate.once-only", { e, why: "no trust store, so it was trusted for this launch" }); }
    this.folders.set(this.dirKey(e.dir), a !== "deny");
    return a !== "deny";
  }
  private dirKey(d: string) { try { return realpathSync(d); } catch { return d.replace(/\/+$/, ""); } }
  /** Where a folder stands, without asking. */
  folder(dir: string): FolderTrust {
    const t = this.trust?.trusted(dir); if (t?.ok) return { state: "always", at: t.at };
    const seen = this.folders.get(this.dirKey(dir)); if (seen !== undefined) return seen ? { state: "once" } : { state: "denied" };
    return { state: "ask", changed: !!t?.changed };
  }
  /** Forget a folder's trust: the "always" in the store and this launch's answer. Her tools ask again next time. */
  revokeFolder(dir: string): boolean {
    const a = this.folders.delete(this.dirKey(dir)), b = this.trust ? this.trust.revoke(dir) : false;
    this.core.journal("gate.untrust", { dir }); return a || b;
  }
  revoke(key?: string) { key ? this.grants.delete(key) : this.grants.clear(); this.persist(); this.core.journal("gate.revoke", { key: key ?? "all" }); }
  list() { return [...this.grants]; }
}
