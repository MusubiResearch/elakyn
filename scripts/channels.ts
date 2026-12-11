// The other ways to install a release, made from the very tarballs and SHASUMS256.txt that `publish` uploaded:
//   Homebrew   homebrew/Formula/elakyn.rb           for MusubiResearch/homebrew-tap (brew install musubiresearch/tap/elakyn)
//   AUR        aur/PKGBUILD + aur/.SRCINFO          for elakyn-bin (paru -S elakyn-bin)
//   npm / bun  npm/elakyn + npm/<one per target>    elakyn picks the right @elakyn/<target> binary at run time
// curl | bash stays the main way in (it checks the release signature); these all pin each tarball's SHA-256.
//   node scripts/channels.ts <version> <folder with the tarballs and SHASUMS256.txt> <out folder>
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO = "https://github.com/MusubiResearch/elakyn";
export const DESC = "The harness that runs your harnesses";
export const TARGETS = ["darwin-arm64", "darwin-x64", "darwin-x64-baseline", "linux-x64", "linux-x64-baseline", "linux-x64-musl",
  "linux-x64-musl-baseline", "linux-arm64", "linux-arm64-musl"] as const;
export type Target = typeof TARGETS[number];

export function sums(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of text.split("\n")) { const m = l.trim().match(/^([0-9a-f]{64})\s+\*?(\S+)$/i); if (m) out[m[2]] = m[1].toLowerCase(); }
  return out;
}
const url = (v: string, t: Target) => `${REPO}/releases/download/v${v}/elakyn-${t}.tar.gz`;
function need(s: Record<string, string>, t: Target): string {
  const h = s[`elakyn-${t}.tar.gz`]; if (!h) throw new Error(`SHASUMS256.txt has no line for elakyn-${t}.tar.gz`); return h;
}

export function formula(v: string, s: Record<string, string>): string {
  const one = (t: Target) => `      url "${url(v, t)}"\n      sha256 "${need(s, t)}"`;
  return `# Made by scripts/channels.ts for Elakyn ${v}. Don't edit by hand: the next release overwrites it.
class Elakyn < Formula
  desc "${DESC}"
  homepage "${REPO}"
  version "${v}"
  license "Apache-2.0"

  on_macos do
    on_arm do
${one("darwin-arm64")}
    end
    on_intel do
${one("darwin-x64")}
    end
  end
  on_linux do
    on_arm do
${one("linux-arm64")}
    end
    on_intel do
${one("linux-x64")}
    end
  end

  def install
    bin.install "elakyn"
  end

  def caveats
    "Installed with Homebrew, so update with: brew upgrade elakyn"
  end

  test do
    assert_match "elakyn #{version}", shell_output("#{bin}/elakyn --version")
  end
end
`;
}

export function pkgbuild(v: string, s: Record<string, string>): { PKGBUILD: string; SRCINFO: string } {
  const x = need(s, "linux-x64"), a = need(s, "linux-arm64");
  const PKGBUILD = `# Maintainer: Musubi Research <https://github.com/MusubiResearch>
# Made by scripts/channels.ts for Elakyn ${v}. Don't edit by hand: the next release overwrites it.
pkgname=elakyn-bin
pkgver=${v}
pkgrel=1
pkgdesc="${DESC}"
arch=('x86_64' 'aarch64')
url="${REPO}"
license=('Apache-2.0')
provides=('elakyn')
conflicts=('elakyn')
options=('!strip' '!debug') # a Bun-compiled binary carries its code after the ELF; stripping would cut it off
source_x86_64=("elakyn-\${pkgver}-x86_64.tar.gz::${REPO}/releases/download/v\${pkgver}/elakyn-linux-x64.tar.gz")
source_aarch64=("elakyn-\${pkgver}-aarch64.tar.gz::${REPO}/releases/download/v\${pkgver}/elakyn-linux-arm64.tar.gz")
sha256sums_x86_64=('${x}')
sha256sums_aarch64=('${a}')

package() {
  install -Dm755 elakyn "\${pkgdir}/usr/bin/elakyn"
}
`;
  const SRCINFO = `pkgbase = elakyn-bin
\tpkgdesc = ${DESC}
\tpkgver = ${v}
\tpkgrel = 1
\turl = ${REPO}
\tarch = x86_64
\tarch = aarch64
\tlicense = Apache-2.0
\tprovides = elakyn
\tconflicts = elakyn
\toptions = !strip
\toptions = !debug
\tsource_x86_64 = elakyn-${v}-x86_64.tar.gz::${url(v, "linux-x64")}
\tsha256sums_x86_64 = ${x}
\tsource_aarch64 = elakyn-${v}-aarch64.tar.gz::${url(v, "linux-arm64")}
\tsha256sums_aarch64 = ${a}

pkgname = elakyn-bin
`;
  return { PKGBUILD, SRCINFO };
}

/** npm: one small package per target (os/cpu/libc let npm and bun fetch only the ones that fit), and `elakyn`, whose
 *  launcher runs the best fit: musl or glibc, and the baseline build on an x64 CPU without AVX2. */
