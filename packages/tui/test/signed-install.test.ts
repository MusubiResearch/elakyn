// Signed releases: install.sh checks SHASUMS256.txt.minisig against the release key before it trusts any checksum.
// The key here is a throwaway one (ELAKYN_TEST_PUBKEY, honoured only for a test release URL).
import { test, expect, beforeEach } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { fakeKey, fakeSign } from "../../kin/test/minisign-fixture.ts";

const ROOT = resolve(import.meta.dir, "../../.."), INSTALL = join(ROOT, "scripts/install.sh"), MAIN = join(ROOT, "packages/tui/src/main.ts");
const TARGET = "linux-x64", KEY = fakeKey(), OTHER = fakeKey();
let dir = "", home = "", rel = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "elakyn-sig-")); home = join(dir, "home"); rel = join(dir, "rel"); mkdirSync(home); });

function release(where: string, version: string, sign: "good" | "other" | "stale" | "none" = "good") {
  const out = join(rel, where), build = join(dir, `b-${version}`); mkdirSync(out, { recursive: true }); mkdirSync(build, { recursive: true });
  writeFileSync(join(build, "elakyn"), `#!/bin/sh\ncase "$1" in --version) echo "elakyn ${version}";; *) echo "elakyn $*";; esac\n`, { mode: 0o755 });
  const asset = `elakyn-${TARGET}.tar.gz`; expect(spawnSync("tar", ["-czf", join(out, asset), "-C", build, "elakyn"]).status).toBe(0);
  const sums = Buffer.from(`${createHash("sha256").update(readFileSync(join(out, asset))).digest("hex")}  ${asset}\n`);
  writeFileSync(join(out, "SHASUMS256.txt"), sums);
  if (sign === "good") writeFileSync(join(out, "SHASUMS256.txt.minisig"), fakeSign(sums, KEY));
  if (sign === "other") writeFileSync(join(out, "SHASUMS256.txt.minisig"), fakeSign(sums, OTHER));
  if (sign === "stale") writeFileSync(join(out, "SHASUMS256.txt.minisig"), fakeSign(Buffer.from("0  elakyn-linux-x64.tar.gz\n"), KEY));
}
function install(args: string[] = [], env: Record<string, string> = {}) {
  const r = spawnSync("bash", [INSTALL, ...args], { encoding: "utf8", timeout: 60000,
    env: { HOME: home, PATH: "/usr/bin:/bin", SHELL: "/bin/bash", ELAKYN_BASE_URL: `file://${rel}`, ELAKYN_TARGET: TARGET, TMPDIR: dir,
      ELAKYN_TEST_PUBKEY: KEY.pub, ELAKYN_TEST_SIGNED_SINCE: "0.12.2", ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const installed = () => existsSync(join(home, ".elakyn/bin/elakyn"));
/** a PATH where openssl can't check Ed25519, as on a Mac's LibreSSL; minisign isn't on it either */
function noOpenssl(): string { const b = join(dir, "fakebin"); mkdirSync(b, { recursive: true }); writeFileSync(join(b, "openssl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 }); return `${b}:/usr/bin:/bin`; }
const hasMinisign = spawnSync("sh", ["-c", "command -v minisign"]).status === 0;

test("a signed release installs, and says the signature was checked", () => {
  release("latest/download", "0.12.2"); const r = install(["--non-interactive"]);
  expect(r.code).toBe(0); expect(r.out).toContain("Signed by Elakyn's release key"); expect(r.out).toContain("SHA-256 matches"); expect(installed()).toBe(true);
}, 60000);

test("a signature from another key is refused", () => {
  release("latest/download", "0.12.2", "other"); const r = install(["--non-interactive"]);
  expect(r.code).not.toBe(0); expect(r.out).toContain("isn't signed by Elakyn's release key"); expect(installed()).toBe(false);
}, 60000);

test("checksums changed after signing are refused", () => {
  release("latest/download", "0.12.2", "stale"); const r = install(["--non-interactive"]);
  expect(r.code).not.toBe(0); expect(r.out).toContain("installed nothing"); expect(installed()).toBe(false);
}, 60000);

test("a release with no signature is refused", () => {
  release("latest/download", "0.12.2", "none"); const r = install(["--non-interactive"]);
  expect(r.code).not.toBe(0); expect(r.out).toContain("has no signature"); expect(installed()).toBe(false);
}, 60000);

test("an older version asked for by number, from before signing, installs on its checksum and says so", () => {
  release("download/v0.12.1", "0.12.1", "none"); const r = install(["--non-interactive", "0.12.1"]);
  expect(r.code).toBe(0); expect(r.out).toContain("came out before releases were signed"); expect(installed()).toBe(true);
}, 60000);

test.skipIf(hasMinisign)("with no OpenSSL 3, the Elakyn already installed checks it (elakyn update)", () => {
  release("latest/download", "0.12.2");
  const v = join(dir, "verify"); writeFileSync(v, `#!/bin/sh\nexec "${process.execPath}" "${MAIN}" "$@"\n`, { mode: 0o755 });
  const r = install(["--non-interactive"], { PATH: noOpenssl(), ELAKYN_VERIFY_BIN: v });
  expect(r.code).toBe(0); expect(r.out).toContain("checked by the Elakyn you have");
  release("latest/download", "0.12.2", "other"); rmSync(join(home, ".elakyn"), { recursive: true, force: true });
  const bad = install(["--non-interactive"], { PATH: noOpenssl(), ELAKYN_VERIFY_BIN: v });
  expect(bad.code).not.toBe(0); expect(bad.out).toContain("isn't signed by Elakyn's release key");
}, 60000);

test.skipIf(hasMinisign)("with nothing to check it, it says so, and ELAKYN_REQUIRE_SIGNATURE refuses", () => {
  release("latest/download", "0.12.2");
  const r = install(["--non-interactive"], { PATH: noOpenssl() });
  expect(r.code).toBe(0); expect(r.out).toContain("couldn't check the release signature");
  rmSync(join(home, ".elakyn"), { recursive: true, force: true });
  const strict = install(["--non-interactive"], { PATH: noOpenssl(), ELAKYN_REQUIRE_SIGNATURE: "1" });
  expect(strict.code).not.toBe(0); expect(installed()).toBe(false);
}, 60000);
