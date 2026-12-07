// The Hermes helper's config: Kin's model, never a key in the file, no shell, every side job on the same model.
import assert from "node:assert";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { hermesHelper, hermesHelperConfig, HERMES_AUX } from "../src/spools/hermes.ts";

const local = hermesHelperConfig({ provider: "ollama", model: "ollama/qwen3:14b", base: "http://localhost:11434/v1" });
assert.match(local, /default: "qwen3:14b"/); assert.match(local, /base_url: "http:\/\/localhost:11434\/v1"/);
assert.match(local, /ollama_num_ctx: 65536/); assert.match(local, /deny:\n    - "\*"/, "no shell: every command is denied");
assert.equal((local.match(/provider: main/g) ?? []).length, HERMES_AUX.length, "every side job uses Kin's model");
const cloud = hermesHelperConfig({ provider: "openrouter", model: "openrouter/qwen/qwen3-coder", base: "https://openrouter.ai/api/v1", key: "sk-secret-123" });
assert.match(cloud, /default: "qwen\/qwen3-coder"/); assert.ok(!cloud.includes("ollama_num_ctx")); assert.ok(!cloud.includes("sk-secret"), "the key never enters the file");
const home = mkdtempSync(join(tmpdir(), "hh-"));
const s = hermesHelper({ route: { provider: "openrouter", model: "openrouter/x", base: "https://openrouter.ai/api/v1", key: "sk-secret-123" }, home, cwd: tmpdir(), core: new DevCore("/ws"), bin: process.execPath });
assert.equal(s.id, "hermes"); assert.equal(statSync(join(home, "config.yaml")).mode & 0o777, 0o600); assert.ok(!readFileSync(join(home, "config.yaml"), "utf8").includes("sk-secret"));
console.log("hermes-helper: ok");
