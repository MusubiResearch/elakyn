#!/usr/bin/env bun
// Elakyn's entry point. Shell commands run here without loading the terminal UI, so --version, doctor and setup work
// even on a box where OpenTUI's native library can't load. Anything else opens Kin (tui.ts).
//   bun src/main.ts [-c | --resume [id] | dashboard | --unsafe]   ·   sessions list|search <q>|delete <id>   ·   export <id> [file]
import { writeFileSync } from "node:fs";
import { SessionStore, ago } from "../../kin/src/index.ts";
import { VERSION, CODENAME, TARGET } from "./version.ts";

// musl release builds carry their libc in the build; OpenTUI reads it to pick its native library
if (process.env.ELAKYN_BUILD_LIBC === "musl") process.env.OPENTUI_LIBC ??= "musl";

const argv = process.argv.slice(2), cmd = argv[0];
const exit = (code: number) => process.exit(code);

if (cmd === "--version" || cmd === "-v" || cmd === "version") {
  console.log(`elakyn ${VERSION}`); if (cmd === "version" || argv.includes("--verbose")) console.log(`"${CODENAME}" · ${TARGET} · bun ${process.versions.bun ?? "?"}`); exit(0);
}
if (cmd === "--help" || cmd === "-h" || cmd === "help") { console.log(`elakyn ${VERSION}: the harness that runs your harnesses

  elakyn                      open Kin in this folder
  elakyn -c                   continue the last thread here
  elakyn --resume [id]        pick a saved thread
  elakyn --unsafe             let spools start even where there's no OS sandbox (this launch only)
  elakyn dashboard            every thread at a glance
  elakyn sessions list|search <q>|delete <id>
  elakyn export <id> [file]   a thread as markdown
  elakyn auth login|list|switch|logout
  elakyn models [provider]

  elakyn setup                a short first run: your name, a provider, the fence, your agents
  elakyn doctor [--json]      check this install; exits 1 if something needs fixing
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
if (cmd === "auth" || cmd === "models") exit(await (await import("./cli/auth.ts")).authCommand(argv));
if (cmd === "doctor") exit(await (await import("./cli/doctor.ts")).doctorCommand(argv));
if (cmd === "setup") exit(await (await import("./cli/setup.ts")).setupCommand(argv));
if (cmd === "spool" || cmd === "spools") exit(await (await import("./cli/spool.ts")).spoolCommand(argv));
if (cmd === "update" || cmd === "upgrade") exit(await (await import("./cli/update.ts")).updateCommand(argv));
if (cmd === "uninstall") exit(await (await import("./cli/update.ts")).uninstallCommand(argv));

await import("./tui.ts");
