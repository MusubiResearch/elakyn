import { VERSION } from "../src/version.ts";
// v0.9: scripts/install.sh against a local release (file:// via ELAKYN_BASE_URL) and a fresh HOME every time.
// Fake binaries keep it fast; the last test installs the real build from dist/ when one exists for this machine.
import { test, expect, beforeEach } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, statSync, writeFileSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { uninstall, unpath, PATH_MARK } from "../src/cli/update.ts";
import type { IO } from "../src/cli/term.ts";

const ROOT = resolve(import.meta.dir, "../../.."), INSTALL = join(ROOT, "scripts/install.sh"), MAIN = join(ROOT, "packages/tui/src/main.ts");
const TARGET = "linux-x64"; // forced with ELAKYN_TARGET so the fake release layout is the same on every machine
let dir = "", home = "", rel = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "elakyn-inst-")); home = join(dir, "home"); rel = join(dir, "rel"); mkdirSync(home); });

/** A release folder: <rel>/<where>/elakyn-<target>.tar.gz + SHASUMS256.txt, holding a shell script that acts like elakyn. */
function release(where: string, version: string, o: { broken?: boolean; badSum?: boolean } = {}) {
  const out = join(rel, where), build = join(dir, `build-${version}-${Math.random().toString(36).slice(2)}`); mkdirSync(out, { recursive: true }); mkdirSync(build);
  writeFileSync(join(build, "elakyn"), o.broken ? "#!/bin/sh\nexit 3\n" : `#!/bin/sh\ncase "$1" in --version) echo "elakyn ${version}";; setup) echo "setup ran";; *) echo "elakyn $*";; esac\n`, { mode: 0o755 });
  const asset = `elakyn-${TARGET}.tar.gz`;
  expect(spawnSync("tar", ["-czf", join(out, asset), "-C", build, "elakyn"]).status).toBe(0);
  const sum = o.badSum ? "0".repeat(64) : createHash("sha256").update(readFileSync(join(out, asset))).digest("hex");
  writeFileSync(join(out, "SHASUMS256.txt"), `${sum}  ${asset}\n`);
}
function install(args: string[] = [], env: Record<string, string> = {}, stdin?: string) {
  const r = spawnSync("bash", stdin ? ["-s", ...args] : [INSTALL, ...args], { input: stdin ? readFileSync(INSTALL) : undefined, encoding: "utf8", timeout: 60000,
    env: { HOME: home, PATH: "/usr/bin:/bin", SHELL: "/bin/bash", ELAKYN_BASE_URL: `file://${rel}`, ELAKYN_TARGET: TARGET, TMPDIR: dir, ...env } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const kin = (p = "") => join(home, ".elakyn", p);
const link = () => readlinkSync(kin("bin/elakyn"));
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const count = (f: string, s: string) => existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(l => l.includes(s)).length : 0;

test("a full install: checksum, versioned folder, atomic link, owner-only skeleton, PATH lines for bash, zsh and fish", () => {
  release("latest/download", "0.9.0"); mkdirSync(join(home, ".config/fish"), { recursive: true }); writeFileSync(join(home, ".bash_profile"), "# mine\n");
  const r = install(["--non-interactive"], { SHELL: "/bin/zsh" });
  expect(r.code).toBe(0); expect(r.out).toContain("SHA-256 matches"); expect(r.out).toContain("Elakyn 0.9.0 is ready");
  expect(link()).toBe(kin("versions/0.9.0/elakyn")); expect(lstatSync(kin("bin/elakyn")).isSymbolicLink()).toBe(true);
  expect(spawnSync(kin("bin/elakyn"), ["--version"], { encoding: "utf8" }).stdout.trim()).toBe("elakyn 0.9.0");
  for (const d of ["", "bin", "versions", "sessions", "skills", "logs", "cache"]) expect(mode(kin(d))).toBe("700");
  expect(mode(kin("install.json"))).toBe("600");
  expect(JSON.parse(readFileSync(kin("install.json"), "utf8"))).toMatchObject({ version: "0.9.0", channel: "stable", target: TARGET, method: "binary" });
  for (const f of [".bashrc", ".profile", ".bash_profile", ".zshrc", ".zprofile", ".config/fish/conf.d/elakyn.fish"]) expect(count(join(home, f), PATH_MARK)).toBe(1);
  expect(existsSync(join(home, ".bash_login"))).toBe(false); // only touched when it already exists
  expect(readFileSync(join(home, ".bash_profile"), "utf8")).toStartWith("# mine\n");
  // the line it writes really puts ~/.elakyn/bin on PATH, once, even when sourced twice
  const p = spawnSync("bash", ["-c", `. "$HOME/.bashrc"; . "$HOME/.bashrc"; echo "$PATH"`], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" } }).stdout.trim();
  expect(p).toBe(`${kin("bin")}:/usr/bin:/bin`);
  expect(r.out).toContain("Next: type elakyn. The first launch sets you up"); // no terminal, so setup isn't run
}, 60000);

test("a checksum mismatch is refused and installs nothing", () => {
  release("latest/download", "0.9.0", { badSum: true });
  const r = install(["--non-interactive"]);
  expect(r.code).not.toBe(0); expect(r.out).toContain("Checksum mismatch"); expect(r.out).toContain("installed nothing");
  expect(existsSync(kin("bin/elakyn"))).toBe(false); expect(existsSync(kin("versions"))).toBe(false); expect(existsSync(join(home, ".bashrc"))).toBe(false);
}, 60000);

test("an asset missing from SHASUMS256.txt is refused too", () => {
  release("latest/download", "0.9.0"); writeFileSync(join(rel, "latest/download/SHASUMS256.txt"), `${"a".repeat(64)}  elakyn-other.tar.gz\n`);
  const r = install(["--non-interactive"]); expect(r.code).not.toBe(0); expect(r.out).toContain("has no line for"); expect(existsSync(kin("bin/elakyn"))).toBe(false);
}, 60000);

test("running it again adds no duplicate PATH lines and keeps the same version", () => {
  release("latest/download", "0.9.0"); mkdirSync(join(home, ".config/fish"), { recursive: true });
  expect(install(["--non-interactive"], { SHELL: "/bin/zsh" }).code).toBe(0);
  const again = install(["--non-interactive"], { SHELL: "/bin/zsh" });
  expect(again.code).toBe(0); expect(again.out).toContain("Already on 0.9.0"); expect(again.out).toContain("PATH lines already in place");
  for (const f of [".bashrc", ".profile", ".zshrc", ".zprofile", ".config/fish/conf.d/elakyn.fish"]) expect(count(join(home, f), PATH_MARK)).toBe(1);
  expect(existsSync(kin("bin/elakyn.old"))).toBe(false);
}, 60000);

test("pinned versions: bash -s 0.9.0, v-prefix and ELAKYN_VERSION, from the release's own folder", () => {
  release("download/v0.9.0", "0.9.0"); release("latest/download", "0.9.5");
  expect(install(["0.9.0", "--non-interactive"], {}, "stdin").code).toBe(0); expect(link()).toBe(kin("versions/0.9.0/elakyn"));
  expect(install(["--non-interactive"]).code).toBe(0); expect(link()).toBe(kin("versions/0.9.5/elakyn"));
  expect(install(["v0.9.0", "--non-interactive"]).code).toBe(0); expect(link()).toBe(kin("versions/0.9.0/elakyn"));
  expect(install(["--non-interactive"], { ELAKYN_VERSION: "0.9.0" }).code).toBe(0);
  const bad = install(["0.9.7", "--non-interactive"]); expect(bad.code).not.toBe(0); expect(bad.out).toContain("Couldn't download");
  expect(install(["not-a-version", "--non-interactive"]).out).toContain("isn't a version");
}, 60000);

test("rollback: the previous link is kept as .old, --rollback swaps back, and a broken release never replaces a working one", () => {
  release("download/v0.9.0", "0.9.0"); release("latest/download", "0.9.1");
  install(["0.9.0", "--non-interactive"]); install(["--non-interactive"]);
  expect(link()).toBe(kin("versions/0.9.1/elakyn")); expect(readlinkSync(kin("bin/elakyn.old"))).toBe(kin("versions/0.9.0/elakyn"));
  const back = install(["--rollback"]); expect(back.code).toBe(0); expect(back.out).toContain("Rolled back to Elakyn 0.9.0");
  expect(link()).toBe(kin("versions/0.9.0/elakyn")); expect(readlinkSync(kin("bin/elakyn.old"))).toBe(kin("versions/0.9.1/elakyn"));
  expect(JSON.parse(readFileSync(kin("install.json"), "utf8")).version).toBe("0.9.0");
  // a release whose binary doesn't run is refused before the swap
  release("download/v0.9.2", "0.9.2", { broken: true });
  const broke = install(["0.9.2", "--non-interactive"]); expect(broke.code).not.toBe(0); expect(broke.out).toContain("didn't run");
  expect(link()).toBe(kin("versions/0.9.0/elakyn")); expect(existsSync(kin("versions/0.9.2"))).toBe(false);
}, 60000);

test("--no-modify-path leaves shell files alone; CI gets GITHUB_PATH instead; channels are checked", () => {
  release("latest/download", "0.9.0"); release("download/next", "0.10.0-next.1");
  expect(install(["--no-modify-path", "--non-interactive"]).code).toBe(0); expect(existsSync(join(home, ".bashrc"))).toBe(false);
  const gh = join(dir, "github_path"); writeFileSync(gh, "");
  expect(install(["--non-interactive"], { GITHUB_ACTIONS: "true", GITHUB_PATH: gh, CI: "true" }).code).toBe(0);
  expect(readFileSync(gh, "utf8").trim()).toBe(kin("bin"));
  expect(install(["--channel", "next"]).code).toBe(0); expect(link()).toBe(kin("versions/0.10.0-next.1/elakyn"));
  expect(JSON.parse(readFileSync(kin("install.json"), "utf8")).channel).toBe("next");
  expect(install(["--channel", "nightly"]).out).toContain("Channels are stable and next");
}, 60000);

test("ELAKYN_BASE_URL that's really a model endpoint is ignored for downloads; ELAKYN_RELEASE_URL wins", () => {
  release("latest/download", "0.9.0");
  const r = install(["--non-interactive"], { ELAKYN_BASE_URL: "http://localhost:11434/v1", ELAKYN_RELEASE_URL: `file://${rel}` });
  expect(r.code).toBe(0); expect(link()).toBe(kin("versions/0.9.0/elakyn"));
  const o = spawnSync("bash", ["-c", `ELAKYN_BASE_URL=http://localhost:11434/v1 ELAKYN_RELEASE_URL= bash "${INSTALL}" --print-target >/dev/null; echo ok`], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" } });
  expect(o.stdout.trim()).toBe("ok");
}, 60000);

test("target detection names a build that exists", () => {
  const r = spawnSync("bash", [INSTALL, "--print-target"], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" } });
  expect(r.stdout.trim()).toMatch(/^(darwin|linux)-(x64|arm64)(-musl)?(-baseline)?$/);
});

test("elakyn update runs the built-in installer: no PATH edits, no questions", () => {
  release("latest/download", "0.9.3");
  const r = spawnSync(process.execPath, [MAIN, "update"], { encoding: "utf8", timeout: 60000,
    env: { HOME: home, PATH: `/usr/bin:/bin`, ELAKYN_HOME: kin(), ELAKYN_BASE_URL: `file://${rel}`, ELAKYN_TARGET: TARGET, TMPDIR: dir } });
  expect(r.status).toBe(0); expect(r.stdout).toContain("Elakyn 0.9.3 is ready"); expect(link()).toBe(kin("versions/0.9.3/elakyn"));
  expect(existsSync(join(home, ".bashrc"))).toBe(false);
  const bad = spawnSync(process.execPath, [MAIN, "update", "--channel", "beta"], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin", ELAKYN_HOME: kin() } });
  expect(bad.status).toBe(1);
}, 60000);

test("uninstall removes the programs and PATH lines, and asks before touching threads and the ledger", async () => {
  release("latest/download", "0.9.0"); install(["--non-interactive"]);
  writeFileSync(join(home, ".bashrc"), readFileSync(join(home, ".bashrc"), "utf8") + "alias ll='ls -l'\n");
  writeFileSync(kin("journal.jsonl"), "{}\n", { mode: 0o600 }); writeFileSync(kin("sessions/a.jsonl"), "{}\n", { mode: 0o600 });
  const asked: string[] = []; const io = (answer: boolean | null): IO => ({ interactive: true, ask: async () => "", secret: async () => null, confirm: async q => { asked.push(q); return answer; } });
  const env = { HOME: home };
  expect(await uninstall({ io: io(false), home: kin(), env })).toBe(0);
  expect(existsSync(kin("bin"))).toBe(false); expect(existsSync(kin("versions"))).toBe(false); expect(existsSync(kin("install.json"))).toBe(false);
  expect(count(join(home, ".bashrc"), PATH_MARK)).toBe(0); expect(readFileSync(join(home, ".bashrc"), "utf8")).toContain("alias ll");
  expect(asked[0]).toContain("threads"); expect(existsSync(kin("journal.jsonl"))).toBe(true); expect(existsSync(kin("sessions/a.jsonl"))).toBe(true);
  expect(await uninstall({ io: io(true), home: kin(), env })).toBe(0);
  expect(existsSync(kin("journal.jsonl"))).toBe(false); expect(existsSync(kin("sessions"))).toBe(false);
  // never the home folder itself
  expect(await uninstall({ io: io(true), home, env })).toBe(1);
  expect(unpath(env)).toEqual([]);
}, 60000);

// the real thing, when scripts/build-release.sh has built this machine's binary
const host = `${process.platform}-${process.arch === "x64" ? "x64" : process.arch}`;
const real = join(ROOT, `dist/elakyn-${host}.tar.gz`);
test.skipIf(!existsSync(real) || !existsSync(join(ROOT, "dist/SHASUMS256.txt")))("installs the real compiled binary from dist/ and it runs doctor", () => {
  const out = join(rel, "latest/download"); mkdirSync(out, { recursive: true });
  spawnSync("ln", ["-s", real, join(out, `elakyn-${host}.tar.gz`)]); writeFileSync(join(out, "SHASUMS256.txt"), readFileSync(join(ROOT, "dist/SHASUMS256.txt")));
  const r = install(["--non-interactive"], { ELAKYN_TARGET: host }); expect(r.code).toBe(0);
  expect(spawnSync(kin("bin/elakyn"), ["--version"], { encoding: "utf8" }).stdout.trim()).toBe(`elakyn ${VERSION}`);
  const d = spawnSync(kin("bin/elakyn"), ["doctor", "--json", "--no-escape-test"], { encoding: "utf8", env: { HOME: home, PATH: `${kin("bin")}:/usr/bin:/bin`, ELAKYN_HOME: kin() } });
  const rep = JSON.parse(d.stdout); expect(rep.target).toBe(host); expect(rep.checks.find((c: any) => c.id === "path").status).toBe("ok");
}, 90000);

test("installs under plain sh with SHELL unset (containers, cron, CI) and still exits 0", () => {
  release("latest/download", "0.9.0");
  const r = spawnSync("sh", [INSTALL, "--non-interactive"], { encoding: "utf8", timeout: 60000,
    env: { HOME: home, PATH: "/usr/bin:/bin", ELAKYN_BASE_URL: `file://${rel}`, ELAKYN_TARGET: TARGET, TMPDIR: dir } });
  expect(`${r.stdout}${r.stderr}`).not.toContain("parameter not set"); expect(r.status).toBe(0); expect(link()).toBe(kin("versions/0.9.0/elakyn"));
});
