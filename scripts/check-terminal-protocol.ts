import assert from "node:assert/strict";
import {
  canLoadSession,
  contentText,
  encodeLine,
  isAuthError,
  permissionCancelled,
  permissionFromRequest,
  permissionResult,
  reduceUpdate,
  scrub,
  usageFromValue,
} from "../src/lib/terminal/protocol.ts";

const init = {
  protocolVersion: 1,
  agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {}, close: {} } },
};
assert.equal(canLoadSession(init), true);
assert.equal(canLoadSession({ agentCapabilities: { loadSession: false } }), false);

assert.equal(isAuthError({ code: -32000, message: "auth required" }), true);
assert.equal(isAuthError({ code: -32601, message: "nope" }), false);

assert.equal(scrub("see ~/.grok/auth.json"), "[redacted]");
assert.equal(scrub("pong"), "pong");

const keys = { n: 1 };
let blocks = reduceUpdate([], { sessionUpdate: "user_message_chunk", content: { type: "text", text: "hello" } }, keys).blocks;
blocks = reduceUpdate(blocks, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thin" } }, keys).blocks;
blocks = reduceUpdate(blocks, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "k" } }, keys).blocks;
let reduced = reduceUpdate(blocks, {
  sessionUpdate: "tool_call",
  toolCallId: "call-1",
  title: "run_terminal_command",
  rawInput: { command: "echo gd-f002-ok" },
}, keys);
blocks = reduced.blocks;
reduced = reduceUpdate(blocks, {
  sessionUpdate: "tool_call_update",
  toolCallId: "call-1",
  kind: "execute",
  title: "Execute `echo gd-f002-ok`",
  status: "completed",
  content: [{ type: "content", content: { type: "text", text: "gd-f002-ok\n" } }],
}, keys);
blocks = reduced.blocks;
reduced = reduceUpdate(blocks, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "pong" } }, keys);
blocks = reduced.blocks;
reduced = reduceUpdate(blocks, { sessionUpdate: "session_info_update", title: "Echo marker" }, keys);

assert.equal(blocks[0].kind, "user");
assert.equal(blocks[1].kind, "thought");
if (blocks[1].kind === "thought") assert.equal(blocks[1].text, "think");
assert.equal(blocks[2].kind, "tool");
if (blocks[2].kind === "tool") {
  assert.equal(blocks[2].tool.detail, "echo gd-f002-ok");
  assert.equal(blocks[2].tool.output, "gd-f002-ok\n");
  assert.equal(blocks[2].tool.status, "completed");
}
assert.equal(blocks[3].kind, "agent");
if (blocks[3].kind === "agent") assert.equal(blocks[3].text, "pong");
assert.equal(reduced.title, "Echo marker");

const promptResult = {
  stopReason: "end_turn",
  _meta: {
    usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12, cachedReadTokens: 3, reasoningTokens: 1, costUsdTicks: 100 },
  },
};
const usage = usageFromValue(promptResult);
assert.equal(usage?.inputTokens, 10);
assert.equal(usage?.outputTokens, 2);
assert.equal(usage?.costUsdTicks, 100);

const note = usageFromValue({
  sessionId: "s",
  update: { sessionUpdate: "response_completed", usage: { input_tokens: 4, output_tokens: 5, reasoning_tokens: 6 } },
});
assert.equal(note?.inputTokens, 4);
assert.equal(note?.reasoningTokens, 6);
assert.equal(usageFromValue({ size: 1, used: 2, title: "not usage" }), null);

const ask = permissionFromRequest({
  jsonrpc: "2.0",
  id: 7,
  method: "session/request_permission",
  params: {
    sessionId: "s",
    toolCall: { toolCallId: "t", title: "Write file", rawInput: { command: "touch x" } },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "reject", name: "Reject", kind: "reject_once" },
    ],
  },
});
assert.ok(ask);
assert.equal(ask?.options.length, 2);
assert.deepEqual(permissionResult("reject"), { outcome: { outcome: "selected", optionId: "reject" } });
assert.deepEqual(permissionCancelled(), { outcome: { outcome: "cancelled" } });
assert.equal(encodeLine({ a: "x\u2028y" }).includes("\u2028"), false);
assert.equal(contentText({ type: "text", text: "pong" }), "pong");

console.log("protocol checks ok");
