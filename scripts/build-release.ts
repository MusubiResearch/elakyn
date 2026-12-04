// Compile one Elakyn release binary: bun build --compile, through Bun.build so a plugin can pick OpenTUI's native library.
//   bun scripts/build-release.ts <target> <outfile>      e.g.  linux-x64-baseline dist/stage/linux-x64-baseline/elakyn
//
// OpenTUI draws with a native Zig library shipped in one npm package per platform (@opentui/core-linux-x64, …-musl, …).
// Its loader imports all of them, so a plain --compile fails on whichever isn't installed. Here the target's own package
// resolves (and its libopentui.so/.dylib is embedded with `type: "file"`, extracted by Bun at run time); every other
// platform's import becomes a stub that's never reached. Packages bun install skipped (other OSes, musl) are fetched from
// the npm registry and checked against the registry's sha512 integrity before use. Nothing ships side-by-side.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, ".."), ENTRY = join(ROOT, "packages/tui/src/main.ts");
const CACHE = join(ROOT, "dist/.cache/native");
export const TARGETS = ["darwin-arm64", "darwin-x64", "darwin-x64-baseline", "linux-x64", "linux-x64-baseline", "linux-x64-musl", "linux-x64-musl-baseline", "linux-arm64", "linux-arm64-musl"];

const [target, outfile] = process.argv.slice(2);
if (!target || !outfile || !TARGETS.includes(target)) { console.error(`usage: bun scripts/build-release.ts <${TARGETS.join("|")}> <outfile>`); process.exit(2); }
const [os, arch] = target.split("-"), musl = target.includes("-musl");
const nativePkg = `@opentui/core-${os}-${arch}${musl ? "-musl" : ""}`;

// where @opentui/core lives, and its version (the native package must match it exactly)
const coreDir = dirname(Bun.resolveSync("@opentui/core/package.json", join(ROOT, "packages/tui")));
const coreVersion: string = JSON.parse(readFileSync(join(coreDir, "package.json"), "utf8")).version;

async function nativeDir(pkg: string): Promise<string> {
  try { const d = dirname(Bun.resolveSync(`${pkg}/package.json`, coreDir)); if (JSON.parse(readFileSync(join(d, "package.json"), "utf8")).version === coreVersion) return d; } catch {}
  const dir = join(CACHE, `${pkg.replace("/", "+")}@${coreVersion}`);
  if (existsSync(join(dir, "package.json"))) return dir;
  console.error(`  fetching ${pkg}@${coreVersion} from the npm registry`);
  const meta = await (await fetch(`https://registry.npmjs.org/${pkg}/${coreVersion}`)).json() as any;
  if (!meta?.dist?.tarball || !meta?.dist?.integrity) throw new Error(`${pkg}@${coreVersion} isn't on npm`);
  const tgz = Buffer.from(await (await fetch(meta.dist.tarball)).arrayBuffer());
  const [alg, want] = String(meta.dist.integrity).split("-");
  const got = createHash(alg).update(tgz).digest("base64");
  if (got !== want) throw new Error(`${pkg}: integrity mismatch (registry says ${want}, got ${got})`);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const t = join(dir, "..", `${pkg.replace("/", "+")}.tgz`); writeFileSync(t, tgz);
  const r = spawnSync("tar", ["-xzf", t, "-C", dir, "--strip-components=1"], { stdio: "inherit" }); rmSync(t);
  if (r.status !== 0) throw new Error(`couldn't unpack ${pkg}`);
  return dir;
}

const dir = await nativeDir(nativePkg);
const result = await Bun.build({
  entrypoints: [ENTRY],
  compile: { target: `bun-${target}` as any, outfile: resolve(outfile) },
  minify: true, sourcemap: "none",
  define: { "process.env.ELAKYN_BUILD_TARGET": JSON.stringify(target), "process.env.ELAKYN_BUILD_LIBC": JSON.stringify(os === "linux" ? (musl ? "musl" : "glibc") : "") },
  plugins: [{ name: "opentui-native", setup(b) {
    b.onResolve({ filter: /^@opentui\/core-(darwin|linux|win32)-[a-z0-9-]+$/ }, a =>
      a.path === nativePkg ? { path: join(dir, "index.bun.js") } : { path: a.path, namespace: "elakyn-not-this-platform" });
    b.onLoad({ filter: /.*/, namespace: "elakyn-not-this-platform" }, a =>
      ({ contents: `throw new Error(${JSON.stringify(`This Elakyn build is for ${target}; it has no ${a.path}.`)});`, loader: "js" }));
  } }],
});
if (!result.success) { for (const l of result.logs) console.error(String(l)); process.exit(1); }
// licences of what's embedded, for the tarball (OpenTUI's native library is MIT AND LGPL-2.1-or-later)
const notices = join(dirname(resolve(outfile)), "THIRD_PARTY"); mkdirSync(notices, { recursive: true });
for (const f of new Bun.Glob("{LICENSE*,AUTHORS*,PATENTS*,FFMPEG-SOURCE.md}").scanSync(dir)) writeFileSync(join(notices, `opentui-native-${f}`), readFileSync(join(dir, f)));
writeFileSync(join(notices, "opentui-core-LICENSE"), readFileSync(join(coreDir, "LICENSE")));
console.error(`  ${target}: ${nativePkg}@${coreVersion} embedded`);
