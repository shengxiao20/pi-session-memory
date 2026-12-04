import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type SessionMessageEntry,
} from "@earendil-works/pi-coding-agent";
const aiPath = new URL(
  "../node_modules/@earendil-works/pi-ai/dist/index.js",
  import.meta.resolve("@earendil-works/pi-coding-agent"),
).href;
const { createAssistantMessageEventStream } = await import(aiPath);
type AssistantMessage = Extract<
  SessionMessageEntry["message"],
  { role: "assistant" }
>;
import {
  readCompactedHistory,
  searchCompactedHistory,
  type ReadCompactedOptions,
} from "../../src/history/compaction/compacted-history.ts";
import { registerCompactedHistoryTools } from "../../src/history/compaction/compacted-history-tools.ts";

const home = mkdtempSync(join(tmpdir(), "pi-compacted-history-"));
process.env.HOME = process.env.USERPROFILE = home;
const assistant = (text: string): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "openai-completions",
  provider: "history-test",
  model: "history-test",
  timestamp: 1,
  stopReason: "stop",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
});
const user = (manager: SessionManager, text: string) =>
  manager.appendMessage({ role: "user", content: text, timestamp: 1 });
function reference(
  manager: SessionManager,
  entryId: string,
): ReadCompactedOptions {
  const found = searchCompactedHistory(manager, { query: "" });
  assert.ok(found.compaction_id);
  return {
    session_id: found.session_id,
    compaction_id: found.compaction_id,
    entry_id: entryId,
  };
}

