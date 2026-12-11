// Provider logins from the shell, OpenCode-style: elakyn auth login|list|switch|logout, elakyn models.
// A key is never accepted as an argument (it would land in shell history and `ps`); it's typed hidden or piped in.
// `elakyn setup` reuses loginProvider() so there's one path into the keychain.
import { join } from "node:path";
import { Accounts, Catalog, defaultHome, defaultKeyring } from "../../../kin/src/index.ts";

export async function accountsCli(home = defaultHome(), agents?: { id: string; name: string }[]) {
  const cache = join(home, "cache", "models.json"); // an explicit CLI command is consent to fetch the public catalog
  if (Catalog.stale(cache)) try { await Catalog.refresh(cache); } catch {}
  return new Accounts({ home, keyring: defaultKeyring(home), agents });
}

export async function readSecret(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) { let d = ""; for await (const c of process.stdin) d += c; return d.trim(); }
  process.stdout.write(prompt); process.stdin.setRawMode(true); process.stdin.resume(); let buf = "";
  return new Promise((res, rej) => { const on = (b: Buffer) => { const s = b.toString("utf8"); if (s === "\x1b") { done(); return rej(new Error("cancelled")); }
    for (const ch of s) {
      if (ch === "\r" || ch === "\n") { done(); return res(buf); } if (ch === "\u0003") { done(); return rej(new Error("cancelled")); }
      if (ch === "\u007f" || ch === "\b") buf = [...buf].slice(0, -1).join(""); else if (ch >= " ") buf += ch; } };
    const done = () => { process.stdin.off("data", on); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); };
    process.stdin.on("data", on); });
}

/** Log in to one provider: hidden key → keychain → a check that it works. Returns the line to print. */
export async function loginProvider(a: Accounts, q: string, label: string, getKey: (prompt: string) => Promise<string | null>): Promise<{ ok: boolean; line: string }> {
  const p = a.catalog.find(q) ?? a.provider(q);
  if (!p) return { ok: false, line: `No provider called ${q}. See them all: elakyn auth login` };
  if (p.local) { const hit = (await a.probeLocal()).includes(p.id); return { ok: hit, line: hit ? `${p.name} is running. No key needed.` : `${p.name} isn't answering at ${p.base}. Start it, then run elakyn models.` }; }
  const key = await getKey(`${p.name} API key`); if (!key) return { ok: false, line: "No key entered, so nothing was saved." };
  a.login(p.id, key, label); const v = await a.verify(p.id);
  const hint = a.rows().find(r => r.provider === p.id && r.active)?.hint;
  return v.ok ? { ok: true, line: `Connected ${p.name} as "${label}" (${hint}). ${(await a.models(p.id)).length} models. Keys kept in: ${a.store}` }
    : { ok: false, line: `Saved ${p.name} as "${label}" (${hint}), but ${v.why}. Check the key, or remove it: elakyn auth logout ${p.id} ${label}` };
}

export async function authCommand(argv: string[]): Promise<number> {
  const a = await accountsCli(), [, sub, ...rest] = argv, opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
  try {
    if (rest.some(x => x === "--key" || x.startsWith("--key="))) throw new Error("Keys aren't taken as arguments. Run `elakyn auth login <provider>` and paste it, or pipe it in.");
    if (argv[0] === "models") { const p = sub; if (!p) await a.probeLocal(); const list = p ? await a.models(p) : await a.allModels(); console.log(list.join("\n") || "No connected providers. Run: elakyn auth login"); }
    else if (!sub || sub === "list") { await a.probeLocal(); const rows = a.rows();
      console.log(rows.length ? rows.map(r => `${r.active ? "●" : "○"} ${r.name.padEnd(22)} ${r.label.padEnd(18)} ${r.method.padEnd(6)} ${r.hint}`).join("\n") + `\n\nkeys kept in: ${a.store}` : "Nothing connected. Run: elakyn auth login"); }
    else if (sub === "login") {
      const label = opt("--label") ?? "default"; const q = rest[0];
      if (!q || !(a.catalog.find(q) ?? a.provider(q))) { console.log((q ? `No provider called ${q}. ` : "") + "Pick one:\n" + a.providers().slice(0, 30).map(x => `  ${x.id.padEnd(16)} ${x.name}`).join("\n") + "\n  …and more: elakyn auth login <id>"); return q ? 1 : 0; }
      const r = await loginProvider(a, q, label, async name => readSecret(`${name} (hidden): `));
      console.log(r.line); if (!r.ok && /isn't answering|No key/.test(r.line)) return 0;
    }
    else if (sub === "logout") { console.log(a.logout(rest[0], rest[1]) ? `Logged out of ${rest[0]}${rest[1] ? " " + rest[1] : ""}.` : "No saved account matches."); }
    else if (sub === "switch") { console.log(a.switch(rest[0], rest[1]) ? `${rest[0]} now uses "${rest[1]}".` : "No saved account matches."); }
    else console.log("elakyn auth [list | login <provider> [--label name] | switch <provider> <label> | logout <provider> [label]]   ·   elakyn models [provider]");
  } catch (e: any) { console.error(e.message ?? String(e)); return 1; }
  return 0;
}
