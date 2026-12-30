import assert from "node:assert/strict";
import { MemoryContext } from "../../src/presentation/memory-context.ts";

// Transient history evidence returns to the model but leaves canonical tool results lightweight.
const memory = new MemoryContext();
const fullResult = {
  content: [
    { type: "text" as const, text: "PRIVATE_EVIDENCE_MARKER" },
    { type: "text" as const, text: "Runtime state · jev=disabled · resultLimit=20" },
  ],
  details: { marker: "PRIVATE_DETAILS_MARKER" },
};
const lightweight = memory.retain("tool-1", "recall_memory", fullResult);
assert.doesNotMatch(JSON.stringify(lightweight), /PRIVATE_EVIDENCE_MARKER|PRIVATE_DETAILS_MARKER|Runtime state/);
const storedTool = {
  role: "toolResult" as const,
  toolName: "recall_memory",
  toolCallId: "tool-1",
  isError: false,
  timestamp: 1,
  ...lightweight,
} as any;
assert.deepEqual(memory.inject([storedTool])[0], { ...storedTool, ...fullResult });
const call = { type: "toolCall" as const, id: "call-1", name: "recall_memory", arguments: {} };
const intermediate = {
  role: "assistant" as const,
  content: [{ type: "text" as const, text: "PRIVATE_INTERMEDIATE_MARKER" }, call],
  api: "openai-completions",
  provider: "memory-context-test",
  model: "test",
  stopReason: "toolUse" as const,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  timestamp: 2,
};
assert.deepEqual(memory.finalize(intermediate).content, [call]);
assert.doesNotMatch(JSON.stringify(memory.finalize(intermediate)), /PRIVATE_INTERMEDIATE_MARKER/);
memory.reset();
assert.deepEqual(memory.inject([storedTool])[0], storedTool, "reset clears transient state");
console.log("memory-context tests passed: transient results and reset");
