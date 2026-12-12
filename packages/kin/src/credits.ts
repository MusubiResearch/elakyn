// Open credit: what Elakyn is built on, and what ran each step. Kin is one voice in the chat, and these views are where
// the parts underneath are named plainly: /status's "Built on" section, /status details, and an expanded tool row.
// Nothing here is hard-coded about a part's version, licence, source or state. Each value is read when you ask: from
// the part's own install (Hermes's package metadata and its source checkout, OpenCode's package, `bwrap --version`),
// from the running organ (its health, its fence, the tools it serves), or from the journal entry a call left. When a
// value can't be read, the line says so. The one fallback is the NOTICE file this repository ships, read at run time
// and labelled as such, for a part that isn't installed (so there's nothing local to read its licence from).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Entry } from "./core.ts";
import type { Capability } from "./organs/organ.ts";
import type { OrganRegistry } from "./organs/registry.ts";
import { findHermes } from "./organs/hermes.ts";
import { resolveBin } from "./safety.ts";
import { detect, type Backend } from "./sandbox.ts";

/** Display names for organ ids. A name is identity, not a live value; everything said about the part is read live. */
export const PART_NAMES: Record<string, string> = { hermes: "Hermes Agent", opencode: "OpenCode" };
export const nameOf = (id: string) => PART_NAMES[id] ?? (id.startsWith("mcp:") ? `${id.slice(4)} (MCP)` : id.startsWith("lsp:") ? `${id.slice(4)} language server` : id);

const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return undefined; } };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };

// ---------- licences ----------
/** "MIT License" → "MIT", "Apache License 2.0" → "Apache-2.0"; an SPDX id stays as it is. */
export function spdx(s: string): string {
  const t = s.trim().replace(/\.$/, "");
  if (/^MIT( License)?$/i.test(t)) return "MIT";
  const a = t.match(/^Apache License,? (?:Version )?2\.0$/i); if (a) return "Apache-2.0";
  // Debian's copyright files use short names (LGPL-2+, GPL-3+); SPDX writes those as LGPL-2.0-or-later, GPL-3.0-or-later
  const deb = t.match(/^(L?GPL|AGPL)-(\d+)(?:\.(\d+))?(\+)?$/i);
  if (deb) return `${deb[1].toUpperCase()}-${deb[2]}.${deb[3] ?? "0"}${deb[4] ? "-or-later" : "-only"}`;
  return t;
}
/** The licence a LICENSE/COPYING file states, from its opening words. */
export function licenseFromText(text: string | undefined): string | undefined {
  if (!text) return undefined; const head = text.trimStart().slice(0, 400);
  if (/^MIT License/i.test(head) || /Permission is hereby granted, free of charge/.test(text.slice(0, 2000))) return "MIT";
  if (/Apache License\s+Version 2\.0/i.test(head)) return "Apache-2.0";
  const spd = text.slice(0, 2000).match(/SPDX-License-Identifier:\s*([\w.+-]+)/); if (spd) return spd[1];
  if (/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/i.test(head)) return "LGPL-2.1";
  if (/GNU LIBRARY GENERAL PUBLIC LICENSE\s+Version 2/i.test(head)) return "LGPL-2.0";
  return undefined;
}
export const NOTICE_PATH = fileURLToPath(new URL("../../../NOTICE", import.meta.url));
export const NOTICE_URL = "https://github.com/MusubiResearch/elakyn/blob/main/NOTICE";
/** What this repository's NOTICE file records for a part (read now, from the file). undefined when there's no NOTICE
 *  next to this install (the compiled binary) or it doesn't name the part. */
export function noticeLicense(name: string, notice = read(NOTICE_PATH)): string | undefined {
  if (!notice) return undefined; const lines = notice.split("\n"); const i = lines.findIndex(l => l.startsWith(name));
  if (i < 0) return undefined;
  for (const l of lines.slice(i + 1, i + 6)) { if (!l.trim()) break;
    const m = l.match(/\b(MIT License|Apache License 2\.0|LGPL-[\w.+-]+|GPL-[\w.+-]+|BSD-[\w.+-]+|MPL-[\w.+-]+)/); if (m) return spdx(m[1]); }
  return undefined;
}

