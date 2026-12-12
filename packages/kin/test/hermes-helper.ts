// The Hermes helper's config: Kin's model, never a key in the file, no shell, every side job on the same model.
import assert from "node:assert";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { hermesHelper, hermesHelperConfig, HERMES_AUX } from "../src/spools/hermes.ts";
import { KeyRelay, KEY_PLACEHOLDER } from "../src/auth/keyrelay.ts";

const local = hermesHelperConfig({ provider: "ollama", model: "ollama/qwen3:14b", base: "http://localhost:11434/v1" }, "guarded", undefined, 65_536);
assert.match(local, /default: "qwen3:14b"/); assert.match(local, /base_url: "http:\/\/localhost:11434\/v1"/);
assert.match(local, /ollama_num_ctx: 65536/); assert.match(local, /deny:\n    - "\*"/, "no shell: every command is denied");
assert.equal((local.match(/provider: main/g) ?? []).length, HERMES_AUX.length, "every side job uses Kin's model");
const cloud = hermesHelperConfig({ provider: "openrouter", model: "openrouter/qwen/qwen3-coder", base: "https://openrouter.ai/api/v1", key: "sk-secret-123" });
assert.match(cloud, /default: "qwen\/qwen3-coder"/); assert.ok(!cloud.includes("ollama_num_ctx")); assert.ok(!cloud.includes("sk-secret"), "the key never enters the file");
const home = mkdtempSync(join(tmpdir(), "hh-"));
const keyed = { provider: "openrouter", model: "openrouter/x", base: "https://openrouter.ai/api/v1", key: "sk-secret-123" };
// a keyed model without a lease on Kin's key relay is refused: the key would have to go in Hermes's environment
assert.throws(() => hermesHelper({ route: keyed, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath }), /key relay/);
const relay = new KeyRelay(); await relay.start();
const lease = relay.lease({ agent: "hermes", provider: "openrouter", base: keyed.base, key: () => ({ key: keyed.key, host: "openrouter.ai", account: "system" }) });
const s = hermesHelper({ route: keyed, lease, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath });
assert.equal(s.id, "hermes"); assert.equal(statSync(join(home, "config.yaml")).mode & 0o777, 0o600);
const cfg = readFileSync(join(home, "config.yaml"), "utf8"); assert.ok(!cfg.includes("sk-secret"));
assert.ok(cfg.includes(`base_url: "${lease.base}"`), "Hermes talks to the relay"); assert.match(lease.base, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\/api\/v1$/);
const envOf = (sp: any) => JSON.stringify(sp.o?.env ?? {}); assert.ok(!envOf(s).includes("sk-secret"), "no key in its environment"); assert.ok(envOf(s).includes(KEY_PLACEHOLDER));
assert.throws(() => hermesHelper({ route: keyed, lease, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath, env: { SNEAKY: "sk-" + "or-" + "x".repeat(30) } }), /looks like a key/);
// a keyed Ollama behind the relay is still told its real window: Kin decides it's Ollama from the real address, not the relay's
{ const ol = { provider: "env", model: "qwen2.5:3b", base: "http://127.0.0.1:11434/v1", key: "k-" + "local" };
  const l2 = relay.lease({ agent: "hermes", provider: "env", base: ol.base, key: () => ({ key: ol.key, host: "127.0.0.1:11434", account: "system" }) });
  const h2 = mkdtempSync(join(tmpdir(), "hh-")); hermesHelper({ route: ol, lease: l2, context: 65_536, home: h2, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath });
  const c2 = readFileSync(join(h2, "config.yaml"), "utf8"); assert.ok(c2.includes(`base_url: "${l2.base}"`)); assert.match(c2, /ollama_num_ctx: 65536/); l2.close(); }
// a bare model (ELAKYN_BASE_URL) routes for helpers the way it does for Kin's own brain
{ const { ModelLoop } = await import("../src/loop.ts"); const { Gate } = await import("../src/gate.ts");
  const loop = new ModelLoop(new DevCore("/ws"), new Gate(new DevCore("/ws"), { async ask() { return "deny" as const; } }), () => [], "http://127.0.0.1:11434/v1", "qwen2.5:3b");
  assert.deepEqual({ ...loop.route("qwen2.5:3b"), key: undefined }, { provider: "env", model: "qwen2.5:3b", base: "http://127.0.0.1:11434/v1", key: undefined });
  loop.setRouter(ref => ({ provider: "acct", model: ref.split("/")[1], base: "https://x.example/v1" })); assert.equal(loop.route("acct/m").provider, "acct"); assert.equal(loop.route("bare").provider, "env"); }
lease.close(); await relay.stop();
console.log("hermes-helper: ok");
