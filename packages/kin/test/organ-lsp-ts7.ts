// Symbol search on a TypeScript 7 project, through its own `tsc --lsp --stdio`. Skips when /tmp/ts7-style install is unavailable offline.
import assert from "node:assert";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { LspOrgan, lspFor } from "../src/organs/lsp.ts";
import { detect } from "../src/sandbox.ts";
const proj = mkdtempSync(join(tmpdir(), "lsp7-"));
mkdirSync(join(proj, "src")); writeFileSync(join(proj, "src", "a.ts"), "export function redThread(): string { return 'red'; }\nexport class Spool { spin() { return redThread(); } }\n");
writeFileSync(join(proj, "tsconfig.json"), '{"compilerOptions":{"strict":true},"include":["src"]}'); writeFileSync(join(proj, "package.json"), '{"name":"t","private":true}');
try { execSync("npm i typescript@7 --no-audit --no-fund", { cwd: proj, stdio: "ignore", timeout: 90_000 }); } catch { console.log("organ-lsp-ts7: skipped (couldn't install typescript@7)"); process.exit(0); }
const f = lspFor(proj)[0]; assert.ok(f, "no server found"); assert.deepEqual(f.server.args, ["--lsp", "--stdio"]); assert.match(f.bin, /node_modules\/\.bin\/tsc$/);
const core = new DevCore(proj), gate = new Gate(core, { async ask() { return "once"; } }), unsafe = detect(true).backend === "none";
const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
reg.add(new LspOrgan({ cwd: proj, core, ...f, sandbox: { mode: "workspace", unsafe } }), { search: 5 });
await reg.start(); assert.ok(reg.part("lsp:typescript")?.up, JSON.stringify(reg.weaker()));
const r = await reg.call("find_symbol", { query: "redThread" }); console.log(`organ-lsp-ts7: fence ${detect().backend}, server ${reg.part("lsp:typescript")?.version}\n  ${r.text.split("\n").join("\n  ")}`);
assert.match(r.text, /function redThread src\/a\.ts:1/);
const c = await reg.call("find_symbol", { query: "Spool" }); assert.match(c.text, /class Spool src\/a\.ts:2/);
await reg.stop(); console.log("organ-lsp-ts7: ok");
