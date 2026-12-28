import assert from "node:assert/strict";
import type {
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { registerSubagentFeature } from "../../src/subagents/index.ts";
import type { SubagentRunner } from "../../src/subagents/subagent-types.ts";
import { createEmptyTaskBoard, createTask, getTaskById, TaskStore, updateTask } from "../../src/tasks/task-state.ts";
import { TASK_SNAPSHOT_KIND } from "../../src/tasks/task-types.ts";

function createMockPi() {
  const tools = new Map<string, ToolDefinition>();
  const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
  const sentMessages: Array<{ message: any; options: any }> = [];
  const appendedEntries: Array<{ customType: string; data: any }> = [];
  const renderers = new Map<string, any>();

  const pi = {
    registerTool(tool: ToolDefinition) {
      tools.set(tool.name, tool);
    },
    on(event: string, handler: (event: any, ctx: any) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    sendMessage(message: any, options?: any) {
      sentMessages.push({ message, options });
    },
    appendEntry(customType: string, data: any) {
      appendedEntries.push({ customType, data });
    },
    registerMessageRenderer(type: string, renderer: any) {
      renderers.set(type, renderer);
    },
    getThinkingLevel() {
      return "medium";
    },
  } as unknown as ExtensionAPI;

  const emit = async (event: string, payload: any, ctx: any) => {
    for (const handler of handlers.get(event) ?? []) {
      await handler(payload, ctx);
    }
  };

  return { pi, tools, sentMessages, appendedEntries, renderers, emit };
}

function createMockCtx(sessionId: string): ExtensionContext {
  const statuses = new Map<string, string | undefined>();
  return {
    cwd: "/tmp",
    hasUI: true,
    model: { provider: "hai-hajimi", id: "gemini-4-neon" },
    sessionManager: {
      getSessionId: () => sessionId,
    },
    ui: {
      setStatus: (key: string, text?: string) => {
        statuses.set(key, text);
      },
    },
  } as unknown as ExtensionContext;
}

// 1. When subagentEnable is false (default), no tools are registered to save prompt tokens.
{
  const mock = createMockPi();
  registerSubagentFeature(mock.pi, {
    env: {},
    isEnabled: () => false,
  });
  assert.equal(mock.tools.size, 0);
}

// 2. Inside a child subagent (PI_SUBAGENT_DEPTH >= 1), tools must NOT be registered even when enabled.
{
  const mock = createMockPi();
  registerSubagentFeature(mock.pi, {
    env: { PI_SUBAGENT_DEPTH: "1" },
    isEnabled: () => true,
  });
  assert.equal(mock.tools.size, 0);
}

// 3. In main session when enabled, registers 4 tools and delivers followUp callback on completion.
{
  const mock = createMockPi();
  let finishTask!: () => void;
  const runner: SubagentRunner = () =>
    new Promise((resolve) => {
      finishTask = () =>
        resolve({
          exitCode: 0,
          finalOutput: "All tests green in worktree",
          stderr: "",
          turns: 3,
          usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, cost: 0 },
          aborted: false,
        });
    });

  registerSubagentFeature(mock.pi, {
    env: {},
    isEnabled: () => true,
    runner,
  });
  assert.deepEqual(
    Array.from(mock.tools.keys()).sort(),
    [
      "subagent_cancel",
      "subagent_cleanup",
      "subagent_spawn",
      "subagent_status",
    ],
  );
  assert.ok(mock.renderers.has("async-subagent-result"));

  const ctx = createMockCtx("sess-main");
  await mock.emit("session_start", {}, ctx);

  const spawnTool = mock.tools.get("subagent_spawn")!;
  const res = await spawnTool.execute(
    "call-1",
    {
      tasks: [{ task: "Check repo", task_id: "T-1" }],
    },
    undefined,
    undefined,
    ctx,
  );
  assert.match((res.content[0] as any).text, /sub-1/);
  assert.equal(mock.sentMessages.length, 0);

  finishTask();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(mock.sentMessages.length, 1);
  assert.equal(mock.sentMessages[0]?.options?.deliverAs, "followUp");
  assert.equal(mock.sentMessages[0]?.options?.triggerTurn, true);
  assert.match(mock.sentMessages[0]?.message?.content ?? "", /T-1/);
  assert.match(
    mock.sentMessages[0]?.message?.content ?? "",
    /All tests green in worktree/,
  );
}

// 4. Runtime guard: if subagentEnable is turned off mid-session, subagent_spawn refuses new dispatches.
{
  const mock = createMockPi();
  let enabled = true;
  let runnerCalled = false;
  const runner: SubagentRunner = async () => {
    runnerCalled = true;
    return {
      exitCode: 0,
      finalOutput: "",
      stderr: "",
      turns: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      aborted: false,
    };
  };

  registerSubagentFeature(mock.pi, {
    env: {},
    isEnabled: () => enabled,
    runner,
  });

  const ctx = createMockCtx("sess-guard");
  await mock.emit("session_start", {}, ctx);

  // User disables subagentEnable via config editor mid-session.
  enabled = false;
  const spawnTool = mock.tools.get("subagent_spawn")!;
  const res = await spawnTool.execute(
    "call-guard",
    { tasks: [{ task: "Should be blocked" }] },
    undefined,
    undefined,
    ctx,
  );
  assert.equal((res as any).isError, true);
  assert.match((res.content[0] as any).text, /subagentEnable/i);
  assert.equal(runnerCalled, false);
}

// 5. Switching session suppresses stale callbacks from the previous session.
{
  const mock = createMockPi();
  let finishTask!: () => void;
  const runner: SubagentRunner = () =>
    new Promise((resolve) => {
      finishTask = () =>
        resolve({
          exitCode: 0,
          finalOutput: "Stale output",
          stderr: "",
          turns: 1,
          usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0 },
          aborted: false,
        });
    });

  registerSubagentFeature(mock.pi, {
    env: {},
    isEnabled: () => true,
    runner,
  });
  const ctx1 = createMockCtx("sess-old");
  await mock.emit("session_start", {}, ctx1);

  const spawnTool = mock.tools.get("subagent_spawn")!;
  await spawnTool.execute(
    "call-2",
    { tasks: [{ task: "Old task" }] },
    undefined,
    undefined,
    ctx1,
  );

  // Switch to a new session before task finishes (Pi emits session_start on switch).
  const ctx2 = createMockCtx("sess-new");
  await mock.emit("session_start", {}, ctx2);

  finishTask();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mock.sentMessages.length, 0);
}

