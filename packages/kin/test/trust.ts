// Folder trust, inside the one Gate. Before Kin's tools start in a folder you haven't trusted, the Gate asks once
// (once, always or deny). "Always" is kept in Kin's own trusted.json, never in the organ's state; deny starts nothing.
// Part 1 is the Gate and the store on their own. Part 2 is the real Hermes organ in real bubblewrap: a deny means no
// organ process ever starts (no state folder made, no process in /proc, no fence journaled), and the positive control
// (allow once) shows the same checks do see a process when one starts. Part 2 skips without Hermes or a sandbox.
import assert from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DevCore, type Effect } from "../src/core.ts";
import { Gate, type Answer } from "../src/gate.ts";
import { TrustStore } from "../src/trust.ts";
import { OrganRegistry } from "../src/organs/registry.ts";
import { HermesOrgan, findHermes } from "../src/organs/hermes.ts";
import type { Organ, OrganHealth, OrganTool, ToolOutput } from "../src/organs/organ.ts";
import { detect } from "../src/sandbox.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "elakyn-trust-"))); const ws = join(root, "project"); mkdirSync(ws);
const kinHome = join(root, "kin");
const asker = (answers: Answer[]) => { const asked: { e: Effect; why: string }[] = []; return { asked, ask: async (e: Effect, why: string) => { asked.push({ e, why }); return answers.shift() ?? "deny"; } }; };

