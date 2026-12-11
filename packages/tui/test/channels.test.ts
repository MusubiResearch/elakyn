// scripts/channels.ts: the Homebrew formula, the AUR PKGBUILD and the npm packages, made from a release's own tarballs.
import { test, expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { TARGETS } from "../../../scripts/channels.ts";

const ROOT = resolve(import.meta.dir, "../../.."), V = "9.8.7";
function release() {
  const dir = mkdtempSync(join(tmpdir(), "elakyn-ch-")), rel = join(dir, "rel"); mkdirSync(rel); let sums = "";
  for (const t of TARGETS) {
    const b = join(dir, `b-${t}`); mkdirSync(b);
    writeFileSync(join(b, "elakyn"), `#!/bin/sh\necho "elakyn ${V} ${t} $*"\nexit 7\n`, { mode: 0o755 });
    spawnSync("tar", ["-czf", join(rel, `elakyn-${t}.tar.gz`), "-C", b, "elakyn"]);
    sums += `${createHash("sha256").update(readFileSync(join(rel, `elakyn-${t}.tar.gz`))).digest("hex")}  elakyn-${t}.tar.gz\n`;
  }
  writeFileSync(join(rel, "SHASUMS256.txt"), sums);
  const out = join(dir, "out"), r = spawnSync("node", ["--no-warnings", join(ROOT, "scripts/channels.ts"), V, rel, out], { encoding: "utf8" });
  expect(r.status).toBe(0);
  return { dir, out, sums: Object.fromEntries(sums.trim().split("\n").map(l => { const [h, f] = l.split(/\s+/); return [f, h]; })) };
}

test("the formula and PKGBUILD pin each tarball's SHA-256 and URL", () => {
  const { out, sums } = release();
  const rb = readFileSync(join(out, "homebrew/Formula/elakyn.rb"), "utf8");
  for (const t of ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]) {
    expect(rb).toContain(`/v${V}/elakyn-${t}.tar.gz"`); expect(rb).toContain(sums[`elakyn-${t}.tar.gz`]); }
  expect(rb).toContain(`version "${V}"`); expect(rb).toContain('bin.install "elakyn"');
  const pk = readFileSync(join(out, "aur/PKGBUILD"), "utf8"), si = readFileSync(join(out, "aur/.SRCINFO"), "utf8");
  expect(spawnSync("bash", ["-n", join(out, "aur/PKGBUILD")]).status).toBe(0);
  expect(pk).toContain(`pkgver=${V}`); expect(pk).toContain("'!strip'"); expect(pk).toContain(sums["elakyn-linux-x64.tar.gz"]);
  expect(si).toContain(`sha256sums_aarch64 = ${sums["elakyn-linux-arm64.tar.gz"]}`);
  // the PKGBUILD's own source line, expanded by bash, is the URL .SRCINFO names
  const src = spawnSync("bash", ["-c", `source "${join(out, "aur/PKGBUILD")}"; echo "\${source_x86_64[0]}"`], { encoding: "utf8" }).stdout.trim();
  expect(si).toContain(`source_x86_64 = ${src}`);
}, 60000);

test("npm: a package per target with os/cpu/libc, and a launcher that runs the right one", () => {
  const { dir, out } = release();
  const main = JSON.parse(readFileSync(join(out, "npm/elakyn/package.json"), "utf8"));
  expect(main.name).toBe("elakyn"); expect(main.bin.elakyn).toBe("bin/elakyn.js"); expect(Object.keys(main.optionalDependencies)).toHaveLength(9);
  const musl = JSON.parse(readFileSync(join(out, "npm/linux-x64-musl/package.json"), "utf8"));
  expect(musl).toMatchObject({ name: "@elakyn/linux-x64-musl", version: V, os: ["linux"], cpu: ["x64"], libc: ["musl"] });
  expect(JSON.parse(readFileSync(join(out, "npm/darwin-arm64/package.json"), "utf8")).libc).toBeUndefined();
  // lay it out as npm would on this machine, with every target present, and run the launcher
  const app = join(dir, "app"), nm = join(app, "node_modules"); mkdirSync(join(nm, "@elakyn"), { recursive: true });
  cpSync(join(out, "npm/elakyn"), join(nm, "elakyn"), { recursive: true });
  for (const t of TARGETS) cpSync(join(out, "npm", t), join(nm, "@elakyn", t), { recursive: true });
  const r = spawnSync("node", [join(nm, "elakyn/bin/elakyn.js"), "doctor", "--x"], { encoding: "utf8" });
  const os = process.platform, arch = process.arch;
  expect(r.status).toBe(7); // the binary's own exit code comes back
  expect(r.stdout).toContain(`elakyn ${V} ${os}-${arch}`); expect(r.stdout).toContain("doctor --x");
}, 60000);