// 6. Auto-sync Task.subagentId on spawn, completion, cancel, and stale session_start restore.
{
  const mock = createMockPi();
  const taskStore = new TaskStore();
  let board = createTask(createEmptyTaskBoard(), {
    title: "Refactor auth",
    description: "Extract token helper",
    status: "in_progress",
  }).state;
  // Simulate a stale subagentId left over from an earlier crashed process.
  board = updateTask(board, { taskId: "T-1", subagentId: "sub-99" }).state;
  taskStore.replaceState(board);

  let finishFirst!: () => void;
  let callIndex = 0;
  const runner: SubagentRunner = (opts) =>
    new Promise((resolve) => {
      callIndex += 1;
      if (callIndex === 1) {
        finishFirst = () =>
          resolve({
            exitCode: 0,
            finalOutput: "Done",
            stderr: "",
            turns: 1,
            usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0 },
            aborted: false,
          });
      } else {
        opts.signal.addEventListener("abort", () => {
          resolve({
            exitCode: 1,
            finalOutput: "",
            stderr: "aborted",
            turns: 0,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
            aborted: true,
          });
        });
      }
    });

  registerSubagentFeature(mock.pi, {
    env: {},
    isEnabled: () => true,
    runner,
    taskStore,
  });

  const ctx = createMockCtx("sess-sync");
  // On session_start, stale sub-99 (not running in this process) is cleared to null.
  await mock.emit("session_start", {}, ctx);
  assert.equal(getTaskById(taskStore.getState(), "T-1")?.subagentId, null);

  // Spawning with task_id auto-binds sub-1 to T-1 and persists snapshot.
  const spawnTool = mock.tools.get("subagent_spawn")!;
  await spawnTool.execute(
    "call-sync-1",
    { tasks: [{ task: "Do work", task_id: "T-1" }] },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getTaskById(taskStore.getState(), "T-1")?.subagentId, "sub-1");
  assert.ok(
    mock.appendedEntries.some((e) => e.customType === TASK_SNAPSHOT_KIND),
  );

  // Completing sub-1 auto-clears T-1.subagentId back to null.
  finishFirst();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(getTaskById(taskStore.getState(), "T-1")?.subagentId, null);

  // Spawning sub-2 and canceling it also auto-clears T-1.subagentId back to null.
  await spawnTool.execute(
    "call-sync-2",
    { tasks: [{ task: "Cancelable work", task_id: "T-1" }] },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getTaskById(taskStore.getState(), "T-1")?.subagentId, "sub-2");

  const cancelTool = mock.tools.get("subagent_cancel")!;
  await cancelTool.execute(
    "call-sync-cancel",
    { job_id: "sub-2" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getTaskById(taskStore.getState(), "T-1")?.subagentId, null);
}

console.log("subagent-extension.test.ts passed");
