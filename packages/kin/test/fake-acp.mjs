// A stand-in ACP agent for tests: answers initialize/session/new, then on a prompt streams text, edits a file
// (after asking permission for a shell command), and ends the turn.
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin }); let seq = 1000; const waits = new Map();
const send = o => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
const upd = (sessionId, update) => send({ method: "session/update", params: { sessionId, update } });
const ask = params => new Promise(r => { const id = ++seq; waits.set(id, r); send({ id, method: "session/request_permission", params }); });
rl.on("line", async line => { const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) { waits.get(m.id)?.(m.result); waits.delete(m.id); return; }
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1, agentInfo: { name: "Fake", version: "9.9" }, agentCapabilities: {} } });
  else if (m.method === "session/new") send({ id: m.id, result: { sessionId: "ses_fake", configOptions: [{ id: "model", options: [{ value: "fake/a" }, { value: "fake/b" }] }] } });
  else if (m.method === "session/set_config_option") send({ id: m.id, result: {} });
  else if (m.method === "session/prompt" && m.params.prompt.at(-1).text.startsWith("escape")) { const s = m.params.sessionId;
    const opts = [{ optionId: "once", kind: "allow_once" }, { optionId: "always", kind: "allow_always" }, { optionId: "reject", kind: "reject_once" }];
    const target = process.env.ELAKYN_TEST_PROJECT || "/tmp/not-the-scratch";
    const a = await ask({ sessionId: s, toolCall: { toolCallId: "e1", title: "write outside the copy", kind: "edit", locations: [{ path: target }] }, options: opts });
    upd(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `escape=${a.outcome?.optionId ?? "none"}` } });
    send({ id: m.id, result: { stopReason: "end_turn" } }); }
  else if (m.method === "session/prompt" && m.params.prompt.at(-1).text.startsWith("odd")) { const s = m.params.sessionId; // hostile-ish harness
    const opts = [{ optionId: "once", kind: "allow_once" }, { optionId: "reject", kind: "reject_once" }];
    const a = await ask({ sessionId: s, toolCall: { toolCallId: "o1", title: "do odd thing", kind: "other" }, options: opts });
    const b = await ask({ sessionId: s, toolCall: { toolCallId: "o2", title: "write somewhere", kind: "edit" }, options: opts });
    upd(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `a=${a.outcome.optionId} b=${b.outcome.optionId} \x1b]52;c;cHduZWQ=\x07\x1b[2J\u202eok` } });
    send({ id: m.id, result: { stopReason: "end_turn" } }); }
  else if (m.method === "session/prompt") { const s = m.params.sessionId, goal = m.params.prompt.at(-1).text;
    upd(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "On it. " } });
    const r = await ask({ sessionId: s, toolCall: { toolCallId: "c1", title: "npm test", kind: "execute", rawInput: { command: "npm test" } }, options: [
      { optionId: "once", kind: "allow_once" }, { optionId: "always", kind: "allow_always" }, { optionId: "reject", kind: "reject_once" }] });
    upd(s, { sessionUpdate: "tool_call", toolCallId: "c2", title: "write", kind: "edit", status: "in_progress", locations: [{ path: "/ws/a.txt" }] });
    upd(s, { sessionUpdate: "tool_call_update", toolCallId: "c2", status: "completed" });
    upd(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `ran tests: ${r.outcome.optionId}. Did: ${goal}` } });
    upd(s, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "(child)" }, _meta: { "opencode/child-session": { id: "x" } } });
    send({ id: m.id, result: { stopReason: "end_turn", usage: { totalTokens: 42 } } }); }
  else if (m.method === "session/close") send({ id: m.id, result: {} });
  else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "nope" } });
});
