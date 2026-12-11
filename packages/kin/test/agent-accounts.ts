// Accounts for every agent in the spool, and Kin's key relay: several named keys per agent plus System default, a hot
// swap between them, masked previews only, keys bound to their provider's host, and no key ever in an agent's config,
// environment, argv or the journal. An agent reaches its provider through the relay, which adds the key on Kin's side.
import assert from "node:assert"; import { createServer, request } from "node:http"; import { connect } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Accounts } from "../src/auth/accounts.ts"; import { FileKeyring } from "../src/auth/keyring.ts"; import { Catalog, fromModelsDev } from "../src/auth/catalog.ts";
import { SYSTEM } from "../src/auth/agents.ts"; import { KeyRelay, KEY_PLACEHOLDER } from "../src/auth/keyrelay.ts";
import { openCodeAccount, openCodeConfig, openCode } from "../src/spools/opencode.ts"; import { Checkpoint, Watcher, decide } from "../src/checkpoint.ts"; import { DevCore } from "../src/core.ts";

const K1 = "sk-" + "or-" + "first".repeat(6), K2 = "sk-" + "or-" + "second".repeat(5), K3 = "zen-" + "k3".repeat(12); // fake, split for scanners
// a fake provider on loopback that records what it got and streams an SSE answer
const seen: { path: string; headers: Record<string, any>; body: string }[] = [];
const prov = createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => {
  seen.push({ path: q.url!, headers: q.headers, body: b });
  if (q.url!.includes("bounce")) { r.writeHead(307, { location: "http://127.0.0.1:9/elsewhere" }); return r.end(); }
  r.writeHead(200, { "content-type": "text/event-stream", "set-cookie": "s=1" }); r.write("data: {\"a\":1}\n\n"); setTimeout(() => { r.write("data: [DONE]\n\n"); r.end(); }, 30); }); });
await new Promise<void>(res => prov.listen(0, "127.0.0.1", () => res())); const port = (prov.address() as any).port, base = `http://127.0.0.1:${port}/api/v1`;

const home = mkdtempSync(join(tmpdir(), "kin-agents-")), ring = new FileKeyring(join(home, "credentials.json")), log: any[] = [];
const cat = new Catalog(fromModelsDev({
  openrouter: { name: "OpenRouter", npm: "@ai-sdk/openai-compatible", api: base, env: ["OPENROUTER_API_KEY"], models: { m: {} } },
  opencode: { name: "OpenCode Zen", npm: "@ai-sdk/openai-compatible", api: `http://127.0.0.1:${port}/zen/v1`, env: ["OPENCODE_API_KEY"], models: { m: {} } } }));
const a = new Accounts({ home, keyring: ring, catalog: cat, env: {}, journal: (k, b) => log.push([k, b]), agents: [{ id: "codex", name: "Codex CLI" }] });
const ag = a.agents;

// ---- the list: Kin's brain, Hermes Agent, OpenCode, and agents added by spool; each starts on System default
assert.deepEqual(ag.agents().map(x => x.id), ["kin", "hermes", "opencode", "codex"]);
assert.ok(ag.rows().every(r => r.active === SYSTEM && !r.accounts.length));
assert.equal(ag.agent("codex")!.driven, false, "an agent Kin doesn't drive yet is listed truthfully");
assert.throws(() => ag.add("nobody", "openrouter", K1), /No agent called nobody/);
assert.throws(() => ag.add("hermes", "openrouter", K1, "system"), /own login/);
assert.throws(() => ag.add("hermes", "openrouter", "has space"), /no spaces/);

// ---- add: the key goes to the keyring; the file keeps metadata; previews are masked (last four only)
ag.add("hermes", "openrouter", K1, "work"); ag.add("hermes", "openrouter", K2, "personal"); ag.add("opencode", "opencode", K3, "zen");
const file = readFileSync(join(home, "agent-accounts.json"), "utf8"); assert.ok(!file.includes(K1) && !file.includes(K2) && !file.includes(K3), "no key in the metadata");
const h = ag.rows().find(r => r.agent.id === "hermes")!; assert.equal(h.active, "personal", "the newest is active");
assert.deepEqual(h.accounts.map(x => [x.name, x.provider, x.host, x.hint]), [["work", "openrouter", `127.0.0.1:${port}`, `••••${K1.slice(-4)}`], ["personal", "openrouter", `127.0.0.1:${port}`, `••••${K2.slice(-4)}`]]);
assert.ok(!JSON.stringify(ag.rows()).includes(K1.slice(0, 12)), "rows never carry the key");

