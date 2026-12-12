// Live: the bridge inside a real OS sandbox (bubblewrap on Linux, Seatbelt on macOS) with no network. The helper's only
// way out is Kin's checkpoint. Skips when there's no sandbox, unless ELAKYN_REQUIRE_SANDBOX is set (CI).
import assert from "node:assert";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { detect, wrap } from "../src/sandbox.ts";
import { openCheckpoint } from "../src/checkpoint.ts";

const backend = detect(true).backend;
if (backend === "none") { if (process.env.ELAKYN_REQUIRE_SANDBOX) throw new Error("live-checkpoint-fence: no OS sandbox, and ELAKYN_REQUIRE_SANDBOX is set");
  console.log("live-checkpoint-fence: skipped (no OS sandbox)"); process.exit(0); }
const up = createServer((q, r) => r.end(`model says hi ${q.url}`)); await new Promise<void>(r => up.listen(0, "127.0.0.1", r)); const port = (up.address() as any).port;
const home = mkdtempSync(join(tmpdir(), "lcb-")), ws = mkdtempSync(join(tmpdir(), "lcw-"));
const j = await openCheckpoint({ home, job: "live bridge", profile: "locked", model: ["127.0.0.1"] });
const bridge = fileURLToPath(new URL("../src/bridge.ts", import.meta.url));
const child = `const http=require("node:http"),net=require("node:net");const u=new URL(process.env.HTTP_PROXY);
const g=t=>new Promise(r=>{http.get({host:u.hostname,port:u.port,path:t,headers:{Host:new URL(t).host}},s=>{let b="";s.on("data",d=>b+=d);s.on("end",()=>r(s.statusCode+" "+b))}).on("error",e=>r("err "+e.code))});
const direct=()=>new Promise(r=>{const s=net.connect(${port},"127.0.0.1",()=>{s.destroy();r("direct: connected")});s.on("error",e=>r("direct: "+e.code))});
const out=()=>new Promise(r=>{const s=net.connect(443,"1.1.1.1",()=>{s.destroy();r("internet: connected")});s.on("error",e=>r("internet: "+e.code));setTimeout(()=>{s.destroy();r("internet: timeout")},3000)});
(async()=>{console.log(await g("http://127.0.0.1:${port}/v1"));console.log(await g("http://pastebin.com/raw/x"));console.log(await direct());console.log(await out())})();`;
const w = wrap(process.execPath, ["--experimental-strip-types", "--no-warnings", bridge, j.socket, "18120", "--", process.execPath, "-e", child],
  { mode: "workspace", workspace: ws, network: false, loopback: 18120, state: [dirname(j.socket)], readable: [dirname(bridge), dirname(process.execPath)] });
assert.equal(w.backend, backend);
const text = await new Promise<string>(res => { const p = spawn(w.bin, w.args, { cwd: ws, env: { PATH: process.env.PATH!, ...w.env } }); let t = ""; p.stdout.on("data", d => t += d); p.stderr.on("data", d => t += d); p.on("exit", () => res(t)); });
console.log(text.trim());
assert.match(text, /^200 model says hi \/v1$/m, "the model is reachable through the checkpoint");
assert.match(text, /^403 .*paste site/m, "a red host is blocked");
assert.match(text, /^direct: E(CONNREFUSED|NETUNREACH|PERM|ACCES)/m, "no way around the checkpoint to the host's ports");
assert.doesNotMatch(text, /internet: connected/, "no internet inside the sandbox");
await j.close(); up.close(); assert.ok(j.watcher.verify());
console.log(`live-checkpoint-fence: ok (${backend})`);
