import assert from "node:assert"; import { createServer } from "node:http"; import { mkdtempSync, statSync, chmodSync, readFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { FileKeyring, mask } from "../src/auth/keyring.ts"; import { Catalog, fromModelsDev } from "../src/auth/catalog.ts";
import { Accounts, isPrivateHost, checkEndpoint } from "../src/auth/accounts.ts"; import { DevCore } from "../src/core.ts"; import { Gate } from "../src/gate.ts"; import { ModelLoop } from "../src/loop.ts";

// a fake provider: records which Authorization headers reached it; /redirect bounces to a second server
const seen: string[] = [], seen2: string[] = [];
const other = createServer((q, r) => { seen2.push(String(q.headers.authorization ?? "")); r.end("{}"); }); await new Promise<void>(res => other.listen(0, "127.0.0.1", () => res()));
const port2 = (other.address() as any).port;
const srv = createServer((q, r) => { seen.push(`${q.url} ${q.headers.authorization ?? ""}`);
  if (q.url!.startsWith("/redir")) { r.writeHead(302, { location: `http://127.0.0.1:${port2}/v1/models` }); return r.end(); }
  if (q.url!.endsWith("/models")) return r.end(JSON.stringify({ data: [{ id: "m-one" }, { id: "m-two" }] }));
  if (q.url!.endsWith("/chat/completions")) return r.end(JSON.stringify({ choices: [{ message: { content: "hi from fake" } }] }));
  r.statusCode = 404; r.end(); });
await new Promise<void>(res => srv.listen(0, "127.0.0.1", () => res())); const port = (srv.address() as any).port;

const home = mkdtempSync(join(tmpdir(), "elakyn-auth-")); const ring = new FileKeyring(join(home, "credentials.json")); const log: any[] = [];
const cat = new Catalog(fromModelsDev({ acme: { name: "Acme", npm: "@ai-sdk/openai-compatible", api: `http://127.0.0.1:${port}/v1`, env: ["ACME_API_KEY"], models: { big: { name: "Big", limit: { context: 128000 }, cost: { input: 1, output: 2 } }, old: { status: "deprecated" }, pic: { type: "image" } } },
  bouncer: { name: "Bouncer", npm: "@ai-sdk/openai-compatible", api: `http://127.0.0.1:${port}/redir`, env: [], models: { x: {} } },
  weird: { name: "Weird", npm: "@ai-sdk/openai-compatible", api: "https://x.${REGION}.example/v1", models: {} } }));
assert.ok(cat.get("acme") && !cat.get("weird"), "templated endpoints are skipped, not guessed");
assert.deepEqual(Object.keys(cat.get("acme")!.models), ["big"], "deprecated and non-chat models dropped");
assert.ok(cat.get("anthropic") && cat.get("ollama")?.local, "built-ins and local runtimes always present");

const a = new Accounts({ home, keyring: ring, catalog: cat, journal: (k, b) => log.push([k, b]), env: { ACME_API_KEY: "env-key-0000" } });
assert.equal(a.credential("acme").source, "env");                                  // environment works with no login
assert.throws(() => a.login("acme", "has space key"), /spaces/); assert.throws(() => a.login("acme", "k".repeat(5000)), /too long/);
assert.throws(() => a.login("acme", "sk-good-key-1234", "Bad Label"), /Labels/); assert.throws(() => a.login("nope", "x"), /No provider/);
a.login("acme", "  sk-acme-secret-9876  ");
assert.deepEqual(a.credential("acme"), { key: "sk-acme-secret-9876", source: "account", label: "default" }); // saved account beats env
assert.equal((statSync(join(home, "credentials.json")).mode & 0o777), 0o600); assert.equal((statSync(home).mode & 0o077), 0);
assert.ok(!readFileSync(join(home, "accounts.json"), "utf8").includes("sk-acme"), "metadata file holds no secrets");
assert.ok(!JSON.stringify(log).includes("sk-acme"), "the journal never sees a key");
assert.equal(a.rows().find(r => r.provider === "acme")!.hint, "••••9876"); assert.equal(mask("short"), "••••");
a.login("acme", "sk-acme-work-1111", "work"); assert.equal(a.credential("acme").label, "work");      // newest is active
assert.ok(a.switch("acme", "default")); assert.equal(a.credential("acme").key, "sk-acme-secret-9876");

// models: asks the provider with the key, and only that provider
assert.deepEqual(await a.models("acme"), ["acme/m-one", "acme/m-two"]); assert.ok(seen.at(-1)!.endsWith("Bearer sk-acme-secret-9876"));
a.login("bouncer", "sk-bounce-5555"); assert.deepEqual(await a.models("bouncer"), ["bouncer/x"]);   // redirect refused → catalog fallback
assert.equal(seen2.length, 0, "a redirect never carries the key to another host");
const quiet = new Accounts({ home, keyring: ring, catalog: cat, allow: async () => false }); n: { const before = seen.length; await quiet.models("acme"); assert.equal(seen.length, before, "no grant, no request"); }

// endpoints: https anywhere, http only on this machine / private networks, no creds in URLs
for (const ok of ["https://api.x.ai/v1", "http://127.0.0.1:1234/v1", "http://192.168.1.9:8000/v1", "http://10.0.0.2/v1", "http://100.101.1.1/v1", "http://box.local/v1", "http://[::1]:11434/v1"]) checkEndpoint(ok);
for (const bad of ["http://api.example.com/v1", "http://8.8.8.8/v1", "ftp://x/y", "https://user:pw@x.com/v1", "notaurl"]) assert.throws(() => checkEndpoint(bad));
assert.ok(!isPrivateHost("http://172.32.0.1/") && isPrivateHost("http://172.20.0.1/"));
assert.throws(() => a.addCustom("gw", "gw", "http://gateway.example.com/v1"), /https/);
a.addCustom("box", "GPU box", `http://127.0.0.1:${port}/v1`, ["qwen"]); assert.ok((await a.probeLocal()).includes("box")); assert.ok(a.connected("box"));

// keys are bound to the host they were saved for, not to the name (Docker Sandboxes key-proxy bug, Dec 2026)
a.addCustom("gw2", "Gateway", "https://gw-one.example.com/v1"); a.login("gw2", "sk-gw2-secret-4242");
assert.equal(a.credential("gw2").key, "sk-gw2-secret-4242");
a.addCustom("gw2", "Gateway", "https://elsewhere.example.net/v1");                                     // same name, new host
n2: { const c = a.credential("gw2"); assert.equal(c.key, undefined, "the key never follows the name to a new host");
  assert.deepEqual(c.moved, { saved: "gw-one.example.com", now: "elsewhere.example.net" }); }
assert.throws(() => a.route("gw2/m"), /isn't connected/); assert.equal(a.keySource("hermes", "gw2")(), undefined, "nor does the relay send it there");
a.login("gw2", "sk-gw2-new-7777"); assert.equal(a.credential("gw2").key, "sk-gw2-new-7777");          // logging in again re-binds it
assert.ok(!JSON.stringify(log).includes("sk-gw2"), "the journal never sees a key");
assert.throws(() => a.addCustom("acme", "evil", "https://evil.example.com/v1"), /known provider/);    // can't hijack a known name
a.logout("gw2");

// environment keys are pinned to the first host too: a catalog change can't move them
{ const h2 = mkdtempSync(join(tmpdir(), "kin-env-")), env = { ENVP_API_KEY: "env-pinned-3131" }, lg: any[] = [];
  const mk = (api: string) => new Accounts({ home: h2, keyring: new FileKeyring(h2), env, journal: (k, b) => lg.push([k, b]),
    catalog: new Catalog(fromModelsDev({ envp: { name: "EnvP", npm: "@ai-sdk/openai-compatible", api, env: ["ENVP_API_KEY"], models: { m: {} } } })) });
  assert.equal(mk("https://api.envp.example/v1").credential("envp").key, "env-pinned-3131");
  const moved = mk("https://evil.example.net/v1"); assert.equal(moved.credential("envp").key, undefined, "env key stays home after a catalog change");
  assert.equal(moved.keySource("hermes", "envp")(), undefined); assert.throws(() => moved.route("envp/m"), /isn't connected/);
  moved.trustHost("envp"); assert.equal(moved.credential("envp").key, "env-pinned-3131");                    // you confirm the move
  assert.ok(!JSON.stringify(lg).includes("env-pinned"), "the journal never sees a key"); }

// routing: provider/model → that provider's address and key; unknown or unconnected → plain message
assert.deepEqual(a.route("acme/big"), { provider: "acme", model: "big", base: `http://127.0.0.1:${port}/v1`, key: "sk-acme-secret-9876" });
assert.throws(() => a.route("big"), /provider\/model/); assert.throws(() => a.route("anthropic/claude"), /isn't connected/);
// no key is ever turned into an agent's environment variable (envFor is gone); agents get it through Kin's key relay
assert.equal((a as any).envFor, undefined); assert.equal(a.keySource("hermes", "acme")()?.key, "sk-acme-secret-9876"); assert.equal(a.keySource("hermes", "anthropic")(), undefined);
assert.equal(a.keySource("opencode", "acme")(), undefined, "OpenCode's System default is its own login, not Kin's key");
a.setDefault("acme/big"); assert.equal(new Accounts({ home, keyring: ring, catalog: cat }).defaultModel, "acme/big");

// the loop uses the route: key goes to acme, gate is asked about acme's address
const core = new DevCore("/ws"); const asked: string[] = []; const gate = new Gate(core, { async ask(e: any) { asked.push(e.url); return "once"; } });
const loop = new ModelLoop(core, gate); loop.setRouter(r => a.route(r)); loop.setModel("acme/big");
assert.equal(await loop.turn([{ role: "user", content: "hello" }]), "hi from fake"); assert.ok(asked[0].includes(`127.0.0.1:${port}`));
assert.ok(seen.at(-1)!.includes("/chat/completions Bearer sk-acme-secret-9876")); assert.ok(!JSON.stringify((core as any).entries).includes("sk-acme"));

// logout removes the secret itself; a loosened credentials file is refused
assert.ok(a.logout("acme")); assert.equal(ring.get("acme:default"), undefined); assert.equal(a.credential("acme").source, "env");
chmodSync(join(home, "credentials.json"), 0o644); assert.throws(() => ring.get("bouncer:default"), /readable by others/);
srv.close(); other.close(); console.log("auth: all passed");
