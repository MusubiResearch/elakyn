#!/usr/bin/env bun
// Elakyn's entry point. Shell commands run here without loading the terminal UI, so --version, doctor and setup work
// even on a box where OpenTUI's native library can't load. Anything else opens Kin (tui.ts).
//   bun src/main.ts [-c | --resume [id] | dashboard | --unsafe]   ·   sessions list|search <q>|delete <id>   ·   export <id> [file]
import { writeFileSync } from "node:fs";
import { SessionStore, ago } from "../../kin/src/index.ts";
import { VERSION, CODENAME, TARGET } from "./version.ts";

// a model, search instance or tool host on this machine is never reached through a proxy (Bun's fetch follows HTTP_PROXY,
// which would send a local Ollama or Kin's own relay off the machine, or fail)
{ const loop = ["127.0.0.1", "localhost", "::1"]; const cur = (process.env.NO_PROXY ?? process.env.no_proxy ?? "").split(",").map(s => s.trim()).filter(Boolean);
  process.env.NO_PROXY = [...new Set([...cur, ...loop])].join(","); }
// musl release builds carry their libc in the build; OpenTUI reads it to pick its native library
if (process.env.ELAKYN_BUILD_LIBC === "musl") process.env.OPENTUI_LIBC ??= "musl";

const argv = process.argv.slice(2), cmd = argv[0];
const exit = (code: number) => process.exit(code);

// Internal: the relay and bridge Kin starts inside a fence. A release binary has no .ts files to run, so it runs itself.
if (cmd === "__relay" || cmd === "__bridge") {
  const { runRelay, runBridge } = await import("../../kin/src/organs/pipes.ts");
  (cmd === "__relay" ? runRelay : runBridge)(argv.slice(1));
  await new Promise(() => {}); // runs until its child exits (it calls process.exit)
}

// Internal: check a release signature for the installer (elakyn update), so an update is checked even with no minisign.
if (cmd === "__verify-sig") {
  const { readFileSync } = await import("node:fs"); const { verifyMinisign } = await import("../../kin/src/signature.ts");
  const [file, sig, key] = argv.slice(1);
  const r = file && sig && key ? verifyMinisign(readFileSync(file), readFileSync(sig, "utf8"), key) : { ok: false as const, why: "usage: elakyn __verify-sig <file> <file.minisig> <public key>" };
  if (!r.ok) console.error(r.why); exit(r.ok ? 0 : 1);
}

if (cmd === "--version" || cmd === "-v" || cmd === "version") {
  console.log(`elakyn ${VERSION}`); if (cmd === "version" || argv.includes("--verbose")) console.log(`"${CODENAME}" · ${TARGET} · bun ${process.versions.bun ?? "?"}`); exit(0);
}
if (cmd === "--help" || cmd === "-h" || cmd === "help") { console.log(`elakyn ${VERSION}: the harness that runs your harnesses

  elakyn                      open Kin in this folder
  elakyn -c                   continue the last thread here
  elakyn --resume [id]        pick a saved thread
  elakyn --unsafe             let Kin's tools start even where there's no OS sandbox (this launch only)
  elakyn dashboard            every thread at a glance
  elakyn sessions list|search <q>|delete <id>
  elakyn export <id> [file]   a thread as markdown
  elakyn auth login|list|switch|logout
  elakyn models [provider]
  elakyn accounts             every agent's accounts (Kin, Hermes Agent, OpenCode, …): which one each uses
         add <agent> [provider] · use <agent> <account|system> · remove <agent> <account>

  elakyn setup                the first-run wizard (runs on its own the first time): name, a brain (local first, or your key), the fence
  elakyn doctor [--json]      what Kin can do right now, then this install; exits 1 if the install needs fixing
         [--details] [--offline]   the tools behind each ability · don't ping the model
  elakyn trust [--revoke [dir] | --revoke --all]   folders Kin's tools may start in without asking
  elakyn spool add <agent>    install opencode, claude, codex, grok or hermes with its own installer (asks first)
  elakyn update [--channel stable|next] [version] [--rollback]
  elakyn uninstall [--keep-data | --yes]
  elakyn --version`); exit(0); }

if (cmd === "sessions" || cmd === "export") {
  const sessions = new SessionStore(process.cwd());
  const row = (s: { id: string; title: string; updated: number; turns: number }) => `${s.id.slice(0, 8)}  ${ago(s.updated).padStart(8)}  ${String(s.turns).padStart(3)} turn${s.turns === 1 ? " " : "s"}  ${s.title}`;
  if (cmd === "sessions") {
    const [, sub, ...rest] = argv; const q = rest.join(" ");
    if (!sub || sub === "list") console.log(sessions.list().map(row).join("\n") || "No saved sessions in this folder yet.");
    else if (sub === "search") console.log(sessions.search(q).map(row).join("\n") || "Nothing matches.");
    else if (sub === "delete") { const id = sessions.resolveId(q); if (id) { sessions.remove(id); console.log(`Deleted ${id}.`); } else console.log("No single session matches that id."); }
    else console.log("elakyn sessions [list | search <text> | delete <id>]");
    exit(0);
  }
  const id = sessions.resolveId(argv[1] ?? "") ?? (argv[1] ? undefined : sessions.latest()?.id); const md = id && sessions.export(id);
  if (!md) { console.log("No single session matches that id."); exit(1); }
  if (argv[2]) { writeFileSync(argv[2], md!); console.log(`Wrote ${argv[2]}.`); } else console.log(md); exit(0);
}
if (cmd === "accounts" || cmd === "account") exit(await (await import("./cli/accounts.ts")).accountsCommand(argv));
if (cmd === "auth" || cmd === "models") exit(await (await import("./cli/auth.ts")).authCommand(argv));
if (cmd === "doctor") exit(await (await import("./cli/doctor.ts")).doctorCommand(argv));
if (cmd === "setup") exit(await (await import("./cli/setup.ts")).setupCommand(argv));
if (cmd === "trust") exit((await import("./cli/trust.ts")).trustCommand(argv));
if (cmd === "spool" || cmd === "spools") exit(await (await import("./cli/spool.ts")).spoolCommand(argv));
if (cmd === "update" || cmd === "upgrade") exit(await (await import("./cli/update.ts")).updateCommand(argv));
if (cmd === "uninstall") exit(await (await import("./cli/update.ts")).uninstallCommand(argv));

// first launch: no setup yet and a real terminal, so the wizard runs first (Esc skips; elakyn setup re-runs it)
if (!cmd && process.stdin.isTTY && !process.env.ELAKYN_NO_SETUP) {
  const { loadPrefs } = await import("./cli/prefs.ts"); const { defaultHome } = await import("../../kin/src/index.ts");
  if (!loadPrefs(defaultHome()).setup) await (await import("./cli/setup.ts")).setup();
}
await import("./tui.ts");
