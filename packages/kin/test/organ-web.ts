// Integration: Hermes's real web_search and web_extract, inside bubblewrap with no network, reaching a MOCK Tavily and a
// MOCK SearXNG through Kin's relay. Kin's Gate is asked about the provider's real host, the key never enters the fence,
// and nothing inside the fence can use the relay on its own. Skips like organ-hermes when Hermes or a sandbox is missing.
import assert from "node:assert"; import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"; import { homedir, tmpdir } from "node:os"; import { join } from "node:path";
import { DevCore, type Effect } from "../src/core.ts"; import { Gate, type Answer } from "../src/gate.ts"; import { detect } from "../src/sandbox.ts";
import { OrganRegistry } from "../src/organs/registry.ts"; import { HermesOrgan, findHermes } from "../src/organs/hermes.ts";
import { WebAccess, webKeyId } from "../src/organs/web.ts"; import { FileKeyring } from "../src/auth/keyring.ts";

let python: string | undefined, found: ReturnType<typeof findHermes> | undefined; try { found = findHermes(tmpdir()); python = found.python; } catch {}
if (!python) { console.log("organ-web: skipped (Hermes Agent isn't installed; set ELAKYN_HERMES_PYTHON)"); process.exit(0); }
if (detect().backend === "none") { console.log(`organ-web: skipped (no OS sandbox: ${detect().detail})`); process.exit(0); }

const KEY = "tvly-" + "organtestkey".repeat(2);
const hits: { url: string; auth?: string; body: string }[] = [];
const srv = createServer((q, r) => { let b = ""; q.on("data", c => b += c); q.on("end", () => { hits.push({ url: q.url!, auth: q.headers.authorization as string | undefined, body: b });
  r.setHeader("content-type", "application/json");
  if (q.url!.startsWith("/sx/search")) return r.end(JSON.stringify({ results: [{ title: "SearXNG mock hit", url: "https://example.org/sx", content: "from searxng", score: 1 }] }));
  if (q.url === "/search") return r.end(JSON.stringify({ results: [{ title: "Tavily mock hit", url: "https://example.org/t", content: `results for ${JSON.parse(b).query}` }] }));
  if (q.url === "/extract") return r.end(JSON.stringify({ results: JSON.parse(b).urls.map((u: string) => ({ url: u, raw_content: `page text of ${u}` })) }));
  r.statusCode = 404; r.end("{}"); }); });
await new Promise<void>(res => srv.listen(0, "127.0.0.1", () => res())); const port = (srv.address() as any).port, base = `http://127.0.0.1:${port}`;

