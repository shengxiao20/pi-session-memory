import assert from "node:assert/strict";
import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { registerTaskFeature } from "../../src/tasks/index.ts";
import {
  buildTaskContextContent,
  extractTaskReferences,
  injectTaskContext,
  TASK_CONTEXT_TYPE,
} from "../../src/tasks/task-lifecycle.ts";
import {
  createEmptyTaskBoard,
  createTask,
  getTaskById,
  updateTask,
} from "../../src/tasks/task-state.ts";
import { TASK_SNAPSHOT_KIND } from "../../src/tasks/task-types.ts";

assert.ok(process.versions.bun, "Task lifecycle tests must run under Bun");

// 1. Explicit @T-N / #T-N reference extraction
{
  assert.deepEqual(extractTaskReferences("继续 @T-1 把超时改掉"), ["T-1"]);
  assert.deepEqual(extractTaskReferences("把(#t-2)和@T-1合并，另外再看@T-2"), [
    "T-2",
    "T-1",
  ]);
  assert.deepEqual(extractTaskReferences("email me at dev@T-1.com"), []);
  assert.deepEqual(extractTaskReferences("plain prompt without refs"), []);
}

// 2. Empty board injects nothing (zero token overhead)
{
  const empty = createEmptyTaskBoard();
  const baseMessages = [
    { role: "user", content: "hello", timestamp: 1 },
  ] as unknown as ContextEvent["messages"];
  assert.equal(buildTaskContextContent(empty), null);
  const out = injectTaskContext(baseMessages, empty);
  assert.equal(out.length, 1);
}

// 3. Active task hydration + explicit @T-N override + missing ref notice + deduplication
{
  let board = createEmptyTaskBoard();
  board = createTask(board, {
    title: "Investigate login 502",
    description: "Check gateway timeouts.",
    status: "in_progress",
    constraints: ["Zero downtime"],
    progress: "Found 30s timeout in nginx.conf",
  }).state;
  board = createTask(board, {
    title: "Write release notes",
    description: "Summarize v3.5 PRs.",
    status: "waiting",
    progress: "Drafted 2 of 4 sections",
    references: ["CHANGELOG.md"],
  }).state;

  const baseMessages = [
    { role: "user", content: "next step?", timestamp: 1 },
    {
      role: "custom",
      customType: TASK_CONTEXT_TYPE,
      display: false,
      timestamp: 2,
      content: "stale task context",
    },
  ] as unknown as ContextEvent["messages"];

  const injectedActive = injectTaskContext(baseMessages, board);
  assert.equal(injectedActive.length, 2);
  const activeMsg = injectedActive[1] as { content: string };
  assert.match(activeMsg.content, /SESSION TASK BOARD/);
  assert.match(activeMsg.content, /T-1 \[ACTIVE\] \[in_progress\]/);
  assert.match(activeMsg.content, /\[TASK SNAPSHOT T-1\]/);
  assert.doesNotMatch(activeMsg.content, /\[TASK SNAPSHOT T-2\]/);
  assert.doesNotMatch(activeMsg.content, /stale task context/);

  const injectedExplicit = injectTaskContext(baseMessages, board, [
    "T-2",
    "T-99",
  ]);
  const explicitMsg = injectedExplicit[1] as { content: string };
  assert.match(explicitMsg.content, /\[TASK SNAPSHOT T-2\]/);
  assert.match(explicitMsg.content, /Drafted 2 of 4 sections/);
  assert.match(explicitMsg.content, /CHANGELOG\.md/);
  assert.match(explicitMsg.content, /Unresolved Explicit References: T-99/);
}

