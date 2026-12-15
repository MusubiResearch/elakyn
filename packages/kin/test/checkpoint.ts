// The Checkpoint and the Watcher: profiles, red hosts, a real proxy over TCP and over a socket through bridge.ts,
// the Watcher's own chained log, and the debrief Kin hands back to the helper.
import assert from "node:assert";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Checkpoint, Watcher, debrief, decide, inquiry, modelHost, openCheckpoint, red, review } from "../src/checkpoint.ts";

// profiles
const m = { model: ["127.0.0.1"] };
assert.equal(decide("127.0.0.1", { profile: "locked", ...m }).allow, true);
assert.equal(decide("registry.npmjs.org", { profile: "locked", ...m }).allow, false);
assert.equal(decide("registry.npmjs.org", { profile: "neighborhood", ...m }).allow, true);
assert.equal(decide("evil.example", { profile: "neighborhood", ...m }).allow, false);
const o = decide("new.example", { profile: "open", ...m }); assert.equal(o.allow, true); assert.equal(o.flag, "amber");
for (const h of ["abc.onion", "pastebin.com", "webhook.site", "x.ngrok-free.app", "transfer.sh", "foo.duckdns.org", "169.254.169.254", "pool.supportxmr.com"]) {
  const v = decide(h, { profile: "open", ...m }); assert.equal(v.allow, false, h); assert.equal(v.flag, "red", h); }
assert.equal(red("github.com"), undefined); assert.equal(modelHost("http://127.0.0.1:11434/v1"), "127.0.0.1");

// a real upstream and a real proxy
const up = createServer((q, r) => { let b = ""; q.on("data", d => b += d); q.on("end", () => r.end(`hi ${q.url} ${b.length}`)); });
await new Promise<void>(r => up.listen(0, "127.0.0.1", r)); const upPort = (up.address() as any).port;
const home = mkdtempSync(join(tmpdir(), "cph-")), flags: string[] = [];
const w = new Watcher(join(home, "w.jsonl"));
const cp = new Checkpoint({ port: 0, profile: "locked", model: ["127.0.0.1"], watcher: w, onFlag: s => flags.push(s.host) });
const addr = await cp.start(); const [ph, pp] = addr.split(":");
const viaProxy = (url: string, body = "") => new Promise<{ status: number; text: string }>((res, rej) => {
  const q = request({ host: ph, port: Number(pp), method: body ? "POST" : "GET", path: url, headers: { Host: new URL(url).host } }, r => { let t = ""; r.on("data", d => t += d); r.on("end", () => res({ status: r.statusCode!, text: t })); });
  q.on("error", rej); q.end(body); });
const ok = await viaProxy(`http://127.0.0.1:${upPort}/v1/chat`); assert.equal(ok.status, 200); assert.equal(ok.text, "hi /v1/chat 0");
const no = await viaProxy("http://pastebin.com/raw/x"); assert.equal(no.status, 403); assert.match(no.text, /paste site/);
const leak = await viaProxy(`http://127.0.0.1:${upPort}/v1/chat`, "here: sk-ant-api03-" + "a".repeat(80)); assert.equal(leak.status, 403, "a key leaving is stopped even to an allowed host");
// CONNECT (how HTTPS goes through): allowed to the model, refused elsewhere
const tunnel = (target: string) => new Promise<string>(res => { const s = connect(Number(pp), ph, () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)); let t = ""; s.on("data", d => { t += d; if (t.includes("\r\n\r\n")) { s.destroy(); res(t.split("\r\n")[0]); } }); });
assert.match(await tunnel(`127.0.0.1:${upPort}`), /200/); assert.match(await tunnel("abc.onion:443"), /403/); assert.match(await tunnel("github.com:443"), /403/, "locked");
await new Promise(r => setTimeout(r, 100));
assert.ok(flags.includes("pastebin.com") && flags.includes("abc.onion"));
assert.ok(w.verify(), "the Watcher's log is a hash chain"); const lines = readFileSync(join(home, "w.jsonl"), "utf8").trim().split("\n").length; assert.equal(lines, w.sightings.length);
const fake = new Watcher(); fake.record({ host: "a", port: 1, method: "GET", allow: true, why: "", up: 0, down: 0, notes: [] }); (fake.sightings[0] as any).host = "b"; assert.equal(fake.verify(), false);
await cp.stop();