// ---------- Hermes Agent, from its own install ----------
export interface HermesInstall {
  found: boolean; why?: string; python?: string;
  /** What its package metadata says (0.0.0 for an editable install from a checkout). */
  version?: string; editable?: boolean; src?: string;
  /** The source checkout's commit, read from its .git (never by running git). */
  commit?: string; branch?: string;
  license?: string; licenseFrom?: string; source?: string;
}
function metaHeaders(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const l of text.split("\n")) { if (!l.trim()) break; const m = l.match(/^([A-Za-z-]+):\s?(.*)$/); if (m) (out[m[1].toLowerCase()] ??= []).push(m[2].trim()); }
  return out;
}
/** A git remote or URL as a plain https link (git@github.com:a/b.git → https://github.com/a/b). */
export function httpsLink(u: string): string {
  let s = u.trim().replace(/^git\+/, ""); const ssh = s.match(/^git@([^:]+):(.+)$/); if (ssh) s = `https://${ssh[1]}/${ssh[2]}`;
  return s.replace(/^ssh:\/\/git@/, "https://").replace(/\.git$/, "").replace(/\/$/, "");
}
/** A checkout's HEAD commit and branch, from its .git files. */
export function gitHead(dir: string): { commit?: string; branch?: string; remote?: string } {
  let g = join(dir, ".git"); const f = read(g); if (f && /^gitdir:/.test(f)) g = join(dir, f.replace(/^gitdir:\s*/, "").trim());
  const head = read(join(g, "HEAD"))?.trim(); if (!head) return {};
  const remote = read(join(g, "config"))?.match(/\[remote "origin"\][^[]*?url\s*=\s*(\S+)/)?.[1];
  if (/^[0-9a-f]{40}$/.test(head)) return { commit: head, remote };
  const ref = head.replace(/^ref:\s*/, ""), branch = ref.replace(/^refs\/heads\//, "");
  const loose = read(join(g, ref))?.trim();
  const packed = read(join(g, "packed-refs"))?.split("\n").find(l => l.endsWith(" " + ref))?.split(" ")[0];
  const commit = [loose, packed].find(c => c && /^[0-9a-f]{40}$/.test(c));
  return { commit, branch, remote };
}
export function hermesInstall(cwd: string, env: NodeJS.ProcessEnv = process.env): HermesInstall {
  let py: string, site: string | undefined, checkout: string | undefined; try { ({ python: py, site, src: checkout } = findHermes(cwd, env)); } catch (e: any) { return { found: false, why: String(e?.message ?? e).split("\n")[0] }; }
  const roots = [...new Set([dirname(dirname(py)), dirname(dirname(real(py)))])], sites: string[] = site ? [site] : []; // Hermes 1.0 keeps its packages apart
  for (const r of roots) for (const lib of ["lib", "lib64"]) { const d = join(r, lib); if (!isDir(d)) continue;
    for (const v of readdirSync(d)) if (/^python\d/.test(v) && isDir(join(d, v, "site-packages"))) sites.push(join(d, v, "site-packages")); }
  for (const r of roots) if (isDir(join(r, "Lib", "site-packages"))) sites.push(join(r, "Lib", "site-packages"));
  let info: string | undefined;
  for (const s of sites) { const hit = readdirSync(s).find(n => /^hermes_agent-.+\.dist-info$/i.test(n)); if (hit) { info = join(s, hit); break; } }
  if (!info) return { found: false, python: py, why: `no hermes-agent package next to ${py}` };
  const h = metaHeaders(read(join(info, "METADATA")) ?? ""), out: HermesInstall = { found: true, python: py, version: h["version"]?.[0] };
  // licence: what the metadata declares, checked against the LICENSE file the package carries
  const declared = h["license-expression"]?.[0] ?? h["license"]?.[0];
  const file = [join(info, "licenses", "LICENSE"), join(info, "LICENSE"), join(info, "licenses", "LICENSE.txt")].map(read).find(Boolean);
  const fromFile = licenseFromText(file);
  if (declared && fromFile && spdx(declared) === fromFile) { out.license = fromFile; out.licenseFrom = "its package metadata and LICENSE file agree"; }
  else if (declared && fromFile) { out.license = `${spdx(declared)} (its LICENSE file reads ${fromFile})`; out.licenseFrom = "they disagree"; }
  else if (declared || fromFile) { out.license = spdx(declared ?? fromFile!); out.licenseFrom = declared ? "its package metadata" : "its LICENSE file"; }
  // source: an editable install points at a checkout; read its commit and remote. Otherwise the metadata's URLs.
  let direct: any; try { direct = JSON.parse(read(join(info, "direct_url.json")) ?? "null"); } catch {}
  if (direct?.dir_info?.editable && typeof direct.url === "string" && direct.url.startsWith("file://")) {
    // Hermes 1.0 installs from a staged copy; the checkout its launcher runs is the one to read
    out.editable = true; out.src = site && checkout ? checkout : fileURLToPath(direct.url); const g = gitHead(out.src);
    out.commit = g.commit; out.branch = g.branch; if (g.remote) out.source = httpsLink(g.remote);
    if (!out.license) { const l = licenseFromText(read(join(out.src, "LICENSE"))); if (l) { out.license = l; out.licenseFrom = "the checkout's LICENSE file"; } }
  } else if (direct?.vcs_info?.commit_id) { out.commit = direct.vcs_info.commit_id; if (direct.url) out.source = httpsLink(direct.url); }
  if (!out.source) { const urls = h["project-url"] ?? []; const pick = urls.find(u => /source|repository|code|github/i.test(u)) ?? urls[0] ?? h["home-page"]?.[0];
    if (pick) out.source = httpsLink(pick.includes(",") ? pick.split(",").slice(1).join(",") : pick); }
  return out;
}
/** "0.4.2", or for an editable install at 0.0.0 the commit it was installed from. */
export function hermesVersionText(i: HermesInstall, running?: string): string {
  const v = running && running !== "?" ? running : i.version;
  if (i.commit && (!v || v === "0.0.0" || i.editable)) return `source @ ${i.commit.slice(0, 8)}${i.branch ? ` (${i.branch})` : ""}${i.editable ? ", editable install" : ""}`;
  if (v && v !== "0.0.0") return v;
  return i.editable ? "0.0.0, editable install (its commit couldn't be read)" : v ?? "version not recorded by its install";
}

// ---------- OpenCode, from its own install ----------
export interface OpenCodeInstall { found: boolean; why?: string; path?: string; version?: string; license?: string; licenseFrom?: string }
export function opencodeInstall(cwd: string, env: NodeJS.ProcessEnv = process.env, notice?: string): OpenCodeInstall {
  let path: string;
  try { path = resolveBin("opencode", cwd, env); }
  catch (e: any) { const msg = String(e?.message ?? e); const l = noticeLicense("OpenCode", notice);
    return { found: false, why: msg.startsWith("Refusing") ? msg : "not installed", license: l, licenseFrom: l ? "from NOTICE: not installed" : undefined }; }
  const r = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 8000, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  const version = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/)?.[0];
  const out: OpenCodeInstall = { found: true, path, version: version ?? (r.status === 0 ? "installed (no version printed)" : "didn't answer --version") };
  // its package.json (npm install) or a LICENSE beside the binary (the curl installer)
  for (let d = dirname(real(path)), i = 0; i < 5; i++, d = dirname(d)) {
    let pkg: any; try { pkg = JSON.parse(read(join(d, "package.json")) ?? "null"); } catch {}
    if (pkg && /opencode/i.test(String(pkg.name ?? "")) && pkg.license) { out.license = spdx(String(pkg.license)); out.licenseFrom = `its package.json (${pkg.name})`; break; }
    const l = licenseFromText(read(join(d, "LICENSE")) ?? read(join(d, "LICENSE.md"))); if (l) { out.license = l; out.licenseFrom = "the LICENSE file beside it"; break; }
  }
  if (!out.license) { const l = noticeLicense("OpenCode", notice); if (l) { out.license = l; out.licenseFrom = "from NOTICE: no licence file in its install"; } }
  return out;
}

// ---------- the fence ----------
export interface FenceInfo { backend: Backend; name: string; version?: string; license?: string; licenseFrom?: string; detail: string }
export function fenceInfo(env: NodeJS.ProcessEnv = process.env, detected = detect(), notice?: string, cwd = process.cwd()): FenceInfo {
  const d = detected;
  if (d.backend === "bwrap") {
    let path: string | undefined; try { path = resolveBin("bwrap", cwd, env); } catch {}
    const r = path ? spawnSync(path, ["--version"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] }) : undefined;
    const version = r?.stdout?.match(/bubblewrap\s+(\S+)/)?.[1];
    const doc = ["/usr/share/doc/bubblewrap/copyright", "/usr/share/licenses/bubblewrap/COPYING", "/usr/share/licenses/bubblewrap/LICENSE"].map(p => [p, read(p)] as const).find(([, t]) => t);
    let license: string | undefined, licenseFrom: string | undefined;
    if (doc) { const dep5 = doc[1]!.match(/^License:\s*(LGPL[\w.+-]*)/m)?.[1]; license = dep5 ? spdx(dep5) : licenseFromText(doc[1]); if (license) licenseFrom = doc[0]; }
    if (!license) { license = noticeLicense("bubblewrap", notice); if (license) licenseFrom = "from NOTICE: no licence file installed with it"; }
    return { backend: "bwrap", name: "bubblewrap", version: version ?? (path ? "didn't print a version" : "not found on PATH"), license, licenseFrom, detail: d.detail };
  }
  if (d.backend === "seatbelt") {
    const r = spawnSync("/usr/bin/sw_vers", ["-productVersion"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
    const v = r.stdout?.trim();
    return { backend: "seatbelt", name: "Seatbelt", version: v ? `macOS ${v}` : "macOS (version not read)", license: "part of macOS, not open source", licenseFrom: "Apple's sandbox-exec", detail: d.detail };
  }
  return { backend: "none", name: "none", detail: d.detail };
}

// ---------- Elakyn itself ----------
export function elakynInfo(): { version?: string; license?: string; notice: string } {
  let pkg: any; try { pkg = JSON.parse(read(fileURLToPath(new URL("../package.json", import.meta.url))) ?? "null"); } catch {}
  return { version: pkg?.version, license: pkg?.license, notice: existsSync(NOTICE_PATH) ? NOTICE_URL : `${NOTICE_URL} (not shipped beside this binary)` };
}

// ---------- the "Built on" section ----------
export interface PartRow { id: "hermes" | "opencode" | "fence" | "elakyn"; title: string; state: "ok" | "off" | "down"; lines: string[] }
const CAP_WORDS: Record<Capability, string> = { edit: "edit files", search: "search the project", shell: "run commands", web: "web search", media: "images", other: "other" };
const FENCE_WORD: Record<string, string> = { bwrap: "bubblewrap", seatbelt: "Seatbelt", none: "no OS sandbox" };

/** Every open-source part, read now. registry and why are the app's organs as they stand (after health()). plainWhy
 *  turns a raw reason into a plain line; it's passed in so this module stays below status.ts. */
export async function builtOn(o: { cwd: string; env?: NodeJS.ProcessEnv; registry?: OrganRegistry; why?: string; plainWhy?: (raw?: string) => { line: string };
  detected?: { backend: Backend; detail: string }; notice?: string }): Promise<PartRow[]> {
  const env = o.env ?? process.env, rows: PartRow[] = [], plain = (r?: string) => o.plainWhy ? o.plainWhy(r).line : (r ?? "not started");
  if (o.registry) await o.registry.health();
  // Hermes Agent
  { const i = hermesInstall(o.cwd, env), p = o.registry?.part("hermes"), lines: string[] = [];
    if (i.found) lines.push(`${i.license ?? "licence not found in its install"} · ${hermesVersionText(i, p?.up ? p.version : undefined)}`, i.source ?? "source not recorded by its install");
    else lines.push(`not found (${i.why ?? "not installed"})`);
    let state: PartRow["state"] = "off";
    if (p?.up) { const fence = p.fence ? (p.fence.backend === "none" ? "unfenced" : `fenced (${FENCE_WORD[p.fence.backend] ?? p.fence.backend}, ${p.fence.mode})`) : p.health.fenced ? "fenced" : "unfenced";
      state = "ok"; lines.push(`gives me: ${p.caps.map(c => CAP_WORDS[c]).join(", ") || "nothing right now"}`, `running, ${fence}`); }
    else { state = i.found ? "down" : "off"; lines.push(`not running: ${plain(p ? p.health.why : o.why)}`); }
    rows.push({ id: "hermes", title: "Hermes Agent", state, lines }); }
  // OpenCode
  { const i = opencodeInstall(o.cwd, env, o.notice), wired = o.registry?.has("opencode");
    const lic = i.license ? `${i.license} (${i.licenseFrom})` : "licence not read (not installed, and no NOTICE beside this install)";
    if (i.found) rows.push({ id: "opencode", title: "OpenCode", state: wired && o.registry?.part("opencode")?.up ? "ok" : "off",
      lines: [lic, `${i.version} at ${i.path}`, wired ? `wired as an organ, ${o.registry!.part("opencode")!.up ? "running" : "not running"}` : "installed, not started this launch"] });
    else rows.push({ id: "opencode", title: "OpenCode", state: "off", lines: [lic, i.why === "not installed" ? "not installed (elakyn spool add opencode installs it)" : i.why] }); }
  // the fence
  { const f = fenceInfo(env, o.detected ?? detect(), o.notice, o.cwd);
    if (f.backend === "none") rows.push({ id: "fence", title: "Fence", state: "down", lines: [`no OS sandbox here: ${f.detail}`] });
    else rows.push({ id: "fence", title: f.name, state: "ok", lines: [`${f.version}${f.license ? ` · ${f.license}` : ""} · the fence my tools run in`, ...(f.licenseFrom ? [`licence ${f.licenseFrom}`] : [])] }); }
  // Elakyn
  { const e = elakynInfo(); rows.push({ id: "elakyn", title: "ELAKYN", state: "ok", lines: [`${e.version ?? "?"} · ${e.license ?? "licence not found"} · credits: NOTICE`, e.notice] }); }
  return rows;
}

// ---------- /status details: each ability and the actual tools behind it ----------
const ABILITY_OF: [Capability, string][] = [["edit", "Edit files"], ["search", "Search the project"], ["shell", "Run commands"], ["web", "Web search"], ["media", "Images"]];
export function abilitySkills(registry?: OrganRegistry, why?: string, plainWhy?: (raw?: string) => { line: string }): { title: string; lines: string[] }[] {
  if (!registry || !registry.detail().length) return [{ title: "My tools", lines: [`not running: ${plainWhy ? plainWhy(why ?? registry?.weaker()[0]?.why).line : why ?? "not started"}`] }];
  const all = registry.detail(), out: { title: string; lines: string[] }[] = [];
  for (const [cap, title] of ABILITY_OF) {
    const best = registry.route(cap)[0]; const tools = all.filter(t => t.capability === cap && (!best || t.organ === best.id));
    if (!tools.length) { if (cap !== "media") out.push({ title, lines: ["nothing right now"] }); continue; }
    out.push({ title, lines: tools.map(t => `${t.name} · ${t.audit === "adapt" ? `adapted: ${t.note ?? "with my rules on top"}` : t.audit === "keep" ? "kept as it is" : "not in the audit"} · ${nameOf(t.organ)}`) });
  }
  return out;
}

// ---------- one step's provenance, from its journal entry ----------
const secs = (ms: number) => ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${String(Math.round(ms % 60_000 / 1000)).padStart(2, "0")}s`;
/** "via Hermes Agent, fenced (bwrap), 0.6s · journal #42", read from the entry the call left. */
export function stepVia(entry: Entry | undefined): string {
  if (!entry) return "not recorded";
  const b = (entry.body ?? {}) as Record<string, any>, at = `journal #${entry.seq}`;
  if (entry.kind === "organ.call") {
    const fence = b.fenced ? `fenced (${b.backend ?? "?"}${b.mode && b.mode !== "workspace" ? `, ${b.mode}` : ""})` : "unfenced";
    return `via ${nameOf(String(b.organ))}, ${fence}, ${typeof b.ms === "number" ? secs(b.ms) : "time not recorded"} · ${at}`;
  }
  if (entry.kind === "organ.denied") return `not run: the Gate said no · ${at}`;
  if (entry.kind === "organ.refused") return `not run: I refused it (${String(b.why ?? "").slice(0, 80)}) · ${at}`;
  if (entry.kind === "organ.unavailable") return `not run: no part of me offers it right now · ${at}`;
  return `${entry.kind} · ${at}`;
}
