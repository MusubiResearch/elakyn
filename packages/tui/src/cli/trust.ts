// elakyn trust: which folders Kin's tools may start in without asking. Trust is answered on the Gate's card in the app
// (once, always or deny); only "always" is remembered, in Kin's own ~/.elakyn/trusted.json. This lists it and takes it
// back. It never grants trust: that is the Gate's question, asked in the app where you can see the folder.
//   elakyn trust                    this folder, then every remembered folder
//   elakyn trust --revoke [dir]     forget this folder (or dir)
//   elakyn trust --revoke --all     forget every folder
import { resolve } from "node:path";
import { homedir } from "node:os";
import { TrustStore, defaultHome } from "../../../kin/src/index.ts";
import { c, mark, say } from "./term.ts";

export function trustCommand(argv: string[], o: { home?: string; cwd?: string } = {}): number {
  const store = new TrustStore(o.home ?? defaultHome()), cwd = o.cwd ?? process.cwd(), h = process.env.HOME ?? homedir();
  const tilde = (p: string) => h && p.startsWith(h + "/") ? "~" + p.slice(h.length) : p;
  const rest = argv.slice(1);
  if (rest.includes("--revoke") || rest[0] === "revoke") {
    if (rest.includes("--all")) { const n = store.list().length; store.revoke(); say(n ? `Forgot ${n} trusted folder${n === 1 ? "" : "s"}. Kin's tools ask again before they start anywhere.` : "No folder was trusted."); return 0; }
    const arg = rest.find(a => !a.startsWith("-") && a !== "revoke"); const dir = resolve(cwd, arg ?? ".");
    say(store.revoke(dir) ? `Forgot ${tilde(dir)}. Kin's tools ask again before they start there.` : `${tilde(dir)} wasn't trusted, so there was nothing to forget.`); return 0;
  }
  if (rest.length) { console.log("elakyn trust [--revoke [dir] | --revoke --all]"); return 1; }
  const here = store.trusted(cwd);
  say(here.ok ? `This folder is trusted${here.at ? ` since ${here.at.slice(0, 10)}` : ""}: Kin's tools start here without asking.`
    : here.changed ? "This folder was trusted, but files here that make tools run code changed since, so Kin will ask again."
    : "This folder isn't trusted: Kin asks once (Allow once, Always or Deny) before her tools start here.");
  const all = store.list();
  if (all.length) { console.log(c.bold("  Trusted (Always):")); for (const t of all) console.log(`  ${mark.ok()} ${tilde(t.dir)}${t.at ? c.dim(`  since ${t.at.slice(0, 10)}`) : ""}`); }
  else console.log(c.dim("  No folder is trusted with Always."));
  console.log(c.dim(`  kept in ${tilde(store.where())} · elakyn trust --revoke [dir] forgets one`)); return 0;
}
