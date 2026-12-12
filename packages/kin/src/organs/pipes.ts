// The two small programs Kin runs inside a fence, as functions, so the same code runs from source (node relay.ts …) and
// from a release binary (elakyn __relay …), where there are no .ts files on disk to start.
//   relay:  listen on a Unix socket Kin and the fence share, pipe each connection to an organ's loopback port, run the organ
//   bridge: listen on 127.0.0.1:<port> inside a no-network fence, carry each connection to Kin's checkpoint socket, run the helper
import { connect, createServer } from "node:net";
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname } from "node:path";

export function runRelay(argv: string[]) {
  const [sock, port, sep, ...cmd] = argv;
  if (!sock || !port || sep !== "--" || !cmd.length) { console.error("usage: relay <socket> <port> -- <command...>"); process.exit(2); }
  try { rmSync(sock); } catch {}
  const child = spawn(cmd[0], cmd.slice(1), { stdio: ["ignore", "inherit", "inherit"] });
  const srv = createServer(c => { const up = connect(Number(port), "127.0.0.1"); c.pipe(up).pipe(c); const end = () => { c.destroy(); up.destroy(); }; c.on("error", end); up.on("error", end); });
  srv.listen(sock);
  const stop = () => { srv.close(); child.kill("SIGTERM"); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop); process.stdin.on?.("end", stop);
  child.on("exit", code => { srv.close(); try { rmSync(sock); } catch {} process.exit(code ?? 0); });
  child.on("error", e => { console.error(`relay: ${e.message}`); process.exit(127); });
}

export function runBridge(argv: string[]) {
  const [sock, port, sep, bin, ...args] = argv;
  if (!sock || !port || sep !== "--" || !bin) { console.error("usage: bridge <socket> <port> -- <bin> [args]"); process.exit(2); }
  const srv = createServer(c => { const u = connect(sock); c.pipe(u); u.pipe(c); const end = () => { c.destroy(); u.destroy(); }; c.on("error", end); u.on("error", end); });
  srv.listen(Number(port), "127.0.0.1", () => {
    const p = `http://127.0.0.1:${port}`;
    const child = spawn(bin, args, { stdio: "inherit", env: { ...process.env, HTTP_PROXY: p, HTTPS_PROXY: p, http_proxy: p, https_proxy: p, ALL_PROXY: p, NO_PROXY: "", no_proxy: "" } });
    child.on("exit", (code, sig) => { srv.close(); process.exit(code ?? (sig ? 1 : 0)); });
    child.on("error", e => { console.error(`bridge: ${e.message}`); process.exit(127); });
    for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => child.kill(s));
  });
}

/** A loopback port no one is using, for one helper's bridge. The OS picks it (bind to port 0), and Kin hands the real
 *  number to the bridge and to that helper's fence. On macOS Seatbelt shares the host's loopback, so two helpers on one
 *  fixed port (18118, 18119 before) would clash; each now gets its own, and its Seatbelt rule names only that one. A port
 *  handed out is held back from the next callers in this process until release(), so two helpers starting together
 *  can't be given the same one before either binds it. */
const held = new Set<number>();
export async function freeLoopbackPort(): Promise<{ port: number; release(): void }> {
  for (let tries = 0; tries < 20; tries++) {
    const port = await new Promise<number>((res, rej) => { const s = createServer(); s.once("error", rej);
      s.listen(0, "127.0.0.1", () => { const a = s.address(); const n = typeof a === "object" && a ? a.port : 0; s.close(() => res(n)); }); });
    if (port > 0 && !held.has(port)) { held.add(port); let done = false; return { port, release: () => { if (!done) { done = true; held.delete(port); } } }; }
  }
  throw new Error("no free loopback port for the helper's bridge");
}

/** How to start relay.ts or bridge.ts inside a fence. From source: node (or bun) runs the script. From a release binary,
 *  where the script isn't on disk: the binary runs itself with __relay or __bridge. readable: folders the fence must let
 *  it read. runtime: the program to use for a script (default: the one running Kin). */
export function pipeCommand(kind: "relay" | "bridge", script: string, args: string[], runtime = process.execPath): { bin: string; args: string[]; readable: string[] } {
  if (existsSync(script)) return { bin: runtime, args: ["--experimental-strip-types", "--no-warnings", script, ...args], readable: [dirname(script), dirname(runtime)] };
  return { bin: process.execPath, args: [`__${kind}`, ...args], readable: [dirname(process.execPath)] };
}
