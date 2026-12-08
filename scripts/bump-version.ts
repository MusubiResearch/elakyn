// Set Elakyn's version everywhere it's written, in one step, so a tag never disagrees with the code (a tag ahead of the
// binary's VERSION would make /update tell people to update forever). scripts/release.ts runs this for you; by hand:
//   bun scripts/bump-version.ts 0.11.0     (or node --experimental-strip-types)
// It updates the three package.json files, the binary's VERSION, the ACP clientInfo, the README badge and status line,
// and turns "## Unreleased" in the CHANGELOG into "## <version> (<today>)" under a fresh empty Unreleased.
import { readFileSync, writeFileSync } from "node:fs";
const v = process.argv[2] ?? ""; if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v)) { console.error("usage: bump-version.ts <x.y.z>"); process.exit(2); }
const old = (readFileSync("packages/tui/src/version.ts", "utf8").match(/VERSION = "([^"]+)"/) ?? [])[1];
if (!old) { console.error("couldn't read the current VERSION"); process.exit(1); }
const esc = old.replace(/\./g, "\\.");
const edit = (f: string, fn: (s: string) => string) => { const s = readFileSync(f, "utf8"), t = fn(s); if (s === t) console.log(`  unchanged: ${f}`); else { writeFileSync(f, t); console.log(`  ${f}`); } };
for (const f of ["package.json", "packages/kin/package.json", "packages/tui/package.json"]) edit(f, s => s.replace(new RegExp(`"version": "${esc}"`), `"version": "${v}"`));
edit("packages/tui/src/version.ts", s => s.replace(`VERSION = "${old}"`, `VERSION = "${v}"`));
edit("packages/kin/src/spools/acp.ts", s => s.replace(`version: "${old}"`, `version: "${v}"`));
edit("README.md", s => s.replace(new RegExp(`Release-v${esc}`, "g"), `Release-v${v}`).replace(new RegExp(`Status: v${esc}`), `Status: v${v}`));
const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // your local date
edit("CHANGELOG.md", s => s.includes(`## ${v} `) ? s : s.replace(/^## Unreleased\n/m, `## Unreleased\n\n## ${v} (${today})\n`));
console.log(`version ${old} -> ${v}. To release it, use scripts/release.ts (see docs/releasing.md); don't tag v${v} by hand.`);
