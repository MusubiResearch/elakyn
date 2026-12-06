// The tool-use check, against the MOCK model server (labelled: it answers from a script, it is not a model). A real
// call passes; a call written into the text, no call, wrong arguments and an error each fail with their own reason.
import assert from "node:assert";
import { OpenAICompatBrain } from "../src/brain/openai.ts";
import { checkToolUse, describeToolCheck, looksFaked, PROBE_FILE } from "../src/toolcheck.ts";
import { startMockModel, type Scripted } from "./mock-model.ts";

const cases: [string, Scripted, string][] = [
  ["real", { toolCalls: [{ name: "read_file", arguments: { path: PROBE_FILE } }] }, "ok"],
  ["faked", { text: '<tool_call>{"name": "read_file", "arguments": {"path": "' + PROBE_FILE + '"}}</tool_call>' }, "faked"],
  ["chat", { text: "It probably says hello." }, "no-call"],
  ["args", { toolCalls: [{ name: "read_file", arguments: { path: "other.txt" } }] }, "wrong-args"],
  ["down", { status: 500, error: "boom" }, "error"],
];
for (const [name, s, want] of cases) {
  const m = await startMockModel(() => s);
  try {
    const r = await checkToolUse(new OpenAICompatBrain({ provider: "mock", model: "mock-model", base: m.url, source: "free" }));
    assert.equal(r.ok ? "ok" : r.why, want, name);
    const sent = m.seen.find(x => x.path.endsWith("/chat/completions"))!.body;
    assert.equal(sent.tools?.[0]?.function?.name ?? sent.tools?.[0]?.name, "read_file", "the probe offers the tool");
    assert.match(describeToolCheck("m", r), r.ok ? /can use tools/ : /I'll still chat with it/);
  } finally { await m.close(); }
}
assert.ok(looksFaked('{"name": "read_file", "arguments": {}}') && !looksFaked("The file says hi."));
console.log("toolcheck: ok");