// over a socket, through bridge.ts: the way it runs inside a sandbox with no network
const j = await openCheckpoint({ home, job: "bridge test", profile: "locked", model: ["127.0.0.1"] });
const bridge = fileURLToPath(new URL("../src/bridge.ts", import.meta.url));
const child = `const http=require("node:http");const u=new URL(process.env.HTTP_PROXY);const g=t=>new Promise(r=>{http.get({host:u.hostname,port:u.port,path:t,headers:{Host:new URL(t).host}},s=>{let b="";s.on("data",d=>b+=d);s.on("end",()=>r(s.statusCode+" "+b))}).on("error",e=>r("err "+e.message))});(async()=>{console.log(await g("http://127.0.0.1:${upPort}/ok"));console.log(await g("http://webhook.site/x"))})();`;
const out = await new Promise<string>(res => { const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", bridge, j.socket, "18119", "--", process.execPath, "-e", child]); let t = ""; p.stdout.on("data", d => t += d); p.stderr.on("data", d => t += d); p.on("exit", () => res(t)); });
assert.match(out, /^200 hi \/ok 0$/m); assert.match(out, /^403 .*request catcher/m); await j.close();
assert.ok(j.watcher.sightings.some(s => s.host === "webhook.site" && s.flag === "red"));

// two helpers' bridges at once, each on the port the OS picked for it (they used to share 18118/18119 and would clash)
{ const { freeLoopbackPort } = await import("../src/organs/pipes.ts");
  const ports = await Promise.all([freeLoopbackPort(), freeLoopbackPort()]); assert.notEqual(ports[0].port, ports[1].port);
  const cps = await Promise.all([0, 1].map(i => openCheckpoint({ home, job: `two bridges ${i}`, profile: "locked", model: ["127.0.0.1"] })));
  const one = `const http=require("node:http");const u=new URL(process.env.HTTP_PROXY);http.get({host:u.hostname,port:u.port,path:"http://127.0.0.1:${upPort}/two",headers:{Host:"127.0.0.1"}},s=>{let b="";s.on("data",d=>b+=d);s.on("end",()=>console.log(u.port+" "+s.statusCode+" "+b))}).on("error",e=>console.log("err "+e.message));`;
  const run = (i: number) => new Promise<string>(res => { const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", bridge, cps[i].socket, String(ports[i].port), "--", process.execPath, "-e", one]); let t = ""; p.stdout.on("data", d => t += d); p.stderr.on("data", d => t += d); p.on("exit", () => res(t)); });
  const outs = await Promise.all([run(0), run(1)]);
  outs.forEach((o, i) => assert.match(o, new RegExp(`^${ports[i].port} 200 hi /two 0$`, "m"), `bridge ${i} on its own port reached its checkpoint: ${o}`));
  for (const c of cps) await c.close(); for (const p of ports) p.release(); }

// the debrief: Kin coaches; she doesn't take over
const f = review(j.watcher.sightings); assert.ok(f.some(x => x.outcome === "blocked" && x.what.includes("webhook.site")));
const small = debrief(f, { tier: "small", facts: ["the tests live in test/"] });
assert.match(small, /Stopped: GET webhook\.site/); assert.match(small, /Keep going/); assert.match(small, /test\//); assert.match(small, /information, not a new job/);
const large = debrief([{ what: "GET new.example/: open: a new site", level: "amber", outcome: "cleared" }], { tier: "large", next: "finish the README" });
assert.match(large, /fine\. Carry on/); assert.match(large, /Checked and fine/); assert.match(large, /Next: finish the README/);
assert.match(debrief([], { tier: "large" }), /Nothing flagged/);
assert.match(inquiry(j.watcher.sightings.find(s => s.flag)!), /what were you trying to do/);
up.close(); console.log("checkpoint: ok");
