// The MOCK model behind the recorded TUI demo. It is a script, not a model: every reply starts with "[mock model]" so
// nobody mistakes it for one. It asks for real tools (which really run, in Hermes, in the fence, through Kin's Gate):
//   1. write_file notes/plan.md      2. terminal: cat notes/plan.md      3. a short summary of what the command printed
// Usage: node --experimental-strip-types demo/mock-model-server.ts <port-file>
import { writeFileSync } from "node:fs";
import { startMockModel } from "../test/mock-model.ts";

const m = await startMockModel(body => {
  const tools = body.messages.filter((x: any) => x.role === "tool");
  if (!tools.length) return { text: "[mock model] I'll write the plan into notes/plan.md.",
    toolCalls: [{ name: "write_file", arguments: { path: "notes/plan.md", content: "# Sprint 3\n- route tools by capability\n- one Gate, shown here\n- record a real demo\n" } }] };
  if (tools.length === 1) return { text: "[mock model] Now I'll show it.", toolCalls: [{ name: "terminal", arguments: { command: "cat notes/plan.md" } }] };
  let out = ""; try { out = JSON.parse(tools[1].content).output ?? ""; } catch { out = tools[1].content; }
  const denied = /Gate didn't allow/.test(tools[1].content);
  return { text: denied ? "[mock model] You said no to the command, so I left it. The plan is written." :
    `[mock model] Done. notes/plan.md has ${out.trim().split("\n").length} lines, starting with "${out.trim().split("\n")[0]}".` };
}, { models: ["MOCK-scripted-model"], chunkMs: 35 });
writeFileSync(process.argv[2] ?? "/tmp/elakyn-mock-port", String(m.port));
console.log(`mock model on ${m.url}`);
