// Symbol search with a real language server (typescript-language-server), fenced with no network. Skips when not installed.
import assert from "node:assert";
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execSync } from "node:child_process";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { LspOrgan, lspFor } from "../src/organs/lsp.ts";
import { detect } from "../src/sandbox.ts";
const proj = mkdtempSync(join(tmpdir(), "lsp-"));
mkdirSync(join(proj, "src")); writeFileSync(join(proj, "src", "a.ts"), "export function redThread(): string { return 'red'; }\nexport class Spool { spin() { return redThread(); } }\n");
writeFileSync(join(proj, "src", "b.ts"), "import { Spool } from './a';\nexport const loom = new Spool();\n"); writeFileSync(join(proj, "tsconfig.json"), '{"compilerOptions":{"strict":true},"include":["src"]}');
let g = ""; try { g = join(execSync("npm root -g", { encoding: "utf8" }).trim(), "typescript"); } catch {}
if (!existsSync(join(g, "lib", "tsserver.js"))) { console.log("organ-lsp: skipped (no TypeScript 5 with tsserver installed)"); process.exit(0); }
mkdirSync(join(proj, "node_modules")); symlinkSync(g, join(proj, "node_modules", "typescript"));
const found = lspFor(proj); if (!found.length) { console.log("organ-lsp: skipped (typescript-language-server not on PATH)"); process.exit(0); }
const core = new DevCore(proj), gate = new Gate(core, { async ask() { return "once"; } }), unsafe = detect(true).backend === "none";
const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
const f = found[0]; assert.equal(f.server.id, "typescript"); assert.deepEqual(f.server.args, ["--stdio"]);
reg.add(new LspOrgan({ cwd: proj, core, ...f, sandbox: { mode: "workspace", unsafe }, extraReadable: [dirname(g)] }), { search: 5 });
const t0 = Date.now(); await reg.start(); assert.ok(reg.part("lsp:typescript")?.up, JSON.stringify(reg.weaker()));
const r = await reg.call("find_symbol", { query: "redThread" }); console.log(`organ-lsp: ${Date.now() - t0} ms, fence ${detect().backend}\n  ${r.text.split("\n").join("\n  ")}`);
assert.match(r.text, /function redThread src\/a\.ts:1/);
const c = await reg.call("find_symbol", { query: "Spool" }); assert.match(c.text, /class Spool src\/a\.ts:2/);
const n = await reg.call("find_symbol", { query: "zzzNothing" }); assert.equal(n.text, "no symbols match");
await reg.stop(); console.log("organ-lsp: ok");
