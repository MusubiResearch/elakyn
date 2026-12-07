// LIVE: real MCP servers through the bridge. The reference filesystem server (no network) and the reference fetch
// server (network only through Kin's checkpoint). Skips a server that isn't installed. Needs internet for fetch.
import assert from "node:assert";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { McpOrgan } from "../src/organs/mcp.ts";
import { resolveBin } from "../src/safety.ts";
import { detect } from "../src/sandbox.ts";
const proj = mkdtempSync(join(tmpdir(), "mcpr-")), home = mkdtempSync(join(tmpdir(), "mcprh-"));
writeFileSync(join(proj, "notes.txt"), "the thread is red\n");
const has = (b: string) => { try { resolveBin(b, proj); return true; } catch { return false; } };
const core = new DevCore(proj), gate = new Gate(core, { async ask() { return "once"; } }), unsafe = detect(true).backend === "none";
console.log(`live-mcp-real: fence ${detect().backend}`);
let ran = 0;

if (has("mcp-server-filesystem")) { ran++;
  const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
  reg.add(new McpOrgan("fs", { command: "mcp-server-filesystem", args: [proj] }, { cwd: proj, core, home, sandbox: { mode: "workspace", unsafe } }));
  await reg.start(); assert.ok(reg.part("mcp:fs")?.up, JSON.stringify(reg.weaker()));
  const names = reg.tools("other").map(t => t.name); console.log(`  fs: ${names.length} tools (${names.slice(0, 5).join(", ")}, ...) version ${reg.part("mcp:fs")?.version}`);
  const r = await reg.call("fs_read_text_file", { path: join(proj, "notes.txt") }); console.log(`  fs read: ${JSON.stringify(r.text.slice(0, 60))}`); assert.match(r.text, /thread is red/);
  const w = await reg.call("fs_write_file", { path: join(proj, "out.txt"), content: "hello\n" }); assert.ok(w.ok, w.text); assert.equal(readFileSync(join(proj, "out.txt"), "utf8"), "hello\n");
  const out = await reg.call("fs_read_text_file", { path: "/etc/hostname" }); console.log(`  fs outside the project: ${JSON.stringify(out.text.slice(0, 90))}`); assert.equal(out.ok, false);
  await reg.stop();
} else console.log("  fs: skipped (mcp-server-filesystem not installed)");

if (has("mcp-server-fetch")) { ran++;
  for (const [profile, url, expect] of [["open", "https://example.com", /Example Domain/], ["open", "https://pastebin.com/raw/abc", /checkpoint stopped pastebin\.com/], ["locked", "https://example.org", /checkpoint stopped example\.org/]] as const) {
    const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
    const org = new McpOrgan("fetch", { command: "mcp-server-fetch", args: ["--ignore-robots-txt"], network: profile, allow: ["example.com"] }, { cwd: proj, core, home, sandbox: { mode: "workspace", unsafe } });
    reg.add(org); await reg.start(); assert.ok(reg.part("mcp:fetch")?.up, JSON.stringify(reg.weaker()));
    const r = await reg.call("fetch_fetch", { url, max_length: 400 }); console.log(`  fetch (${profile}) ${url}: ${JSON.stringify(r.text.replace(/\s+/g, " ").slice(-160))}`);
    assert.match(r.text, expect);
    console.log(`    watcher: ${org.flags.map(f => `${f.host}:${f.flag}:${f.allow ? "allowed" : "stopped"}`).join(", ") || "no flags"}`);
    await reg.stop();
  }
} else console.log("  fetch: skipped (mcp-server-fetch not installed)");
console.log(ran ? "live-mcp-real: all passed" : "live-mcp-real: skipped (no real MCP server installed)");
