import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryContext } from "../../src/presentation/memory-context.ts";

const home = mkdtempSync(join(tmpdir(), "pi-memory-context-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "memory.db");
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
const knowledgeRoot = join(configRoot, "knowledge");
const configPath = join(configRoot, "config.json");
mkdirSync(configRoot, { recursive: true });
const configure = (root = knowledgeRoot) => writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: "normal", jevEnable: false, knowledgePath: root }));
configure();
const { injectOkfContext } = await import("../../src/knowledge/okf/okf-context.ts");
const { SessionManager, ModelRuntime, DefaultResourceLoader, createAgentSession, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { getDb } = await import("../../src/history/storage/db.ts");
const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const { createAssistantMessageEventStream } = await import(aiPath);

// Transient history evidence returns to the model but leaves canonical tool results lightweight.
const memory = new MemoryContext();
const fullResult = {
  content: [
    { type: "text" as const, text: "PRIVATE_EVIDENCE_MARKER" },
    { type: "text" as const, text: "Runtime state · configuredMode=discussion · activeMode=discussion · consultation=enabled · timeoutMs=120000" },
  ],
  details: { marker: "PRIVATE_DETAILS_MARKER" },
};
const lightweight = memory.retain("tool-1", "recall_memory", fullResult);
assert.doesNotMatch(JSON.stringify(lightweight), /PRIVATE_EVIDENCE_MARKER|PRIVATE_DETAILS_MARKER|Runtime state/);
const storedTool = { role: "toolResult" as const, toolName: "recall_memory", toolCallId: "tool-1", isError: false, timestamp: 1, ...lightweight } as any;
assert.deepEqual(memory.inject([storedTool])[0], { ...storedTool, ...fullResult });
const call = { type: "toolCall" as const, id: "call-1", name: "recall_memory", arguments: {} };
const intermediate = { role: "assistant" as const, content: [{ type: "text" as const, text: "PRIVATE_INTERMEDIATE_MARKER" }, call], api: "openai-completions", provider: "memory-context-test", model: "test", stopReason: "toolUse" as const, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: 2 };
assert.deepEqual(memory.finalize(intermediate).content, [call]);
assert.doesNotMatch(JSON.stringify(memory.finalize(intermediate)), /PRIVATE_INTERMEDIATE_MARKER/);

const notePath = join(knowledgeRoot, "manual-note.md");
const note = ["---", "type: Reference", "title: Current task note", "description: A native file workflow fixture.", "---", "", "# Note", "", "Saved with Pi's native file tools.", ""].join("\n");
const requests: any[][] = [];
let mode: "save" | "read" | "ordinary" = "ordinary";
let round = 0;
const model: any = { id: "test", name: "Test", provider: "memory-context-test", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
const assistant = (text: string) => ({ role: "assistant" as const, content: [{ type: "text" as const, text }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop" as const, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() });
const toolCall = (id: string, name: string, args: Record<string, unknown>) => ({ ...assistant(""), content: [{ type: "toolCall" as const, id, name, arguments: args }], stopReason: "toolUse" as const });
const provider: any = {
  id: model.provider,
  name: "Deterministic test",
  auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } },
  getModels: () => [model],
  streamSimple(_model: any, context: any) {
    requests.push(structuredClone(context.messages));
    let message: any;
    if (mode === "save" && round === 0) message = toolCall("write-note", "write", { path: notePath, content: note });
    else if (mode === "save" && round === 1) message = toolCall("validate-note", "validate_okf", { scope: "document", path: "manual-note.md" });
    else if (mode === "read" && round === 0) message = toolCall("read-note", "read", { path: notePath });
    else if (mode === "read") {
      message = assistant("Read the saved note.");
    } else message = assistant("ordinary answer");
    round++;
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: message.stopReason, message }); });
    return stream;
  },
  stream(...args: any[]) { return this.streamSimple(...args); },
};

