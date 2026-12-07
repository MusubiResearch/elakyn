// Runs inside the helper's sandbox, where there's no network: opens 127.0.0.1:<port> and carries each connection
// through the checkpoint's socket, then starts the helper with its proxy pointed there.
//   node --experimental-strip-types bridge.ts <socket> <port> -- <bin> [args...]
import { connect, createServer } from "node:net";
import { spawn } from "node:child_process";
const [sock, port, sep, bin, ...args] = process.argv.slice(2);
if (!sock || !port || sep !== "--" || !bin) { console.error("usage: bridge.ts <socket> <port> -- <bin> [args]"); process.exit(2); }
const srv = createServer(c => { const u = connect(sock); c.pipe(u); u.pipe(c); const end = () => { c.destroy(); u.destroy(); }; c.on("error", end); u.on("error", end); });
srv.listen(Number(port), "127.0.0.1", () => {
  const p = `http://127.0.0.1:${port}`;
  const child = spawn(bin, args, { stdio: "inherit", env: { ...process.env, HTTP_PROXY: p, HTTPS_PROXY: p, http_proxy: p, https_proxy: p, ALL_PROXY: p, NO_PROXY: "", no_proxy: "" } });
  child.on("exit", (code, sig) => { srv.close(); process.exit(code ?? (sig ? 1 : 0)); });
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => child.kill(s));
});