// 4. End-to-end Pi lifecycle: session_start -> input -> before_agent_start (working)
//    -> context -> session_compact -> agent_settled (no status change)
{
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const appendedEntries: Array<{ customType: string; data: unknown }> = [];
  const registeredTools = new Map<
    string,
    { execute: (...args: unknown[]) => Promise<unknown> }
  >();

  const mockPi = {
    on(event: string, fn: (...args: unknown[]) => unknown) {
      const list = handlers.get(event) ?? [];
      list.push(fn);
      handlers.set(event, list);
    },
    registerTool(tool: {
      name: string;
      execute: (...args: unknown[]) => Promise<unknown>;
    }) {
      registeredTools.set(tool.name, tool);
    },
    registerCommand() {},
    appendEntry(customType: string, data: unknown) {
      appendedEntries.push({ customType, data });
    },
  } as unknown as ExtensionAPI;

  const store = registerTaskFeature(mockPi);
  const mockCtx = {
    sessionManager: {
      getBranch: () => [],
      getSessionId: () => "sess-live-42",
    },
  } as unknown as ExtensionContext;
  const signal = new AbortController().signal;

  for (const fn of handlers.get("session_start") ?? []) {
    fn({}, mockCtx);
  }
  assert.equal(store.getState().activeTaskId, null);

  await registeredTools.get("task_create")!.execute(
    "c1",
    {
      title: "Fix OAuth state bug",
      description: "Validate state param on callback.",
      status: "in_progress",
      constraints: ["Keep existing cookie format"],
      facts: [{ key: "handler", value: "callback.ts:88", source: "read" }],
    },
    signal,
    undefined,
    mockCtx,
  );
  await registeredTools.get("task_create")!.execute(
    "c2",
    {
      title: "Benchmark FTS5",
      description: "Compare latency on 50k turns.",
      progress: "Prepared fixture script",
    },
    signal,
    undefined,
    mockCtx,
  );

  // User explicitly addresses @T-2 without altering either status
  const inputResult = handlers.get("input")![0]!(
    { text: "切到 @T-2 继续" },
    mockCtx,
  );
  assert.deepEqual(inputResult, { action: "continue" });
  for (const fn of handlers.get("before_agent_start") ?? []) {
    fn({}, mockCtx);
  }
  assert.equal(store.getState().activeTaskId, "T-2");
  assert.equal(getTaskById(store.getState(), "T-2")?.status, "pending");
  assert.equal(getTaskById(store.getState(), "T-1")?.status, "in_progress");

  // Simulate compaction wiping older conversation turns
  for (const fn of handlers.get("session_compact") ?? []) {
    fn({}, mockCtx);
  }
  assert.equal(appendedEntries.length, 2);
  assert.equal(appendedEntries[1]?.customType, TASK_SNAPSHOT_KIND);

  // Post-compaction LLM call still receives full T-2 snapshot & open task index
  const ctxRes = handlers.get("context")![0]!(
    { messages: [{ role: "user", content: "切到 @T-2 继续", timestamp: 10 }] },
    mockCtx,
  ) as { messages: Array<{ content: string }> };
  assert.equal(ctxRes.messages.length, 2);
  assert.match(ctxRes.messages[1]!.content, /\[TASK SNAPSHOT T-2\]/);
  assert.match(ctxRes.messages[1]!.content, /Prepared fixture script/);

  // Turn settles without changing task status or focus
  for (const fn of handlers.get("agent_settled") ?? []) {
    fn({}, mockCtx);
  }
  assert.equal(getTaskById(store.getState(), "T-2")?.status, "pending");
  assert.equal(store.getState().activeTaskId, "T-2");
  assert.equal(appendedEntries.length, 2);

  // Verify canceled task cannot be hydrated by explicit ref
  store.replaceState(
    updateTask(store.getState(), { taskId: "T-2", status: "canceled" }).state,
  );
  handlers.get("input")![0]!({ text: "看看 @T-2" }, mockCtx);
  const canceledRefRes = handlers.get("context")![0]!(
    { messages: [{ role: "user", content: "看看 @T-2", timestamp: 12 }] },
    mockCtx,
  ) as { messages: Array<{ content: string }> };
  assert.match(
    canceledRefRes.messages[1]!.content,
    /Unresolved Explicit References: T-2/,
  );
}

console.log("task lifecycle tests passed");