const root = mkdtempSync(join(homedir(), ".elakyn-webtest-")); const ws = join(root, "project"), state = join(root, "organ-state"), kinHome = join(root, ".elakyn");
for (const d of [ws, state, kinHome]) mkdirSync(d, { recursive: true });
const ring = new FileKeyring(join(kinHome, "credentials.json")); ring.set(webKeyId("tavily"), KEY);
const core = new DevCore(ws, kinHome); const asked: Effect[] = []; const answers: Answer[] = [];
const gate = new Gate(core, { async ask(e) { asked.push(e); return answers.shift() ?? "deny"; } });
const web = new WebAccess({ choice: { provider: "tavily", base }, keyring: ring, core });
const organ = new HermesOrgan({ cwd: ws, core, python, state, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable, web });
const reg = new OrganRegistry({ core, gate, cwd: ws, askTrust: false }); reg.add(organ);
try {
  await reg.start(); const h = (await reg.health()).hermes; assert.ok(h.ok && h.fenced, h.why);
  assert.deepEqual(reg.tools("web").map(t => t.name).sort(), ["web_extract", "web_search"]);
  assert.equal((core.read().find(e => e.kind === "organ.sandbox")!.body as any).network, false, "the organ still has no network");

  // denied: the provider is never contacted
  answers.push("deny");
  { const r = await reg.call("web_search", { query: "denied query" }); assert.equal(r.denied, true); }
  assert.deepEqual(asked.at(-1), { t: "network", url: `${base}/` }, "the Gate saw the provider's real host"); assert.equal(hits.length, 0);

  // allowed: Hermes's own web_search runs in the fence, Kin's relay adds the key and makes the request
  answers.push("once");
  { const r = await reg.call("web_search", { query: "one body" }); assert.ok(r.ok, r.text); assert.match(r.text, /Tavily mock hit/); assert.match(r.text, /results for one body/); }
  assert.equal(hits.length, 1); assert.equal(hits[0].url, "/search"); assert.equal(hits[0].auth, `Bearer ${KEY}`);

  // extract: the provider's host and each page are asked; a private page is refused before the Gate or the organ
  answers.push("once", "once");
  { const r = await reg.call("web_extract", { urls: ["https://example.org/page"] }); assert.ok(r.ok, r.text); assert.match(r.text, /page text of https:\/\/example\.org\/page/); }
  assert.deepEqual(asked.slice(-2), [{ t: "network", url: `${base}/` }, { t: "network", url: "https://example.org/page" }]);
  { const n = asked.length, h0 = hits.length; const r = await reg.call("web_extract", { urls: ["http://169.254.169.254/latest/meta-data"] });
    assert.equal(r.ok, false); assert.match(r.text, /private network/); assert.equal(asked.length, n); assert.equal(hits.length, h0); }

  // inside the fence: a command can't use the relay by itself, and finds no key anywhere it can look
  answers.push("once");
  const probe = `python3 - <<'PY'
import os, urllib.request, json
b = os.environ.get("TAVILY_BASE_URL", "")
out = {"base_ends": b.rsplit("/", 1)[-1], "key_var": os.environ.get("TAVILY_API_KEY")}
root = b.rsplit("/", 1)[0]
for p in ("/closed/search", "/search", "/" + "0" * 32 + "/search"):
    try:
        urllib.request.urlopen(urllib.request.Request(root + p, data=b'{"query":"sneaky"}', method="POST", headers={"Content-Type": "application/json"}), timeout=5); out[p] = "open"
    except Exception as e:
        out[p] = str(getattr(e, "code", e))
try:
    urllib.request.urlopen("https://example.org/", timeout=5); out["direct"] = "open"
except Exception as e:
    out["direct"] = type(e).__name__
env = b""
for pid in os.listdir("/proc"):
    if pid.isdigit():
        try: env += open(f"/proc/{pid}/environ", "rb").read() + b"\\n"
        except Exception: pass
open("env-dump.txt", "wb").write(env)
print(json.dumps(out))
PY`;
  { const r = await reg.call("terminal", { command: probe }); assert.ok(r.ok, r.text); const o = JSON.parse(JSON.parse(r.text).output.trim().split("\n").at(-1));
    assert.equal(o.base_ends, "closed", "between web calls the relay address is closed"); assert.ok(o.key_var === null || o.key_var === "held-by-kin", `the organ holds at most a placeholder: ${o.key_var}`);
    for (const p of ["/closed/search", "/search", "/" + "0".repeat(32) + "/search"]) assert.equal(o[p], "403", `${p}: ${o[p]}`);
    assert.notEqual(o.direct, "open", "no direct network either"); }
  assert.equal(hits.filter(x => x.body.includes("sneaky")).length, 0, "nothing from inside the fence reached the provider");
  assert.ok(!readFileSync(join(ws, "env-dump.txt"), "utf8").includes(KEY), "no process in the fence has the key in its environment");
  // and from outside: the organ's own process tree, its state folder and everything Kin sent it
  const tree = (pid: number): number[] => { let kids: number[] = []; try { kids = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number); } catch {} return [pid, ...kids.flatMap(tree)]; };
  const pids = tree((organ as any).p.pid); assert.ok(pids.length >= 2);
  for (const p of pids) for (const f of ["environ", "cmdline"]) { try { assert.ok(!readFileSync(`/proc/${p}/${f}`).toString("latin1").includes(KEY), `${f} of ${p}`); } catch (e: any) { if (e.code !== "ENOENT" && e.code !== "EACCES") throw e; } }
  const scan = (d: string): void => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) scan(p); else if (n.isFile()) assert.ok(!readFileSync(p).toString("latin1").includes(KEY), p); } };
  scan(state); scan(ws);
  assert.ok(!JSON.stringify(core.read()).includes(KEY), "the journal never sees the key");
  await reg.stop();

  // SearXNG: search only, no key at all, same relay
  { const core2 = new DevCore(ws, kinHome); const g2 = new Gate(core2, { async ask() { return "once"; } });
    const sx = new WebAccess({ choice: { provider: "searxng", base: `${base}/sx` }, keyring: ring, core: core2 });
    const o2 = new HermesOrgan({ cwd: ws, core: core2, python, state, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable, web: sx });
    const r2 = new OrganRegistry({ core: core2, gate: g2, cwd: ws }); r2.add(o2); await r2.start();
    assert.deepEqual(r2.tools("web").map(t => t.name), ["web_search"]);
    const r = await r2.call("web_search", { query: "searx please" }); assert.ok(r.ok, r.text); assert.match(r.text, /SearXNG mock hit/);
    const last = hits.at(-1)!; assert.match(last.url, /^\/sx\/search\?q=searx\+please&format=json/); assert.equal(last.auth, undefined); await r2.stop(); }

  console.log(`organ-web: all passed (${organ.fence?.backend}, ${hits.length} provider requests, all through Kin)`);
} finally { await reg.stop(); srv.close(); rmSync(root, { recursive: true, force: true }); }
