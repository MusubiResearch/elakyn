// The OpenCode organ: `opencode serve` in the fence with no network, reached only through Kin's relay; its read-only
// search tools through the registry and the Gate. Skips when OpenCode isn't installed.
import assert from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { OpenCodeOrgan } from "../src/organs/opencode.ts";
import { resolveBin } from "../src/safety.ts";
import { detect } from "../src/sandbox.ts";
const proj = mkdtempSync(join(tmpdir(), "oco-"));
try { resolveBin(process.env.ELAKYN_OPENCODE ?? "opencode", proj); } catch { console.log("organ-opencode: skipped (OpenCode isn't installed)"); process.exit(0); }
writeFileSync(join(proj, "a.ts"), "export function redThread() { return 'the thread is red'; }\n"); writeFileSync(join(proj, "notes.md"), "red notes\n");
const core = new DevCore(proj), gate = new Gate(core, { async ask() { return "once"; } });
const unsafe = detect(true).backend === "none";
const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
const oc = new OpenCodeOrgan({ cwd: proj, core, sandbox: { mode: "workspace", unsafe } }); reg.add(oc, { search: 5 });
const t0 = Date.now(); await reg.start(); console.log(`organ-opencode: up in ${Date.now() - t0} ms, fence ${reg.part("opencode")?.fence?.backend}, version ${reg.part("opencode")?.version}`);
assert.ok(reg.part("opencode")?.up, JSON.stringify(reg.weaker()));
assert.deepEqual(reg.tools("search").map(t => t.name).sort(), ["find_files", "grep"]);
const g = await reg.call("grep", { pattern: "thread is red" }); console.log("  grep:", g.text); assert.ok(g.ok); assert.match(g.text, /a\.ts:1: export function redThread/);
const f = await reg.call("find_files", { query: "notes" }); console.log("  find_files:", f.text); assert.match(f.text, /notes\.md/);
const bad = await reg.call("grep", {}); assert.match(bad.text, /pattern is required/);
assert.ok(core.read().some(e => e.kind === "organ.call" && (e.body as any).organ === "opencode"));
await reg.stop(); assert.equal((await oc.health()).ok, false);
console.log("organ-opencode: ok");