try {
  // ---- 1. the Gate asks once per launch; once and deny are remembered for the launch, not on disk
  { const core = new DevCore(ws), a = asker(["once"]), store = new TrustStore(kinHome), gate = new Gate(core, a, undefined, { trust: store });
    assert.deepEqual(gate.folder(ws), { state: "ask", changed: false });
    assert.equal(await gate.check({ t: "trust", dir: ws }), true);
    assert.deepEqual(a.asked, [{ e: { t: "trust", dir: ws }, why: "untrusted folder" }]);
    assert.equal(await gate.check({ t: "trust", dir: ws }), true, "once holds for the launch"); assert.equal(a.asked.length, 1, "asked once, not twice");
    assert.deepEqual(gate.folder(ws), { state: "once" });
    assert.equal(store.list().length, 0, "once is never written down"); assert.equal(new TrustStore(kinHome).trusted(ws).ok, false);
    assert.equal(gate.list().length, 0, "folder trust never lands in the command grants");
    assert.ok(core.read().some(e => e.kind === "gate.asked" && (e.body as any).answer === "once")); }
  { const core = new DevCore(ws), a = asker(["deny"]), gate = new Gate(core, a, undefined, { trust: new TrustStore(kinHome) });
    assert.equal(await gate.check({ t: "trust", dir: ws }), false);
    assert.equal(await gate.check({ t: "trust", dir: ws }), false, "deny holds for the launch"); assert.equal(a.asked.length, 1, "and isn't asked again");
    assert.deepEqual(gate.folder(ws), { state: "denied" });
    assert.ok(core.read().some(e => e.kind === "gate.deny" && /you said no/.test((e.body as any).why)));
    gate.revokeFolder(ws); // /trust: forget the no, so it can be asked again
    const b = asker(["once"]); const g2 = new Gate(core, b, undefined, { trust: new TrustStore(kinHome) });
    assert.equal(await g2.check({ t: "trust", dir: ws }), true); assert.equal(b.asked.length, 1); }
  // quiet (doctor): never asks, never allows an untrusted folder
  { const core = new DevCore(ws), a = asker(["always"]), gate = new Gate(core, a, undefined, { trust: new TrustStore(kinHome) });
    assert.equal(await gate.check({ t: "trust", dir: ws }, { quiet: true }), false); assert.equal(a.asked.length, 0);
    assert.ok(core.read().some(e => e.kind === "gate.skipped")); }

  // ---- 2. always: kept in Kin's trusted.json, honoured by the next launch, and asked again when the folder changes
  { const core = new DevCore(ws), a = asker(["always"]), gate = new Gate(core, a, join(kinHome, "grants.json"), { trust: new TrustStore(kinHome), project: ws });
    assert.equal(await gate.check({ t: "trust", dir: ws }), true);
    const saved = JSON.parse(readFileSync(join(kinHome, "trusted.json"), "utf8")); assert.ok(realpathSync(ws) in saved, "always is written to Kin's trusted.json");
    assert.ok(!existsSync(join(kinHome, "grants.json")) || !readFileSync(join(kinHome, "grants.json"), "utf8").includes("trust"), "and not into the command grants");
    const next = asker([]); const g2 = new Gate(new DevCore(ws), next, undefined, { trust: new TrustStore(kinHome) });
    assert.equal(await g2.check({ t: "trust", dir: ws }), true); assert.equal(next.asked.length, 0, "a new launch doesn't ask again");
    assert.equal(g2.folder(ws).state, "always"); assert.match((g2.folder(ws) as any).at, /^\d{4}-\d\d-\d\dT/);
    // a file that makes tools run code on their own appears: trust no longer matches, so the Gate asks, saying why
    writeFileSync(join(ws, ".mcp.json"), '{"mcpServers":{}}');
    const c3 = asker(["deny"]); const g3 = new Gate(new DevCore(ws), c3, undefined, { trust: new TrustStore(kinHome) });
    assert.deepEqual(g3.folder(ws), { state: "ask", changed: true });
    assert.equal(await g3.check({ t: "trust", dir: ws }), false); assert.equal(c3.asked[0].why, "changed since trusted");
    rmSync(join(ws, ".mcp.json"));
    // revoke: gone from the store; the next launch asks again
    assert.equal(new Gate(new DevCore(ws), asker([]), undefined, { trust: new TrustStore(kinHome) }).revokeFolder(ws), true);
    assert.equal(new TrustStore(kinHome).trusted(ws).ok, false); assert.equal(new TrustStore(kinHome).list().length, 0);
    const c4 = asker(["deny"]); assert.equal(await new Gate(new DevCore(ws), c4, undefined, { trust: new TrustStore(kinHome) }).check({ t: "trust", dir: ws }), false); assert.equal(c4.asked.length, 1); }

  // ---- 3. the registry: a deny starts no organ (stand-in counts its start() calls)
  { class Counted implements Organ { readonly id = "stand-in"; starts = 0;
      async start() { this.starts++; } async list_tools(): Promise<OrganTool[]> { return [{ name: "read_file", description: "", parameters: {}, capability: "search", plan: a => ({ args: a, effects: [{ t: "read", path: join(ws, "x") }] }) }]; }
      async call_tool(): Promise<ToolOutput> { return { ok: true, text: "ran" }; } async health(): Promise<OrganHealth> { return { ok: true, fenced: true, why: "ok", tools: ["read_file"] }; } async stop() {} }
    const core = new DevCore(ws), o = new Counted(), reg = new OrganRegistry({ core, gate: new Gate(core, asker(["deny"])), cwd: ws }); reg.add(o);
    await reg.start(); assert.equal(o.starts, 0, "denied: start() was never called");
    assert.deepEqual(reg.tools(), []); assert.match(reg.weaker()[0].why, /folder not trusted: you said no/);
    const r = await reg.call("read_file", { path: "x" }); assert.equal(r.unavailable, true); assert.equal(r.ok, false);
    assert.ok(core.read().some(e => e.kind === "organ.untrusted"));
    const core2 = new DevCore(ws), o2 = new Counted(), r2 = new OrganRegistry({ core: core2, gate: new Gate(core2, asker(["once"])), cwd: ws }); r2.add(o2);
    await r2.start(); assert.equal(o2.starts, 1); assert.equal(r2.tools().length, 1); }
  console.log("trust: Gate once / always / deny, the store, change detection and revoke: all passed");

  // ---- 4. real Hermes in real bwrap: deny means no organ process
  let python: string | undefined, found: ReturnType<typeof findHermes> | undefined; try { found = findHermes(tmpdir()); python = found.python; } catch {}
  if (!python) console.log("trust: the bwrap integration part is skipped (Hermes Agent isn't installed; set ELAKYN_HERMES_PYTHON)");
  else if (detect().backend === "none") console.log(`trust: the bwrap integration part is skipped (no OS sandbox: ${detect().detail})`);
  else {
    const home = mkdtempSync(join(homedir(), ".elakyn-trust-")); const proj = join(home, "project"); mkdirSync(proj);
    // every organ process carries its own state folder in its command line (bwrap binds it), so /proc shows any of them
    const procsWith = (needle: string) => readdirSync("/proc").filter(p => /^\d+$/.test(p)).filter(p => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(needle); } catch { return false; } });
    try {
      const stateNo = join(home, "state-denied"), core = new DevCore(proj), a = asker(["deny"]);
      const gate = new Gate(core, a, undefined, { trust: new TrustStore(join(home, "kin")) });
      const reg = new OrganRegistry({ core, gate, cwd: proj }); reg.add(new HermesOrgan({ cwd: proj, core, python, state: stateNo, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable }));
      await reg.start();
      assert.deepEqual(a.asked.map(x => x.e), [{ t: "trust", dir: proj }], "the trust question came first, and was the only one");
      assert.equal(existsSync(stateNo), false, "denied: the organ's state folder was never made");
      assert.deepEqual(procsWith(stateNo), [], "denied: no organ process in /proc");
      assert.equal(core.read().some(e => e.kind === "organ.sandbox" || e.kind === "organ.start"), false, "denied: no fence was set up");
      assert.equal((await reg.health()).hermes.ok, false); assert.deepEqual(reg.tools(), []);
      assert.equal((await reg.call("write_file", { path: "a.txt", content: "x" })).unavailable, true); assert.equal(existsSync(join(proj, "a.txt")), false);
      await new Promise(r => setTimeout(r, 300)); assert.deepEqual(procsWith(stateNo), [], "and none appears later");

      // positive control: allow once, and the same checks see the process, the state folder and the fence
      const stateYes = join(home, "state-once"), core2 = new DevCore(proj), b = asker(["once"]);
      const g2 = new Gate(core2, b, undefined, { trust: new TrustStore(join(home, "kin")) });
      const r2 = new OrganRegistry({ core: core2, gate: g2, cwd: proj }); const organ = new HermesOrgan({ cwd: proj, core: core2, python, state: stateYes, sandbox: { mode: "workspace" }, hermesSrc: found?.src, site: found?.site, readable: found?.readable });
      r2.add(organ); await r2.start();
      try {
        assert.equal((await r2.health()).hermes.ok, true, "allowed once: the organ is up");
        assert.ok(existsSync(stateYes)); assert.ok(procsWith(stateYes).length > 0, "the /proc check does see an organ process when one runs");
        assert.equal((core2.read().find(e => e.kind === "organ.sandbox")?.body as any)?.backend, detect().backend);
        // always would go to Kin's store; the organ's own state folder holds nothing about trust
        const inState = readdirSync(stateYes, { recursive: true } as any).map(String); assert.ok(!inState.some(f => /trust/i.test(f)), `organ state: ${inState.join(", ")}`);
      } finally { await r2.stop(); }
      for (let i = 0; i < 40 && procsWith(stateYes).length; i++) await new Promise(r => setTimeout(r, 50));
      assert.deepEqual(procsWith(stateYes), [], "stopped: gone");
      console.log(`trust: bwrap integration passed (deny: no process, no state, no fence; once: ${detect().backend} process seen, then stopped)`);
    } finally { rmSync(home, { recursive: true, force: true }); }
  }
} finally { rmSync(root, { recursive: true, force: true }); }
