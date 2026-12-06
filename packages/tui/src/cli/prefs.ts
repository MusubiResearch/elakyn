// The small JSON files under ~/.elakyn that the shell commands share with the TUI: tui.json (your settings) and
// install.json (what the installer put where). Owner-only, written atomically.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultHome } from "../../../kin/src/disk.ts";

export interface Prefs { theme?: string; sandbox?: string; pins?: Record<string, string[]>; name?: string; setup?: { at: string; version: string }; /** what Kin may control, chosen in setup: agent id → on/off */ control?: Record<string, boolean> }
export interface Install { version?: string; channel?: "stable" | "next"; target?: string; method?: "binary" | "source"; at?: string }

const read = <T>(path: string): T => { try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return {} as T; } };
const write = (path: string, v: unknown, home: string) => {
  mkdirSync(home, { recursive: true, mode: 0o700 }); try { chmodSync(home, 0o700); } catch {}
  const t = `${path}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(v, null, 2) + "\n", { mode: 0o600 }); renameSync(t, path);
};
export const prefsPath = (home = defaultHome()) => join(home, "tui.json");
export const loadPrefs = (home = defaultHome()) => read<Prefs>(prefsPath(home));
export const savePrefs = (p: Prefs, home = defaultHome()) => write(prefsPath(home), p, home);
export const loadInstall = (home = defaultHome()) => read<Install>(join(home, "install.json"));
