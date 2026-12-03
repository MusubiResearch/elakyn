// First talkable version: bare core, no spools.
import { createInterface } from "node:readline/promises"; import { join } from "node:path";
import { DiskCore, defaultHome } from "./disk.ts"; import { ModelLoop, type Msg } from "./loop.ts"; import { Gate, type Answer } from "./gate.ts";
import { wake, Idle } from "./boot.ts"; import { dreamJob } from "./dream.ts"; import { SkillStore, reflectJob } from "./reflect.ts"; import { tidyJob, prepJob } from "./chores.ts";

const rl = createInterface({ input: process.stdin, output: process.stdout });
const core = new DiskCore(process.cwd()); const skills = new SkillStore(defaultHome());
const gate = new Gate(core, { async ask(e, why) {
  const a = (await rl.question(`kin ? I need to ${why}: ${JSON.stringify(e)}. [o]nce / [a]lways / [d]eny > `)).trim().toLowerCase();
  return (a.startsWith("a") ? "always" : a.startsWith("o") || a.startsWith("y") ? "once" : "deny") as Answer;
} }, join(defaultHome(), "grants.json"));
const loop = new ModelLoop(core, gate, () => skills.activeSkills()); const history: Msg[] = [];

const w = wake(core, [...core.read()]);
if (!w.ok) { console.log(w.brief[0]); process.exit(1); }
if (w.brief.length) console.log("kin > While you were away:\n  " + w.brief.join("\n  "));
const idle = new Idle(core).add(tidyJob()).add(reflectJob(skills, loop)).add(dreamJob(skills, loop)).add(prepJob([], gate, skills)); // spools plug in at step 3
let lastTalk = Date.now();
setInterval(() => idle.tick((Date.now() - lastTalk) / 3.6e6), 60_000).unref();

console.log("Kin is awake. Type to talk. /wrong <what you wanted>, /skills, /adopt <name>, /reject <name>, /grants, /revoke, /quit");
let n = 0, last: { prompt: string; output: string } | null = null;
for (;;) {
  const said = (await rl.question("you > ")).trim(); const [cmd, ...rest] = said.split(" "); const arg = rest.join(" ");
  if (cmd === "/quit") break;
  if (cmd === "/grants") { console.log(gate.list()); continue; }
  if (cmd === "/revoke") { gate.revoke(); console.log("All grants revoked."); continue; }
  if (cmd === "/skills") { console.log({ active: skills.active.map(s => s.name), waiting: skills.pending.map(s => s.name), practice: skills.practice.length }); continue; }
  if (cmd === "/adopt" || cmd === "/reject") {
    const ok = cmd === "/adopt" ? skills.adopt(arg) : skills.reject(arg);
    core.journal("decision.settled", { id: `skill:${arg}`, answer: cmd.slice(1) }); console.log(ok ? `Done: ${cmd.slice(1)} ${arg}.` : "No skill by that name."); continue;
  }
  if (cmd === "/wrong" && last) { // your correction becomes a practice task
    core.journal("task.end", { id: `t${Date.now()}`, prompt: last.prompt, output: last.output, ok: false, expect: { kind: "includes", value: arg }, feedback: arg });
    console.log("kin > Noted. I'll practise that one while you're away."); continue;
  }
  core.journal("user.said", { said }); lastTalk = Date.now(); idle.reset(); history.push({ role: "user", content: said });
  const reply = await loop.turn(history); history.push({ role: "assistant", content: reply });
  last = { prompt: said, output: reply }; n++; console.log(`kin > ${reply}`);
}
rl.close(); console.log(core.verifyJournal() ? "Journal intact." : "Journal was altered!");