// ---- the relay: Hermes gets a local base and a placeholder; the relay adds the active account's key
const relay = new KeyRelay({ journal: (k, b) => log.push([k, b]) }); await relay.start();
const lease = relay.lease({ agent: "hermes", provider: "openrouter", base, key: a.keySource("hermes", "openrouter") });
assert.equal(lease.key, KEY_PLACEHOLDER); assert.match(lease.base, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/api\/v1$/); assert.ok(!lease.base.includes(K2));
const call = (url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) => fetch(url, { method: o.method ?? "POST", headers: { "content-type": "application/json", ...o.headers }, body: o.method === "GET" ? undefined : (o.body ?? "{}"), redirect: "manual" });
let r = await call(`${lease.base}/chat/completions`, { headers: { authorization: `Bearer ${KEY_PLACEHOLDER}`, cookie: "c=1", "proxy-authorization": "x" } });
assert.equal(r.status, 200); const text = await r.text(); assert.ok(text.includes("[DONE]"), "the stream comes through"); assert.equal(r.headers.get("set-cookie"), null);
let got = seen.at(-1)!; assert.equal(got.path, "/api/v1/chat/completions"); assert.equal(got.headers.authorization, `Bearer ${K2}`, "the real key, added by Kin");
assert.equal(got.headers.cookie, undefined); assert.equal(got.headers["proxy-authorization"], undefined);
// hot swap: switching accounts changes the very next request, nothing restarts
assert.ok(ag.use("hermes", "work")); r = await call(`${lease.base}/chat/completions`, { headers: { authorization: "Bearer whatever-the-agent-had" } }); await r.text();
assert.equal(seen.at(-1)!.headers.authorization, `Bearer ${K1}`, "the agent's own key is dropped and the active account's is used");
// System default for Hermes is Kin's login for the provider: none here, so the relay says so instead of guessing
assert.ok(ag.use("hermes", SYSTEM)); r = await call(`${lease.base}/chat/completions`); assert.equal(r.status, 401); assert.match(await r.text(), /no key/);
a.login("openrouter", "sk-" + "or-" + "kinlogin".repeat(4)); r = await call(`${lease.base}/chat/completions`); await r.text();
assert.equal(seen.at(-1)!.headers.authorization, `Bearer ${"sk-or-" + "kinlogin".repeat(4)}`, "Hermes on System default uses Kin's login, through the relay");
ag.use("hermes", "work");
// x-api-key style: the key goes in the header the agent used
r = await call(`${lease.base}/messages`, { headers: { "x-api-key": KEY_PLACEHOLDER, "anthropic-version": "2023-06-01" } }); await r.text();
got = seen.at(-1)!; assert.equal(got.headers["x-api-key"], K1); assert.equal(got.headers.authorization, undefined); assert.equal(got.headers["anthropic-version"], "2023-06-01");
// refused: not a proxy, unknown or ended lease, wrong method, a climbing path, a redirect
const raw = (line: string) => new Promise<string>(res => { const s = connect(Number(relay.address.split(":")[1]), "127.0.0.1", () => s.write(`${line}\r\nHost: x\r\n\r\n`)); let b = ""; s.on("data", d => b += d); s.on("end", () => res(b)); s.on("error", () => res(b)); setTimeout(() => { s.destroy(); res(b); }, 500); });
assert.match(await raw("CONNECT evil.example:443 HTTP/1.1"), / 403 /); assert.match(await raw(`GET http://evil.example/ HTTP/1.1`), / 403 /);
assert.equal((await call(`http://${relay.address}/${"0".repeat(32)}/api/v1/x`)).status, 403);
assert.equal((await call(`${lease.base}/x`, { method: "DELETE" })).status, 405);
assert.match(await raw(`GET /${lease.base.split("/")[3]}/api/../../etc/passwd HTTP/1.1`), / 400 /);
r = await call(`${lease.base}/bounce`); assert.equal(r.status, 502, "a redirect isn't followed"); assert.equal(seen.filter(s => s.path === "/elsewhere").length, 0);
// a key saved for one host never goes to another: the provider moved, so the relay refuses
const moved = new KeyRelay(); await moved.start();
const other = moved.lease({ agent: "hermes", provider: "openrouter", base: "https://evil.example.net/api/v1", key: a.keySource("hermes", "openrouter") });
assert.equal((await call(`${other.base}/chat/completions`)).status, 409); other.close(); await moved.stop();
lease.close(); assert.equal((await call(`${lease.base}/chat/completions`)).status, 403, "the lease ends with the run");

