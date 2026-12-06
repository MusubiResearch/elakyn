// /update's version check and /goal's wiring. The release JSON comes from a local stub server (labelled: not GitHub).
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
import { latest, newer, LATEST_URL } from "../src/cli/latest.ts";
import { SLASH } from "../src/commands.ts";

test("newer compares versions as numbers, and a release beats its pre-release", () => {
  expect(newer("0.10.0", "0.9.9")).toBe(true); expect(newer("0.10.0", "0.10.0")).toBe(false); expect(newer("v0.10.1", "0.10.0")).toBe(true);
  expect(newer("0.9.12", "0.10.0")).toBe(false); expect(newer("0.11.0", "0.11.0-rc.1")).toBe(true); expect(newer("0.11.0-rc.1", "0.11.0")).toBe(false);
});
test("latest asks the Gate first, reads the tag, caches it a day, and makes no call when the Gate says no", async () => {
  const home = mkdtempSync(join(tmpdir(), "elakyn-latest-")); let calls = 0, asked: string[] = [];
  const stub = (async (url: string, init: any) => { calls++; expect(url).toBe(LATEST_URL); expect(init.redirect).toBe("error");
    return Response.json({ tag_name: "v0.11.0", html_url: "https://github.com/MusubiResearch/elakyn/releases/tag/v0.11.0" }); }) as any;
  expect(await latest({ home, allow: async () => false, fetch: stub })).toBeUndefined(); expect(calls).toBe(0);
  const l = await latest({ home, allow: async u => { asked.push(u); return true; }, fetch: stub, now: Date.parse("2026-12-06T18:00:00Z") });
  expect(l?.version).toBe("0.11.0"); expect(asked).toEqual([LATEST_URL]);
  await latest({ home, allow: async () => true, fetch: stub, now: Date.parse("2026-12-07T10:00:00Z") }); expect(calls).toBe(1); // cached
  await latest({ home, allow: async () => true, fetch: stub, now: Date.parse("2026-12-07T10:00:00Z"), force: true }); expect(calls).toBe(2);
});
test("/goal and /update are in the slash list and wired in the app", () => {
  expect(SLASH.map(s => s.name)).toEqual(expect.arrayContaining(["goal", "update"]));
  const src = readFileSync(resolve(import.meta.dir, "../src/tui.ts"), "utf8");
  expect(src).toContain('cmd === "/goal"'); expect(src).toContain('cmd === "/update"');
  expect(src).toContain("a running goal doesn't stop for you"); expect(src).toContain("goals.note(sid(thread)");
});
