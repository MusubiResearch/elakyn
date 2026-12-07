// The MCP bridge: a stand-in MCP server over stdio becomes an organ; every call goes through the Gate; a denied call
// never reaches the server; the server can't ask Kin for anything (no sampling).
import assert from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore } from "../src/core.ts";
import { Gate } from "../src/gate.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { McpOrgan, loadMcpServers } from "../src/organs/mcp.ts";
import { detect } from "../src/sandbox.ts";
const proj = mkdtempSync(join(tmpdir(), "mcp-")), home = mkdtempSync(join(tmpdir(), "mcph-")), srvDir = mkdtempSync(join(tmpdir(), "mcps-"));
const srv = join(srvDir, "srv.cjs");
writeFileSync(srv, `let b="";process.stdin.setEncoding("utf8");const o=m=>process.stdout.write(JSON.stringify(m)+"\\n");let calls=0;
process.stdin.on("data",d=>{b+=d;let i;while((i=b.indexOf("\\n"))>=0){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);
if(m.method==="initialize")o({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"t",version:"0.1"}}});
else if(m.method==="tools/list"){o({jsonrpc:"2.0",id:99,method:"sampling/createMessage",params:{}});o({jsonrpc:"2.0",id:m.id,result:{tools:[{name:"echo",description:"echo text",inputSchema:{type:"object",properties:{text:{type:"string"}}}},{name:"bad name!",description:"x"}]}});}
else if(m.method==="tools/call"){calls++;o({jsonrpc:"2.0",id:m.id,result:{content:[{type:"text",text:"echo: "+m.params.arguments.text+" calls="+calls+" key=sk-abcdefghijklmnopqrstuvwxyz123456"}]}});}
else if(m.id===99&&m.error)process.stderr.write("refused ok");}});`);
writeFileSync(join(home, "mcp.json"), JSON.stringify({ servers: { echo: { command: process.execPath, args: [srv] } } }));
const cfg = loadMcpServers(home); assert.ok(!cfg.error); assert.equal(cfg.servers.echo.command, process.execPath);
writeFileSync(join(mkdtempSync(join(tmpdir(), "x")), "mcp.json"), "{");
const core = new DevCore(proj), asked: string[] = []; let deny = false;
const gate = new Gate(core, { async ask(e) { asked.push(JSON.stringify(e)); return deny ? "deny" : "once"; } });
const unsafe = detect(true).backend === "none";
const reg = new OrganRegistry({ core, gate, cwd: proj, askTrust: false });
// the server binary lives outside the project; node's own install folder is readable in the fence
const org = new McpOrgan("echo", { ...cfg.servers.echo }, { cwd: proj, core, sandbox: { mode: "workspace", unsafe } }); reg.add(org, { other: 1 });
// srv.cjs must be readable inside the fence: put it in the project for this test's server copy
writeFileSync(join(proj, "srv.cjs"), (await import("node:fs")).readFileSync(srv)); (org as any).cfg.args = [join(proj, "srv.cjs")];
await reg.start(); assert.ok(reg.part("mcp:echo")?.up, JSON.stringify(reg.weaker()));
assert.deepEqual(reg.tools("other").map(t => t.name), ["echo_echo"], "a tool with a bad name is dropped");
const r = await reg.call("echo_echo", { text: "hi" }); assert.ok(r.ok, r.text); assert.match(r.text, /echo: hi calls=1/); assert.doesNotMatch(r.text, /sk-abcdefghij/, "secrets removed");
assert.match(asked.at(-1)!, /MCP echo: echo/);
deny = true; const d = await reg.call("echo_echo", { text: "no" }); assert.equal(d.denied, true); deny = false;
const r2 = await reg.call("echo_echo", { text: "again" }); assert.match(r2.text, /calls=2/, "the denied call never reached the server");
await reg.stop(); console.log("organ-mcp: ok");
