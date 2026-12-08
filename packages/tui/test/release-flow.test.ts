// The release flow (scripts/release.ts -> release.yml): the claim tag, the admit check, the notes, and abandon,
// against a throwaway copy of the repo with a bare "origin" and a stand-in gh that records what it was asked.
import { expect, test, beforeAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { next } from "../../../scripts/release.ts";

const ROOT = resolve(import.meta.dir, "../../.."), BUN = process.execPath;
let dir = "", work = "", origin = "", ghlog = "", env: Record<string, string> = {};
const sh = (cmd: string, a: string[], cwd = work, extra: Record<string, string> = {}) => {
  const r = spawnSync(cmd, a, { cwd, encoding: "utf8", env: { ...process.env, ...env, ...extra } });
  return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` };
};
const git = (...a: string[]) => sh("git", a);
const check = (tag: string) => sh("bash", ["scripts/release-check.sh", tag]);
const release = (...a: string[]) => sh(BUN, ["scripts/release.ts", ...a]);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "elakyn-release-")); work = join(dir, "work"); origin = join(dir, "origin.git"); ghlog = join(dir, "gh.log");
  mkdirSync(work);
  for (const f of ["package.json", "README.md", "CHANGELOG.md", "scripts", "packages/kin/package.json", "packages/kin/src/spools/acp.ts", "packages/tui/package.json", "packages/tui/src/version.ts"])
    cpSync(join(ROOT, f), join(work, f), { recursive: true });
  const bin = join(dir, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${ghlog}"\n[ "$1 $2" = "release view" ] && exit 1\nexit 0\n`); chmodSync(join(bin, "gh"), 0o755);
  env = { PATH: `${bin}:${process.env.PATH}`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null" };
  sh("git", ["init", "-q", "--bare", "-b", "main", origin], dir);
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "base");
  git("remote", "add", "origin", origin); git("push", "-q", "origin", "main"); git("fetch", "-q", "origin");
});

test("next version from a bump", () => {
  expect(next("0.11.0", "patch")).toBe("0.11.1"); expect(next("0.11.3", "minor")).toBe("0.12.0");
  expect(next("0.11.3", "major")).toBe("1.0.0"); expect(next("0.12.0-rc.1", "patch")).toBe("0.12.0");
  expect(() => next("0.11.0", "huge")).toThrow();
});

test("the admit check refuses bad claims", () => {
  const v = readFileSync(join(work, "packages/tui/src/version.ts"), "utf8").match(/VERSION = "([^"]+)"/)![1];
  expect(check("v1.0.0").out).toContain("isn't a claim tag");
  git("tag", "rc.1-v9.9.9"); expect(check("rc.1-v9.9.9").out).toContain("lightweight");
  git("tag", "-a", "rc.2-v9.9.9", "-m", "x"); expect(check("rc.2-v9.9.9").out).toContain("says VERSION");
  git("tag", "-a", `rc.1-v${v}`, "-m", "x"); const ok = check(`rc.1-v${v}`);
  expect(ok.code).toBe(0); expect(ok.out).toContain(`version=${v}`);
  git("checkout", "-qb", "side"); git("commit", "-q", "--allow-empty", "-m", "off main"); git("tag", "-a", `rc.2-v${v}`, "-m", "x");
  expect(check(`rc.2-v${v}`).out).toContain("isn't on origin/main"); git("checkout", "-q", "main");
  git("tag", `v${v}`); expect(check(`rc.1-v${v}`).out).toContain("already tagged");
  for (const t of ["rc.1-v9.9.9", "rc.2-v9.9.9", `rc.1-v${v}`, `rc.2-v${v}`, `v${v}`]) git("tag", "-d", t);
});

test("release: an empty Unreleased section is refused before anything changes", () => {
  const log = join(work, "CHANGELOG.md"), before = readFileSync(log, "utf8");
  writeFileSync(log, before.replace(/^## Unreleased\n[\s\S]*?(?=^## )/m, "## Unreleased\n\n")); git("commit", "-qam", "empty notes"); git("push", "-q", "origin", "main");
  const r = release("release", "--bump", "patch", "--skip-tests");
  expect(r.code).not.toBe(0); expect(r.out).toContain("Unreleased section is empty");
  writeFileSync(log, before.replace("## Unreleased\n", "## Unreleased\n- A test change.\n")); git("commit", "-qam", "notes"); git("push", "-q", "origin", "main");
});

test("release: a dry run changes nothing", () => {
  const head = git("rev-parse", "HEAD").out; const r = release("release", "--bump", "patch", "--dry-run");
  expect(r.code).toBe(0); expect(r.out).toContain("(dry run)"); expect(git("rev-parse", "HEAD").out).toBe(head);
  expect(git("status", "--porcelain").out).toBe(""); expect(existsSync(ghlog)).toBe(false);
});

test("release: bumps, commits, pushes main and an annotated claim, dispatches release.yml, and the claim admits", () => {
  const r = release("release", "--bump", "patch", "--skip-tests"); expect(r.code).toBe(0);
  const v = next(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version, "patch");
  expect(readFileSync(join(work, "packages/tui/src/version.ts"), "utf8")).toContain(`VERSION = "${v}"`);
  expect(sh("git", ["log", "-1", "--format=%s", "main"], origin).out.trim()).toBe(`release: v${v}`);
  expect(sh("git", ["cat-file", "-t", `rc.1-v${v}`], origin).out.trim()).toBe("tag");
  expect(readFileSync(ghlog, "utf8")).toContain(`workflow run release.yml --ref main -f tag=rc.1-v${v}`);
  expect(check(`rc.1-v${v}`).code).toBe(0);
  expect(sh("bash", ["scripts/release-notes.sh", v]).out).toContain("A test change.");
  // a second attempt at the same version gets the next claim number
  const again = release("release", "--version", v, "--skip-tests"); expect(again.code).toBe(0); expect(again.out).toContain(`rc.2-v${v}`);
  // abandon clears both unpublished claims
  const a = release("abandon", "--version", v); expect(a.code).toBe(0);
  expect(sh("git", ["ls-remote", "--tags", origin], dir).out).not.toContain(`-v${v}`);
});

test("release refuses a dirty tree and a main that doesn't match origin", () => {
  writeFileSync(join(work, "README.md"), "dirty"); expect(release("release", "--bump", "patch").out).toContain("isn't clean"); git("checkout", "README.md");
  git("commit", "-q", "--allow-empty", "-m", "local only"); expect(release("release", "--bump", "patch").out).toContain("doesn't match");
  git("reset", "-q", "--hard", "origin/main");
});
