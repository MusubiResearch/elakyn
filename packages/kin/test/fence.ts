// Fence-first: spools refuse to start unfenced unless you said so, and Kin says why in plain words.
import assert from "node:assert";
import { fenceFirst, FenceError, bubblewrapInstall, fenceFix, escapeTest } from "../src/fence.ts";
import { detect } from "../src/sandbox.ts";
import { DevCore } from "../src/core.ts"; import { Gate } from "../src/gate.ts"; import { AcpSpool } from "../src/spools/acp.ts";

const none = { backend: "none" as const, detail: "bubblewrap isn't installed (apt install bubblewrap)", platform: "linux" };
// no sandbox, default mode: refused, with the reason and both ways forward
{ const v = fenceFirst({ spool: "opencode", mode: "workspace", ...none });
  assert.equal(v.ok, false); assert.match(v.why, /won't start opencode without a fence/); assert.match(v.why, /Bubblewrap isn't installed/);
  assert.ok(!v.why.includes("(apt"), "the parenthetical moves to the fix"); assert.match(v.fix ?? "", /--unsafe/); assert.match(v.fix ?? "", /\/sandbox off/); }
// read-only is refused the same way; strict is refused even with --unsafe
assert.equal(fenceFirst({ spool: "x", mode: "read-only", ...none }).ok, false);
{ const v = fenceFirst({ spool: "x", mode: "strict", unsafe: true, ...none }); assert.equal(v.ok, false); assert.match(v.why, /Strict mode needs an OS sandbox/); }
// --unsafe lets it run unfenced, and says so
{ const v = fenceFirst({ spool: "x", mode: "workspace", unsafe: true, ...none }); assert.ok(v.ok && !v.fenced); assert.match(v.why, /--unsafe/); }
// sandbox off in config: runs, unfenced, explained
{ const v = fenceFirst({ spool: "x", mode: "off", backend: "bwrap", detail: "Linux bubblewrap" }); assert.ok(v.ok && !v.fenced); assert.match(v.why, /off in your config/); }
// a sandbox exists: fenced, --unsafe changes nothing
{ const v = fenceFirst({ spool: "x", mode: "workspace", unsafe: true, backend: "bwrap", detail: "Linux bubblewrap" }); assert.ok(v.ok && v.fenced); }
{ const v = fenceFirst({ spool: "x", mode: "strict", backend: "seatbelt", detail: "macOS Seatbelt" }); assert.ok(v.ok && v.fenced); }
// the fix names this machine's package manager, and never installs anything itself
assert.equal(bubblewrapInstall(b => b === "apt-get", false), "sudo apt-get install -y bubblewrap");
assert.equal(bubblewrapInstall(b => b === "dnf", true), "dnf install -y bubblewrap");
assert.equal(bubblewrapInstall(b => b === "pacman", false), "sudo pacman -S --noconfirm bubblewrap");
assert.equal(bubblewrapInstall(() => false, false), undefined);
assert.match(fenceFix("bubblewrap can't start here (user namespaces are off)", "linux"), /apparmor_restrict_unprivileged_userns/);
assert.match(fenceFix("x", "darwin"), /Seatbelt/);
// the escape test refuses to claim a fence that isn't there
assert.equal(escapeTest("none").ok, false);

// the spool itself: with no OS sandbox, start() throws a FenceError, journals the refusal, and never spawns
process.env.ELAKYN_SANDBOX_BACKEND = "none"; detect(true);
const fake = new URL("./fake-acp.mjs", import.meta.url).pathname;
{ const core = new DevCore("/tmp"); const s = new AcpSpool({ id: "fake", command: process.execPath, args: [fake], cwd: "/tmp", core, gate: new Gate(core, { ask: async () => "once" }) });
  await assert.rejects(s.start(), (e: any) => e instanceof FenceError && e.code === "UNFENCED" && /won't start fake without a fence/.test(e.message));
  assert.equal(s.fence, undefined, "nothing was spawned"); assert.ok(core.read().some(e => e.kind === "spool.refused")); }
// --unsafe: it starts, and the sandbox event carries the note the TUI shows
{ const core = new DevCore("/tmp"); const ev: any[] = [];
  const s = new AcpSpool({ id: "fake", command: process.execPath, args: [fake], cwd: "/tmp", core, gate: new Gate(core, { ask: async () => "once" }), sandbox: { unsafe: true }, onEvent: e => ev.push(e) });
  await s.start(); assert.equal(s.fence?.backend, "none"); assert.ok(ev.some(e => e.t === "sandbox" && /no OS sandbox/.test(e.note ?? ""))); await s.sleep(); }
// sandbox off in config: it starts
{ const core = new DevCore("/tmp"); const s = new AcpSpool({ id: "fake", command: process.execPath, args: [fake], cwd: "/tmp", core, sandbox: { mode: "off" } });
  await s.start(); assert.equal(s.fence?.mode, "off"); await s.sleep(); }
// strict with --unsafe: still refused
{ const core = new DevCore("/tmp"); const s = new AcpSpool({ id: "fake", command: process.execPath, args: [fake], cwd: "/tmp", core, sandbox: { mode: "strict", unsafe: true } });
  await assert.rejects(s.start(), /Strict mode needs an OS sandbox/); }
console.log("fence: ok");
