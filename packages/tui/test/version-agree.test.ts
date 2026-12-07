// Every place the version is written agrees with the binary's VERSION, so a tag can't get ahead of the code
// (scripts/bump-version.ts sets them all). CI also checks a pushed tag against VERSION.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION } from "../src/version.ts";
const root = join(import.meta.dir, "..", "..", "..");
const read = (f: string) => readFileSync(join(root, f), "utf8");
test("all version strings agree", () => {
  for (const f of ["package.json", "packages/kin/package.json", "packages/tui/package.json"]) expect(JSON.parse(read(f)).version).toBe(VERSION);
  expect(read("packages/kin/src/spools/acp.ts")).toContain(`version: "${VERSION}"`);
  expect(read("README.md")).toContain(`Release-v${VERSION}`);
});