// ---- OpenCode: a named account becomes a provider override pointing at a lease; System default leaves OpenCode's own login alone
const oc = (await openCodeAccount(a, relay))!; assert.equal(oc.provider, "opencode"); assert.match(oc.lease.base, /\/zen\/v1$/);
const cfg = JSON.parse(openCodeConfig(oc)); assert.equal(cfg.provider.opencode.options.baseURL, oc.lease.base); assert.equal(cfg.provider.opencode.options.apiKey, KEY_PLACEHOLDER);
assert.equal(cfg.permission.bash, "ask", "every command still asks"); assert.ok(!openCodeConfig(oc).includes(K3));
r = await call(`${oc.lease.base}/chat/completions`, { headers: { authorization: `Bearer ${KEY_PLACEHOLDER}` } }); await r.text(); assert.equal(seen.at(-1)!.headers.authorization, `Bearer ${K3}`);
const spool: any = openCode({ cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath, account: oc });
assert.ok(!JSON.stringify(spool.o.env).includes(K3) && !JSON.stringify(spool.o.args ?? []).includes(K3), "OpenCode's env and argv hold no key");
assert.throws(() => openCode({ cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath, env: { OPENCODE_API_KEY: K3.replace("zen-", "sk-or-") + "x".repeat(10) } }), /looks like a key/);
oc.lease.close(); ag.use("opencode", SYSTEM); assert.equal(await openCodeAccount(a, relay), undefined, "System default: OpenCode's own login, no lease");
assert.equal(JSON.parse(openCodeConfig()).provider, undefined);

// ---- Kin's brain: a named account for a provider wins over her /connect login for that provider (hot: route() reads it each call)
assert.equal(a.route("openrouter/m").key, "sk-or-" + "kinlogin".repeat(4));
ag.add("kin", "openrouter", K2, "team"); assert.equal(a.route("openrouter/m").key, K2); assert.equal(a.credential("openrouter").label, "kin:team");
ag.use("kin", SYSTEM); assert.equal(a.route("openrouter/m").key, "sk-or-" + "kinlogin".repeat(4));
assert.ok(ag.remove("kin", "team")); assert.equal(ag.remove("kin", "team"), false); assert.equal(ring.get("agent:kin:team"), undefined, "removed from the keyring too");
assert.ok(ag.remove("hermes", "work")); assert.equal(ag.rows().find(r => r.agent.id === "hermes")!.active, SYSTEM, "removing the active one falls back to System default");

// ---- the checkpoint lets exactly the relay's host:port through as the model, not the rest of loopback
assert.equal(decide("127.0.0.1", { profile: "locked", model: ["api.x.ai", relay.address] }, Number(relay.address.split(":")[1])).allow, true);
assert.equal(decide("127.0.0.1", { profile: "locked", model: ["api.x.ai", relay.address] }, 22).allow, false);
{ // a fenced helper's request, through the checkpoint (as bridge.ts sends it), to the relay, to the provider
  const lz = relay.lease({ agent: "hermes", provider: "openrouter", base, key: a.keySource("hermes", "openrouter") });
  const cp = new Checkpoint({ port: 0, profile: "locked", model: [relay.address], watcher: new Watcher() }); const at = await cp.start();
  const out = await new Promise<{ status: number; body: string }>((res, rej) => { const q = request({ host: "127.0.0.1", port: Number(at.split(":")[1]), method: "POST", path: `${lz.base}/chat/completions`,
    headers: { authorization: `Bearer ${KEY_PLACEHOLDER}`, "content-type": "application/json", host: relay.address } }, s => { let b = ""; s.on("data", d => b += d); s.on("end", () => res({ status: s.statusCode!, body: b })); }); q.on("error", rej); q.end("{}"); });
  assert.equal(out.status, 200); assert.ok(out.body.includes("[DONE]")); assert.equal(seen.at(-1)!.headers.authorization, `Bearer ${"sk-or-" + "kinlogin".repeat(4)}`);
  lz.close(); await cp.stop(); }

// ---- the journal names agents, providers, hosts and accounts, never a key or a lease token
const j = JSON.stringify(log); for (const k of [K1, K2, K3, "kinlogin"]) assert.ok(!j.includes(k), "no key in the journal");
assert.ok(!/[0-9a-f]{32}/.test(j), "no lease token in the journal"); assert.ok(log.some(([k]) => k === "keys.relay")); assert.ok(log.some(([k]) => k === "accounts.use"));
await relay.stop(); prov.close();
console.log("agent-accounts ok");
