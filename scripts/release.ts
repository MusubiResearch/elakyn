// Start a release. Releases never start from a tag push (the shape Nous Research uses for Hermes Agent):
// this script sets the version everywhere, tests, commits, and pushes an annotated claim tag rc.N-vX.Y.Z, then starts
// .github/workflows/release.yml on it. That workflow admits the claim, runs full CI on that exact commit, builds every
// target on a machine that can run it, smoke-tests each binary, installs it with install.sh, and only then publishes
// v<version> as the latest GitHub Release, which is what /update reads. Nothing is published if any step fails.
//
//   bun scripts/release.ts release --bump patch|minor|major     next version from the current one
//   bun scripts/release.ts release --version 0.12.0             or name it
//   bun scripts/release.ts release ... --dry-run                show what it would do, change nothing
//   bun scripts/release.ts abandon --version 0.12.0             delete that version's claim tags and draft (if unpublished)
//
// Needs git with push access to origin, and the GitHub CLI (gh) signed in. Run it from a clean main that matches origin.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const args = process.argv.slice(2), cmd = args[0];
const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const dry = args.includes("--dry-run"), remote = opt("--remote") ?? "origin";
const die = (m: string): never => { console.error(`release: ${m}`); process.exit(1); };
const run = (c: string, a: string[], o: { quiet?: boolean; ok?: boolean; write?: boolean } = {}) => {
  if (o.write && dry) { console.log(`  (dry run) ${c} ${a.join(" ")}`); return ""; }
  const r = spawnSync(c, a, { cwd: root, encoding: "utf8", stdio: o.quiet ? "pipe" : ["ignore", "pipe", "inherit"] });
  if (r.error) die(`${c}: ${r.error.message}`);
  if (r.status !== 0 && !o.ok) die(`${c} ${a.join(" ")} failed${r.stderr ? `: ${r.stderr.trim()}` : ""}`);
  return r.status === 0 ? (r.stdout ?? "").trim() : "";
};
const git = (a: string[], o = {}) => run("git", a, o);
const current = () => (readFileSync(join(root, "packages/tui/src/version.ts"), "utf8").match(/VERSION = "([^"]+)"/) ?? [])[1] ?? die("can't read VERSION");
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.]+)?$/;
export function next(v: string, bump: string): string {
  const m = v.match(SEMVER); if (!m) throw new Error(`not a version: ${v}`);
  const [a, b, c] = [+m[1], +m[2], +m[3]];
  if (bump === "major") return `${a + 1}.0.0`;
  if (bump === "minor") return `${a}.${b + 1}.0`;
  if (bump === "patch") return m[4] ? `${a}.${b}.${c}` : `${a}.${b}.${c + 1}`;
  throw new Error(`--bump is patch, minor or major, not ${bump}`);
}
const claims = (v: string) => git(["ls-remote", "--tags", remote, `refs/tags/rc.*-v${v}`], { quiet: true })
  .split("\n").filter(Boolean).map(l => l.split("\t")[1].replace("refs/tags/", "")).filter(t => !t.endsWith("^{}"));

function release() {
  const from = current(), bump = opt("--bump"), named = opt("--version");
  if (!!bump === !!named) die("give one of --bump patch|minor|major or --version X.Y.Z");
  const v = named ?? next(from, bump!);
  if (!SEMVER.test(v)) die(`${v} isn't a version`);
  if (git(["rev-parse", "--abbrev-ref", "HEAD"], { quiet: true }) !== "main") die("release from main");
  if (git(["status", "--porcelain"], { quiet: true })) die("the working tree isn't clean");
  git(["fetch", "--quiet", "--tags", remote, "main"]);
  if (git(["rev-parse", "HEAD"], { quiet: true }) !== git(["rev-parse", `${remote}/main`], { quiet: true })) die(`main doesn't match ${remote}/main; pull or push first`);
  if (git(["ls-remote", "--tags", remote, `refs/tags/v${v}`], { quiet: true })) die(`v${v} is already released; versions are never reused`);
  const n = claims(v).map(t => +(t.match(/^rc\.(\d+)-/)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0) + 1;
  const tag = `rc.${n}-v${v}`;
  console.log(`Elakyn ${from} -> ${v}, claim ${tag}${dry ? " (dry run)" : ""}`);
  if (v !== from) {
    const log = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    const unreleased = (log.split(/^## Unreleased\n/m)[1] ?? "").split(/^## /m)[0].trim();
    if (!unreleased) die("CHANGELOG.md's Unreleased section is empty; say what changed first");
    run(process.execPath, ["scripts/bump-version.ts", v], { write: true });
    if (!args.includes("--skip-tests")) run("npm", ["test"], { write: true });
    git(["commit", "-am", `release: v${v}`], { write: true });
    git(["push", remote, "HEAD:main"], { write: true });
  } else console.log("  the code already says this version; claiming the current commit");
  git(["tag", "-a", tag, "-m", `Elakyn ${v} release claim ${n}`], { write: true });
  git(["push", remote, `refs/tags/${tag}`], { write: true });
  run("gh", ["workflow", "run", "release.yml", "--ref", "main", "-f", `tag=${tag}`], { write: true });
  console.log(`Started. Watch it: gh run list --workflow release.yml. It publishes v${v} only if every check passes.`);
}

function abandon() {
  const v = opt("--version") ?? die("abandon needs --version X.Y.Z");
  const state = run("gh", ["release", "view", `v${v}`, "--json", "isDraft", "-q", ".isDraft"], { quiet: true, ok: true });
  if (state === "false") die(`v${v} is published; abandon only clears unpublished attempts`);
  if (state === "true") run("gh", ["release", "delete", `v${v}`, "--yes"], { write: true });
  for (const t of claims(v)) git(["push", remote, "--delete", `refs/tags/${t}`], { write: true });
  console.log(`Cleared the unpublished attempts at v${v}.`);
}

if (import.meta.main) {
  if (cmd === "release") release(); else if (cmd === "abandon") abandon();
  else die("usage: release.ts release --bump patch|minor|major | --version X.Y.Z [--dry-run] [--skip-tests]; release.ts abandon --version X.Y.Z");
}
