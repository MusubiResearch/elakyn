// Runs inside the fence, next to an organ that serves HTTP on a loopback port (OpenCode's `opencode serve`). The fence
// has no network, so Kin can't reach that port from outside. This relay listens on a Unix socket in a folder Kin and
// the fence share and pipes each connection to the port. Kin is the only one who can reach the organ, and the organ
// still has no way out.
//   node relay.ts <socket> <port> -- <organ command...>
import { createServer, connect } from "node:net";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
const [sock, port, sep, ...cmd] = process.argv.slice(2);
if (!sock || !port || sep !== "--" || !cmd.length) { console.error("usage: relay.ts <socket> <port> -- <command...>"); process.exit(2); }
try { rmSync(sock); } catch {}
const child = spawn(cmd[0], cmd.slice(1), { stdio: ["ignore", "inherit", "inherit"] });
const srv = createServer(c => { const up = connect(Number(port), "127.0.0.1"); c.pipe(up).pipe(c); const end = () => { c.destroy(); up.destroy(); }; c.on("error", end); up.on("error", end); });
srv.listen(sock);
const stop = () => { srv.close(); child.kill("SIGTERM"); };
process.on("SIGTERM", stop); process.on("SIGINT", stop); process.stdin.on?.("end", stop);
child.on("exit", code => { srv.close(); try { rmSync(sock); } catch {} process.exit(code ?? 0); });
