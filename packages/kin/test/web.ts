// Sprint 2: Kin's web access (organs/web.ts), unit level. The relay is exercised directly with a mock provider.
import assert from "node:assert"; import { createServer } from "node:http"; import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { DevCore } from "../src/core.ts"; import { FileKeyring } from "../src/auth/keyring.ts";
import { WebAccess, publicWebUrl, loadWebChoice, saveWebChoice, webKeyId, webFromHome } from "../src/organs/web.ts";

const KEY = "tvly-" + "fakekey".repeat(3);
const hits: { method: string; url: string; headers: any; body: string }[] = [];
const srv = createServer((q, r) => { let b = ""; q.on("data", c => b += c); q.on("end", () => { hits.push({ method: q.method!, url: q.url!, headers: q.headers, body: b });
  if (q.url === "/redirect/search") { r.writeHead(302, { location: "http://127.0.0.1:1/x" }); return r.end(); }
  r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ results: [{ title: "T", url: "https://example.org/", content: "c" }] })); }); });
await new Promise<void>(res => srv.listen(0, "127.0.0.1", () => res())); const base = `http://127.0.0.1:${(srv.address() as any).port}`;
const home = mkdtempSync(join(tmpdir(), "elakyn-web-")); const ring = new FileKeyring(join(home, "credentials.json")); ring.set(webKeyId("tavily"), KEY);
const core = new DevCore("/ws");
const web = new WebAccess({ choice: { provider: "tavily", base }, keyring: ring, core });

// the Gate sees the provider's real host and every page; private pages are refused before the Gate
assert.deepEqual(web.plan("web_search", { query: "q", limit: 99 }), { args: { query: "q", limit: 20 }, effects: [{ t: "network", url: `${base}/` }] });
assert.deepEqual(web.plan("web_extract", { urls: ["https://example.org/a"] }).effects, [{ t: "network", url: `${base}/` }, { t: "network", url: "https://example.org/a" }]);
for (const bad of ["file:///etc/passwd", "http://127.0.0.1:8080/", "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/", "http://user:pw@example.org/", "http://[::1]/", "http://metadata.google.internal/"])
  assert.throws(() => web.plan("web_extract", { urls: [bad] }), /private|not a web address|login/, bad);
assert.equal(publicWebUrl("https://Example.org/a?b=1"), "https://example.org/a?b=1");
assert.throws(() => web.plan("web_search", {}), /query is missing/);
assert.deepEqual(web.tools(), ["web_search", "web_extract"]);
assert.throws(() => new WebAccess({ choice: { provider: "tavily", base: "http://search.example.com" }, core }), /https/, "a key never crosses the internet unencrypted");
assert.throws(() => new WebAccess({ choice: { provider: "searxng" }, core }), /address of your instance/);

const req = (nonce: string, path: string, body: object, method = "POST") => web.relay({ nonce, provider: "tavily", method, path, query: "", body: JSON.stringify(body), content_type: "application/json" });
// nothing goes out without a call Kin opened
{ const r = await req("made-up", "/search", { query: "x" }); assert.equal(r.status, 403); assert.equal(hits.length, 0); }
// a search call: the key is added by Kin, in a header, and whatever the organ put in the body for a key is dropped
{ const n = web.begin("web_search", { query: "x" });
  const r = await req(n, "/search", { query: "kin", max_results: 5, api_key: "organ-supplied" }); assert.equal(r.status, 200, r.body); assert.match(r.body, /example\.org/);
  assert.equal(hits.at(-1)!.headers.authorization, `Bearer ${KEY}`); assert.ok(!hits.at(-1)!.body.includes("organ-supplied")); assert.equal(JSON.parse(hits.at(-1)!.body).query, "kin");
  assert.equal((await req(n, "/extract", { urls: ["https://example.org/"] })).status, 403, "a search call can't extract");
  assert.equal((await req(n, "/search", { query: "x" }, "GET")).status, 405);
  assert.equal((await req(n, "/admin", {})).status, 403);
  assert.equal((await req(n, "/search", { query: "2" })).status, 200); assert.equal((await req(n, "/search", { query: "3" })).status, 429, "a call gets a few requests, not unlimited");
  web.end(n); assert.equal((await req(n, "/search", { query: "late" })).status, 403, "closed when the call ends"); }
// an extract call: only the pages the Gate allowed
{ const n = web.begin("web_extract", { urls: ["https://example.org/a"] }); const before = hits.length;
  assert.equal((await req(n, "/extract", { urls: ["https://example.org/a", "https://evil.example/"] })).status, 403); assert.equal(hits.length, before);
  assert.equal((await req(n, "/extract", { urls: ["https://example.org/a"] })).status, 200); assert.equal(hits.length, before + 1); web.end(n); }
// no key saved: Tavily's keyless tier, and still no Authorization header from anywhere
{ const w2 = new WebAccess({ choice: { provider: "tavily", base }, core }); const n = w2.begin("web_search", {});
  await w2.relay({ nonce: n, provider: "tavily", method: "POST", path: "/search", query: "", body: "{}", content_type: "" });
  assert.equal(hits.at(-1)!.headers.authorization, undefined); assert.equal(hits.at(-1)!.headers["x-tavily-access-mode"], "keyless"); }
// redirects are refused
{ const w3 = new WebAccess({ choice: { provider: "tavily", base: `${base}/redirect` }, keyring: ring, core }); const n = w3.begin("web_search", {}); const before = hits.length;
  const r = await w3.relay({ nonce: n, provider: "tavily", method: "POST", path: "/search", query: "", body: "{}", content_type: "" }); assert.equal(r.status, 502); assert.equal(hits.length, before + 1, "only the first hop"); }
// SearXNG: GET, only the search fields pass, no key at all
{ const sx = new WebAccess({ choice: { provider: "searxng", base }, keyring: ring, core }); assert.deepEqual(sx.tools(), ["web_search"]);
  assert.throws(() => sx.plan("web_extract", { urls: ["https://example.org/"] }), /can't read pages/);
  const n = sx.begin("web_search", {}); const r = await sx.relay({ nonce: n, provider: "searxng", method: "GET", path: "/search", query: "q=kin&format=json&pageno=1&engines=evil&secret=1", body: "", content_type: "" });
  assert.equal(r.status, 200); assert.equal(hits.at(-1)!.url, "/search?q=kin&format=json&pageno=1"); assert.equal(hits.at(-1)!.headers.authorization, undefined);
  assert.equal((await sx.relay({ nonce: n, provider: "tavily", method: "GET", path: "/search", query: "q=x", body: "", content_type: "" })).status, 403, "not the provider Kin chose"); }

// the choice lives in web.json (never the key); ELAKYN_WEB overrides for one launch
assert.equal(loadWebChoice(home, {}), undefined);
saveWebChoice(home, { provider: "searxng", base: "http://127.0.0.1:8888" }); assert.deepEqual(loadWebChoice(home, {}), { provider: "searxng", base: "http://127.0.0.1:8888" });
assert.equal(loadWebChoice(home, { ELAKYN_WEB: "off" }), undefined); assert.deepEqual(loadWebChoice(home, { ELAKYN_WEB: "tavily" }), { provider: "tavily", base: undefined });
assert.equal(webFromHome(home, ring, core, {})!.provider.id, "searxng");
assert.ok(!JSON.stringify(core.read()).includes(KEY), "the journal never sees the key"); assert.ok(core.read().some(e => e.kind === "web.refused") && core.read().some(e => e.kind === "web.relay"));
assert.ok(core.memory().some(i => i.tag.source === "web" && i.status === "committed"), "a web answer is kept as data, tagged web");
srv.close(); console.log("web: all passed");