const modelRuntime = await ModelRuntime.create({ refreshOnCreate: false });
modelRuntime.registerNativeProvider(provider);
const extension = (await import("../../extensions/index.ts")).default;
const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
const resourceLoader = new DefaultResourceLoader({ cwd: home, agentDir: join(home, ".pi", "agent"), settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, extensionFactories: [extension], systemPrompt: "You are the main coding agent." });
await resourceLoader.reload();
const sessionManager = SessionManager.create(home, join(home, "main"));
const { session } = await createAgentSession({ cwd: home, model, modelRuntime, sessionManager, resourceLoader, settingsManager: settings, tools: ["read", "write", "edit", "bash", "validate_okf"], thinkingLevel: "off" });
let expectContextError = false;
const contextErrors: unknown[] = [];
try {
  await session.bindExtensions({ mode: "rpc", onError(error) {
    if (expectContextError && error.event === "context") { contextErrors.push(error); return; }
    throw new Error(JSON.stringify(error));
  }, uiContext: { notify() {}, setWidget() {} } as any });

  // Empty roots supply the native workflow path without creating storage.
  mode = "ordinary"; round = 0;
  await session.prompt("An unrelated question");
  assert.equal(session.getLastAssistantText(), "ordinary answer");
  const emptyProjection = injectOkfContext([{ role: "user", content: "Probe the empty knowledge root" }] as any);
  const emptyCatalogue = emptyProjection.find((message: any) => message.role === "custom" && message.customType === "pi-session-memory/okf-catalogue") as any;
  assert.ok(emptyCatalogue);
  const emptyMetadata = JSON.parse(emptyCatalogue.content);
  assert.equal(emptyMetadata.knowledge_root, knowledgeRoot);
  assert.deepEqual(emptyMetadata.meetings, []);
  assert.equal(existsSync(knowledgeRoot), false);

  // The main Agent writes and validates through Pi's native and validator tools.
  mode = "save"; round = 0;
  await session.prompt("Save the current task as OKF without searching history");
  assert.equal(round, 3, JSON.stringify({ tools: session.getActiveToolNames(), messages: session.messages.slice(-5) }, null, 2));
  assert.equal(readFileSync(notePath, "utf8"), note);
  const validation = [...session.messages].reverse().find((entry: any) => entry.role === "toolResult" && entry.toolName === "validate_okf") as any;
  assert.equal(validation.details.valid, true);
  assert.equal(session.getLastAssistantText(), "ordinary answer");

  mode = "read"; round = 0;
  await session.prompt("Read the saved current task note");
  assert.equal(round, 2, JSON.stringify({ tools: session.getActiveToolNames(), messages: session.messages.slice(-5) }, null, 2));
  assert.equal(session.getLastAssistantText(), "Read the saved note.");
  assert.ok(session.messages.some((entry: any) => entry.role === "assistant" && entry.content.some((part: any) => part.type === "toolCall" && part.name === "write")), "the main Agent called Pi's native write tool");

  // The request catalogue carries frontmatter only and refreshes from the configured root.
  const meetingDirectory = join(knowledgeRoot, "meetings", "operations", "example");
  const minutesPath = join(meetingDirectory, "minutes.md");
  mkdirSync(meetingDirectory, { recursive: true });
  writeFileSync(minutesPath, "---\ntype: Meeting Minutes\ntitle: First title\ndescription: Test summary\ntags: []\n---\n\nBODY_MARKER\n");
  writeFileSync(join(meetingDirectory, "evidence-1.md"), "EVIDENCE_MARKER");
  mode = "ordinary"; round = 0;
  await session.prompt("Use the available catalogue");
  const catalogued = JSON.stringify(requests.at(-1));
  assert.ok(catalogued.includes("First title"));
  assert.ok(catalogued.includes("meetings/operations/example/minutes.md"));
  assert.doesNotMatch(catalogued, /BODY_MARKER|EVIDENCE_MARKER/);
  writeFileSync(minutesPath, "---\ntype: Meeting Minutes\ntitle: Updated title\ndescription: Test summary\ntags: []\n---\n\nBODY_MARKER\n");
  await session.prompt("Use the refreshed catalogue");
  assert.ok(JSON.stringify(requests.at(-1)).includes("Updated title"));
  assert.doesNotMatch(readFileSync(sessionManager.getSessionFile()!, "utf8"), /First title|Updated title/);

  writeFileSync(minutesPath, "---\ntype: [\n---\n");
  assert.throws(() => injectOkfContext([{ role: "user", content: "invalid metadata" }] as any));
  expectContextError = true; round = 0;
  await session.prompt("Report a failed catalogue load");
  expectContextError = false;
  assert.ok(contextErrors.length > 0);
} finally {
  session.dispose();
  getDb().close();
  rmSync(home, { recursive: true, force: true });
}
console.log("memory-context tests passed: transient results, native file workflows, validation feedback and request-local catalogue refresh");