try {
  // Required: read only the current compacted branch prefix, including split turns.
  // Production: searchCompactedHistory/readCompactedHistory with real SessionManager.
  // Detect retained messages, abandoned branches, summaries or state entering recall.
  const manager = SessionManager.create(home, join(home, "branch"));
  const first = user(manager, "First source detail");
  assert.deepEqual(searchCompactedHistory(manager, { query: "" }).matches, []);
  manager.appendCustomEntry("state", { secret: "STATE_ONLY" });
  const custom = manager.appendCustomMessageEntry(
    "context",
    "Custom source detail",
    false,
  );
  const call = manager.appendMessage({
    ...assistant("Assistant source detail"),
    stopReason: "toolUse",
    content: [
      {
        type: "thinking",
        thinking: "THINKING_ONLY",
        thinkingSignature: "SIGNATURE_ONLY",
      },
      { type: "text", text: "Assistant source detail" },
      {
        type: "toolCall",
        id: "call-1",
        name: "bash",
        arguments: { command: "ARGUMENT_ONLY" },
      },
    ],
  });
  const payload = `Tool prefix\n${"中文🙂 Ω\n".repeat(1500)}TAIL_ONLY`;
  const result = manager.appendMessage({
    role: "toolResult",
    toolName: "bash",
    toolCallId: "call-1",
    content: [{ type: "text", text: payload }],
    timestamp: 1,
    isError: false,
  });
  manager.branch(first);
  const abandoned = manager.appendMessage(assistant("ABANDONED_ONLY"));
  manager.branch(result);
  const compaction1 = manager.appendCompaction("SUMMARY_ONLY", result, 20000);
  const firstSearch = searchCompactedHistory(manager, {
    query: "source",
    limit: 1,
  });
  assert.equal(firstSearch.compaction_id, compaction1);
  assert.equal(firstSearch.total_matches, 3);
  assert.equal(firstSearch.next_offset, 1);
  assert.deepEqual(
    searchCompactedHistory(manager, { query: "SOURCE", offset: 1 }).matches.map(
      (record) => record.entry_id,
    ),
    [custom, call],
  );
  for (const query of [
    "TAIL_ONLY",
    "STATE_ONLY",
    "THINKING_ONLY",
    "SIGNATURE_ONLY",
    "ABANDONED_ONLY",
    "SUMMARY_ONLY",
  ]) {
    assert.equal(searchCompactedHistory(manager, { query }).total_matches, 0);
  }
  const argumentsRead = readCompactedHistory(manager, {
    ...reference(manager, call),
    before: 3,
    after: 3,
  });
  assert.deepEqual(
    argumentsRead.entries.map((entry) => entry.entry_id),
    [first, custom, call],
  );
  assert.match(argumentsRead.text, /"arguments":\{"command":"ARGUMENT_ONLY"\}/);
  assert.doesNotMatch(
    argumentsRead.text,
    /THINKING_ONLY|SIGNATURE_ONLY|TAIL_ONLY/,
  );
  assert.throws(() =>
    readCompactedHistory(manager, reference(manager, result)),
  );
  assert.throws(() =>
    readCompactedHistory(manager, reference(manager, abandoned)),
  );

  // Required: repeated compaction retains older originals and pages complete tool text.
  // Production: both history functions, including Unicode pagination and ID checks.
  // Detect older source loss, 2000-character truncation, page gaps or surrogate splitting.
  const kept = user(manager, "KEPT_ONLY");
  const compaction2 = manager.appendCompaction(
    "SECOND_SUMMARY_ONLY",
    kept,
    30000,
  );
  assert.equal(
    searchCompactedHistory(manager, { query: "source" }).total_matches,
    3,
  );
  const tail = searchCompactedHistory(manager, { query: "TAIL_ONLY" });
  assert.equal(tail.compaction_id, compaction2);
  assert.equal(tail.matches[0].entry_id, result);
  assert.match(tail.matches[0].excerpt, /TAIL_ONLY/);
  assert.equal(
    searchCompactedHistory(manager, { query: "KEPT_ONLY" }).total_matches,
    0,
  );
  const sourceBefore = readFileSync(manager.getSessionFile()!, "utf8");
  const request = reference(manager, result);
  const whole = readCompactedHistory(manager, { ...request, limit: 12000 });
  const pages: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = readCompactedHistory(manager, {
      ...request,
      offset,
      limit: 137,
    });
    assert.ok(Array.from(page.text).length <= 137);
    assert.equal(Buffer.from(page.text, "utf8").toString("utf8"), page.text);
    pages.push(page.text);
    offset = page.next_offset;
  }
  const reconstructed = pages.join("");
  assert.ok(reconstructed.endsWith(payload));
  assert.equal(Array.from(reconstructed).length, whole.total_chars);
  assert.equal(whole.entries[0].tool_call_id, "call-1");
  assert.equal(readFileSync(manager.getSessionFile()!, "utf8"), sourceBefore);
  assert.throws(() =>
    readCompactedHistory(manager, { ...request, compaction_id: compaction1 }),
  );
  assert.throws(() =>
    readCompactedHistory(manager, { ...request, session_id: "other-session" }),
  );
  assert.throws(() =>
    readCompactedHistory(manager, {
      ...request,
      offset: whole.total_chars + 1,
    }),
  );
  for (const options of [
    { limit: 0 },
    { limit: 12001 },
    { before: 4 },
    { after: -1 },
    { offset: 0.5 },
  ]) {
    assert.throws(() =>
      readCompactedHistory(manager, { ...request, ...options }),
    );
  }
  assert.throws(() =>
    searchCompactedHistory(manager, { query: "", limit: 21 }),
  );
  const controller = new AbortController();
  const cancelled = new Error("cancelled");
  controller.abort(cancelled);
  assert.throws(
    () => searchCompactedHistory(manager, { query: "" }, controller.signal),
    (error) => error === cancelled,
  );
  assert.throws(
    () => readCompactedHistory(manager, request, controller.signal),
    (error) => error === cancelled,
  );
  manager.branch(first);
  assert.equal(
    searchCompactedHistory(manager, { query: "" }).compaction_id,
    null,
  );
  assert.throws(() => readCompactedHistory(manager, request));
  manager.branch(compaction2);
  assert.equal(
    searchCompactedHistory(manager, { query: "TAIL_ONLY" }).total_matches,
    1,
  );

  // Required: retain-none and append-only edits obey the stored branch contract.
  // Production: real SessionManager.open and the history projection.
  // Detect omission leaks, stale replacement text, image data or invalid boundaries.
  const base = SessionManager.create(home, join(home, "edits"));
  const omitted = user(base, "OMITTED_SECRET");
  const replaced = user(base, "REPLACED_SECRET");
  const image = base.appendMessage({
    role: "user",
    timestamp: 1,
    content: [
      { type: "image", mimeType: "image/png", data: "IMAGE_DATA_SECRET" },
    ],
  });
  base.appendMessage(assistant("Saved reply"));
  const entries = base.getEntries();
  const timestamp = new Date().toISOString();
  const compactId = "retain-none";
  const path = base.getSessionFile()!;
  const records = [
    base.getHeader(),
    ...entries,
    {
      type: "compaction",
      id: compactId,
      parentId: entries.at(-1)!.id,
      timestamp,
      firstKeptEntryId: compactId,
      summary: "Edited summary",
      tokensBefore: 1000,
    },
    {
      type: "context_edit",
      id: "omit",
      parentId: compactId,
      timestamp,
      targetId: omitted,
      replacement: null,
    },
    {
      type: "context_edit",
      id: "replace-1",
      parentId: "omit",
      timestamp,
      targetId: replaced,
      replacement: { content: "EARLIER_REPLACEMENT" },
    },
    {
      type: "context_edit",
      id: "replace-2",
      parentId: "replace-1",
      timestamp,
      targetId: replaced,
      replacement: {
        content: [{ type: "text", text: "Effective replacement" }],
      },
    },
  ];
  writeFileSync(
    path,
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
  );
  const edited = SessionManager.open(path);
  const editSourceBefore = readFileSync(path, "utf8");
  for (const query of [
    "OMITTED_SECRET",
    "REPLACED_SECRET",
    "EARLIER_REPLACEMENT",
    "IMAGE_DATA_SECRET",
  ]) {
    assert.equal(searchCompactedHistory(edited, { query }).total_matches, 0);
  }
  const effective = readCompactedHistory(edited, reference(edited, replaced));
  assert.equal(effective.entries[0].view, "context_edit");
  assert.ok(effective.text.endsWith("Effective replacement"));
  assert.throws(() => readCompactedHistory(edited, reference(edited, omitted)));
  assert.match(
    readCompactedHistory(edited, reference(edited, image)).text,
    /Image: image\/png/,
  );
  assert.equal(readFileSync(path, "utf8"), editSourceBefore);
  const invalidPath = join(home, "invalid.jsonl");
  writeFileSync(
    invalidPath,
    JSON.stringify(base.getHeader()) +
      "\n" +
      JSON.stringify({
        ...records[entries.length + 1],
        parentId: null,
        firstKeptEntryId: "missing-boundary",
      }) +
      "\n",
  );
  assert.throws(() =>
    searchCompactedHistory(SessionManager.open(invalidPath), { query: "" }),
  );

  // Required: registered tools execute in Pi and deliver ordinary tool results.
  // Production: registrar, execute handlers and real SDK agent/tool message flow.
  // Detect wrong runtime context, missing payloads or accidental transient handling.
  const sdkManager = SessionManager.create(home, join(home, "sdk"));
  const sdkEntry = user(sdkManager, "SDK_SOURCE_DETAIL");
  sdkManager.appendMessage(assistant("Earlier reply"));
  const sdkKept = user(sdkManager, "Retained question");
  sdkManager.appendCompaction("A summary without source detail", sdkKept, 1000);
  const prefix = structuredClone(sdkManager.getEntries());
  const model: any = {
    id: "history-test",
    name: "History test",
    provider: "history-test",
    api: "openai-completions",
    baseUrl: "http://unused",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 100000,
    maxTokens: 4096,
  };
  let step = 0;
  const runtime = await ModelRuntime.create({ refreshOnCreate: false });
  const provider: any = {
    id: model.provider,
    name: "History test",
    getModels: () => [model],
    auth: {
      apiKey: {
        name: "Test",
        resolve: async () => ({ auth: { apiKey: "test" } }),
      },
    },
    streamSimple(_model: any, context: any) {
      const stream = createAssistantMessageEventStream();
      let message = assistant("Recovered detail");
      if (step === 0) {
        assert.doesNotMatch(
          JSON.stringify(context.messages),
          /SDK_SOURCE_DETAIL/,
        );
        message = {
          ...assistant(""),
          stopReason: "toolUse",
          content: [
            {
              type: "toolCall",
              id: "search",
              name: "search_compacted_history",
              arguments: { query: "SDK_SOURCE_DETAIL" },
            },
          ],
        };
      } else if (step === 1) {
        const result = context.messages.findLast(
          (entry: any) => entry.role === "toolResult",
        );
        const found = JSON.parse(result.content[0].text);
        assert.equal(found.matches[0].entry_id, sdkEntry);
        message = {
          ...assistant(""),
          stopReason: "toolUse",
          content: [
            {
              type: "toolCall",
              id: "read",
              name: "read_compacted_history",
              arguments: {
                session_id: found.session_id,
                compaction_id: found.compaction_id,
                entry_id: sdkEntry,
              },
            },
          ],
        };
      } else {
        const result = context.messages.findLast(
          (entry: any) => entry.role === "toolResult",
        );
        assert.ok(
          JSON.parse(result.content[0].text).text.endsWith("SDK_SOURCE_DETAIL"),
        );
      }
      step++;
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        stream.push({ type: "done", reason: message.stopReason, message });
      });
      return stream;
    },
    stream(...args: any[]) {
      return this.streamSimple(...args);
    },
  };
  runtime.registerNativeProvider(provider);
  const settings = SettingsManager.inMemory({
    retry: { enabled: false },
    compaction: { enabled: false },
  });
  const resources = new DefaultResourceLoader({
    cwd: home,
    agentDir: join(home, ".pi", "agent"),
    settingsManager: settings,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    extensionFactories: [
      (pi) => registerCompactedHistoryTools((tool) => pi.registerTool(tool)),
    ],
    systemPrompt: "Recover compacted detail.",
  });
  await resources.reload();
  const { session } = await createAgentSession({
    cwd: home,
    model,
    modelRuntime: runtime,
    sessionManager: sdkManager,
    resourceLoader: resources,
    settingsManager: settings,
    tools: ["search_compacted_history", "read_compacted_history"],
    thinkingLevel: "off",
  });
  try {
    await session.bindExtensions({
      mode: "print",
      onError(error) {
        throw new Error(JSON.stringify(error));
      },
    });
    await session.prompt("Recover a source detail.");
    assert.equal(step, 3);
    assert.equal(session.getLastAssistantText(), "Recovered detail");
    assert.deepEqual(sdkManager.getEntries().slice(0, prefix.length), prefix);
    const savedResult = sdkManager
      .getEntries()
      .find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolName === "read_compacted_history",
      );
    assert.ok(savedResult);
    assert.match(JSON.stringify(savedResult), /SDK_SOURCE_DETAIL/);
  } finally {
    session.dispose();
  }
  console.log(
    "compacted history tests passed: branch boundaries, raw payloads, Unicode pages, context edits, cancellation and real SDK tool flow",
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
