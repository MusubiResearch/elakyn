// Runs inside the helper's sandbox, where there's no network: opens 127.0.0.1:<port> and carries each connection
// through the checkpoint's socket, then starts the helper with its proxy pointed there. The code is in organs/pipes.ts,
// so a release binary runs the same thing as `elakyn __bridge`.
//   node --experimental-strip-types bridge.ts <socket> <port> -- <bin> [args...]
import { runBridge } from "./organs/pipes.ts";
runBridge(process.argv.slice(2));
