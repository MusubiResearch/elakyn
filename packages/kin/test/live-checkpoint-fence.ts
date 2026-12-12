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

// two fenced helpers at once, each with the loopback port the OS picked for it: both reach their model through their own
// bridge, and neither can reach the other's (on Seatbelt each profile names only its own port; bwrap has its own loopback)
{ const { freeLoopbackPort } = await import("../src/organs/pipes.ts");
  const ports = await Promise.all([freeLoopbackPort(), freeLoopbackPort()]); assert.notEqual(ports[0].port, ports[1].port);
  const cps = await Promise.all([0, 1].map(i => openCheckpoint({ home, job: `live pair ${i}`, profile: "locked", model: ["127.0.0.1"] })));
  const kid = (other: number) => `const http=require("node:http"),net=require("node:net");const u=new URL(process.env.HTTP_PROXY);
const g=t=>new Promise(r=>{http.get({host:u.hostname,port:u.port,path:t,headers:{Host:new URL(t).host}},s=>{let b="";s.on("data",d=>b+=d);s.on("end",()=>r(s.statusCode+" "+b))}).on("error",e=>r("err "+e.code))});
const peer=()=>new Promise(r=>{const s=net.connect(${other},"127.0.0.1",()=>{s.destroy();r("peer: connected")});s.on("error",e=>r("peer: "+e.code))});
(async()=>{await new Promise(r=>setTimeout(r,500));console.log(await g("http://127.0.0.1:${port}/pair"));console.log(await peer())})();`;
  const run = (i: number) => { const mine = ports[i].port, other = ports[1 - i].port;
    const w2 = wrap(process.execPath, ["--experimental-strip-types", "--no-warnings", bridge, cps[i].socket, String(mine), "--", process.execPath, "-e", kid(other)],
      { mode: "workspace", workspace: ws, network: false, loopback: mine, state: [dirname(cps[i].socket)], readable: [dirname(bridge), dirname(process.execPath)] });
    return new Promise<string>(res => { const p = spawn(w2.bin, w2.args, { cwd: ws, env: { PATH: process.env.PATH!, ...w2.env } }); let t = ""; p.stdout.on("data", d => t += d); p.stderr.on("data", d => t += d); p.on("exit", () => res(t)); }); };
  const outs = await Promise.all([run(0), run(1)]); console.log(outs.map(o => o.trim()).join("\n"));
  for (const o of outs) { assert.match(o, /^200 model says hi \/pair$/m, "each helper reaches its model through its own bridge, at the same time");
    assert.match(o, /^peer: E(CONNREFUSED|NETUNREACH|PERM|ACCES)/m, "a helper can't reach another helper's bridge port"); }
  for (const c of cps) await c.close(); for (const p of ports) p.release(); }

await j.close(); up.close(); assert.ok(j.watcher.verify());
console.log(`live-checkpoint-fence: ok (${backend})`);
