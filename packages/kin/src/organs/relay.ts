// Runs inside the fence, next to an organ that serves HTTP on a loopback port (OpenCode's `opencode serve`). The fence
// has no network, so Kin can't reach that port from outside. This relay listens on a Unix socket in a folder Kin and
// the fence share and pipes each connection to the port. Kin is the only one who can reach the organ, and the organ
// still has no way out. The code is in pipes.ts, so a release binary runs the same thing as `elakyn __relay`.
//   node relay.ts <socket> <port> -- <organ command...>
import { runRelay } from "./pipes.ts";
runRelay(process.argv.slice(2));