export function npmManifests(v: string): { main: object; targets: Record<Target, object> } {
  const targets = {} as Record<Target, object>;
  for (const t of TARGETS) {
    const [os, cpu] = t.split("-"), libc = os === "linux" ? (t.includes("musl") ? "musl" : "glibc") : undefined;
    targets[t] = { name: `@elakyn/${t}`, version: v, description: `Elakyn ${v} for ${t}`, license: "Apache-2.0", repository: { type: "git", url: `git+${REPO}.git` },
      os: [os], cpu: [cpu], ...(libc ? { libc: [libc] } : {}), files: ["bin/elakyn"], preferUnplugged: true };
  }
  const main = { name: "elakyn", version: v, description: DESC, license: "Apache-2.0", homepage: REPO, repository: { type: "git", url: `git+${REPO}.git` },
    bin: { elakyn: "bin/elakyn.js" }, files: ["bin/elakyn.js"], engines: { node: ">=18" },
    optionalDependencies: Object.fromEntries(TARGETS.map(t => [`@elakyn/${t}`, v])) };
  return { main, targets };
}

export const LAUNCHER = `#!/usr/bin/env node
// Runs the Elakyn binary that npm (or bun) installed for this machine. Made by scripts/channels.ts.
"use strict";
const { spawnSync, execFileSync } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const os = process.platform, arch = process.arch;
const musl = () => { try { return !process.report.getReport().header.glibcVersionRuntime; } catch { return false; } };
const avx2 = () => { try { return os === "linux" ? /\\bavx2\\b/i.test(readFileSync("/proc/cpuinfo", "utf8"))
  : execFileSync("sysctl", ["-n", "hw.optional.avx2_0"], { encoding: "utf8" }).trim() === "1"; } catch { return false; } };
const base = os === "linux" ? \`linux-\${arch}\${musl() ? "-musl" : ""}\` : \`\${os}-\${arch}\`;
const tries = arch === "x64" && !avx2() ? [base + "-baseline", base] : [base, base + "-baseline"];
for (const t of tries) {
  let bin; try { bin = join(dirname(require.resolve(\`@elakyn/\${t}/package.json\`)), "bin", "elakyn"); } catch { continue; }
  if (!existsSync(bin)) continue;
  const r = spawnSync(bin, process.argv.slice(2), { stdio: "inherit" });
  if (r.error) { console.error(\`elakyn: couldn't start \${bin}: \${r.error.message}\`); process.exit(1); }
  if (r.signal) process.kill(process.pid, r.signal);
  process.exit(r.status ?? 1);
}
console.error(\`elakyn: no build for \${os}-\${arch} was installed. Native Windows isn't supported yet; use WSL2. Or: curl -fsSL https://elakyn.musubiresearch.com/install.sh | bash\`);
process.exit(1);
`;

function main() {
  const [v, from, to] = process.argv.slice(2);
  if (!v || !from || !to) { console.error("usage: node scripts/channels.ts <version> <release folder> <out folder>"); process.exit(2); }
  const s = sums(readFileSync(join(from, "SHASUMS256.txt"), "utf8")), out = resolve(to);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "homebrew/Formula"), { recursive: true }); writeFileSync(join(out, "homebrew/Formula/elakyn.rb"), formula(v, s));
  const p = pkgbuild(v, s); mkdirSync(join(out, "aur"), { recursive: true });
  writeFileSync(join(out, "aur/PKGBUILD"), p.PKGBUILD); writeFileSync(join(out, "aur/.SRCINFO"), p.SRCINFO);
  const m = npmManifests(v), npm = join(out, "npm");
  mkdirSync(join(npm, "elakyn/bin"), { recursive: true });
  writeFileSync(join(npm, "elakyn/package.json"), JSON.stringify(m.main, null, 2) + "\n");
  writeFileSync(join(npm, "elakyn/bin/elakyn.js"), LAUNCHER); chmodSync(join(npm, "elakyn/bin/elakyn.js"), 0o755);
  copyFileSync(resolve(import.meta.dirname, "../README.md"), join(npm, "elakyn/README.md"));
  for (const t of TARGETS) {
    const tar = join(from, `elakyn-${t}.tar.gz`); need(s, t);
    const dir = join(npm, t), x = mkdtempSync(join(tmpdir(), "elakyn-ch-")); mkdirSync(join(dir, "bin"), { recursive: true });
    const r = spawnSync("tar", ["-xzf", tar, "-C", x, "elakyn"]); if (r.status !== 0) throw new Error(`couldn't unpack ${tar}`);
    copyFileSync(join(x, "elakyn"), join(dir, "bin/elakyn")); chmodSync(join(dir, "bin/elakyn"), 0o755); rmSync(x, { recursive: true, force: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify(m.targets[t], null, 2) + "\n");
  }
  console.log(`channels for ${v} in ${out}: homebrew, aur, npm (elakyn + ${TARGETS.length} targets)`);
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) main();
