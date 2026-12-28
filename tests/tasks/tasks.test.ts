import assert from "node:assert/strict";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  beginTurnTaskLifecycle,
  createEmptyTaskBoard,
  createTask,
  formatTaskResumeSnapshot,
  getTaskById,
  listVisibleTasks,
  reconstructTaskBoard,
  TaskStore,
  updateTask,
} from "../../src/tasks/task-state.ts";
import { buildTaskContextContent } from "../../src/tasks/task-lifecycle.ts";
import { createTaskTools } from "../../src/tasks/task-tools.ts";
import { TASK_SNAPSHOT_KIND } from "../../src/tasks/task-types.ts";

const now = "2026-01-01T00:00:00Z";
let board = createEmptyTaskBoard();
board = createTask(
  board,
  {
    title: "Research",
    description: "Read sources",
    status: "in_progress",
    constraints: ["cite"],
    references: ["report.md"],
    facts: [{ key: "k", value: "v", source: "read" }],
    progress: "Resume reading",
  },
  now,
).state;
board = createTask(
  board,
  { title: "Implement", description: "Make changes", blockedBy: ["T-1"] },
  now,
).state;
assert.equal(board.activeTaskId, "T-1");
assert.equal(board.tasks[1]?.status, "pending");
assert.deepEqual(board.tasks[1]?.blockedBy, ["T-1"]);
assert.throws(
  () => updateTask(board, { taskId: "T-1", addBlockedBy: ["T-1"] }),
  /cannot block itself/,
);
const focused = beginTurnTaskLifecycle(board, ["T-2"]);
assert.equal(focused.state.activeTaskId, "T-2");
assert.equal(focused.state.tasks[0]?.status, "in_progress");
assert.equal(focused.state.tasks[1]?.status, "pending");
assert.equal(beginTurnTaskLifecycle(board, ["T-1", "T-2"]).changed, false);
assert.equal(beginTurnTaskLifecycle(board, ["T-99"]).changed, false);
board = updateTask(
  focused.state,
  {
    taskId: "T-2",
    status: "paused",
    addReferences: ["x.ts", "x.ts"],
    addFacts: [{ key: "key", value: "value", source: "read" }],
  },
  now,
).state;
assert.equal(board.activeTaskId, "T-2");
assert.deepEqual(board.tasks[1]?.references, ["x.ts"]);
assert.match(
  formatTaskResumeSnapshot(board.tasks[1]!),
  /key: value \(source: read\)/,
);
board = updateTask(board, { taskId: "T-2", status: "completed" }).state;
assert.throws(
  () => updateTask(board, { taskId: "T-2", status: "in_progress" }),
  /Terminal task/,
);
assert.equal(listVisibleTasks(board, { includeCompleted: false }).length, 1);

// The three previous on-disk shapes remain readable, including ambiguous status.
const flat = {
  nextId: 2,
  activeTaskId: "T-1",
  tasks: [
    {
      id: "T-1",
      subject: "Research",
      description: "Read sources",
      status: "paused",
      blocks: [],
      blockedBy: [],
      constraints: ["cite"],
      artifacts: ["report.md"],
      facts: [{ key: "k", value: "v", source: "read", recordedAt: now }],
      progressSummary: "Resume reading",
      createdAt: now,
      updatedAt: now,
    },
  ],
};
const metadata = {
  subject: "Research",
  description: "Read sources",
  blocks: [],
  blockedBy: [],
  constraints: ["cite"],
  facts: flat.tasks[0]!.facts,
  progressSummary: "Resume reading",
  createdAt: now,
  localPhase: "paused",
};
const a2a = (old: boolean, state: string) => ({
  contextId: "old-session",
  nextId: 2,
  activeTaskId: "T-1",
  tasks: [
    {
      ...(old ? { kind: "task" } : {}),
      id: "T-1",
      contextId: "old-session",
      status: { state, timestamp: now },
      artifacts: [
        {
          artifactId: "T-1-A1",
          name: "report.md",
          parts: [{ ...(old ? { kind: "text" } : {}), text: "report.md" }],
        },
      ],
      metadata,
    },
  ],
});
for (const [legacy, format, status, needsReview] of [
  [flat, "flat", "paused", true],
  [a2a(true, "input-required"), "a2a-0.3", "input-required", true],
  [
    a2a(false, "TASK_STATE_INPUT_REQUIRED"),
    "a2a-1.0",
    "TASK_STATE_INPUT_REQUIRED",
    true,
  ],
  [a2a(false, "TASK_STATE_WORKING"), "a2a-1.0", "TASK_STATE_WORKING", true],
] as const) {
  const restored = reconstructTaskBoard([
    { type: "custom", customType: TASK_SNAPSHOT_KIND, data: legacy },
  ]);
  const task = restored.tasks[0]!;
  assert.equal(task.title, "Research");
  assert.deepEqual(task.references, ["report.md"]);
  assert.equal(task.facts[0]?.source, "read");
  assert.equal(task.legacyStatus?.sourceFormat, format);
  assert.equal(task.legacyStatus?.state, status);
  assert.equal(task.legacyStatus?.needsReview, needsReview);
  if (format !== "flat") assert.equal(task.legacyStatus?.localPhase, "paused");
  assert.equal(
    task.status,
    status === "TASK_STATE_WORKING" ? "in_progress" : "pending",
  );
  if (needsReview)
    assert.match(formatTaskResumeSnapshot(task), /Legacy status needs review/);
  assert.deepEqual(
    reconstructTaskBoard([
      { type: "custom", customType: TASK_SNAPSHOT_KIND, data: restored },
    ]),
    restored,
  );
}

// Real tool results carry snapshots; replay only the branch entries supplied.
const store = new TaskStore(),
  tools = new Map(createTaskTools(store).map((t) => [t.name, t]));
const ctx = {} as ExtensionContext,
  signal = new AbortController().signal;
const first = await tools
  .get("task_create")!
  .execute(
    "1",
    { title: "First", description: "First goal", status: "in_progress" },
    signal,
    undefined,
    ctx,
  );
const second = await tools
  .get("task_create")!
  .execute(
    "2",
    { title: "Second", description: "Second goal" },
    signal,
    undefined,
    ctx,
  );
const update = await tools
  .get("task_update")!
  .execute(
    "3",
    { task_id: "T-1", progress: "Found cause", add_references: ["source.ts"] },
    signal,
    undefined,
    ctx,
  );
const entries = [first, second, update].map((r) => ({
  type: "message",
  message: { role: "toolResult", details: r.details },
}));
assert.equal(reconstructTaskBoard(entries.slice(0, 1)).tasks.length, 1);
const restored = reconstructTaskBoard(entries);
assert.equal(restored.tasks.length, 2);
assert.equal(getTaskById(restored, "T-1")?.progress, "Found cause");
assert.deepEqual(getTaskById(restored, "T-1")?.references, ["source.ts"]);
const result = await tools
  .get("task_get")!
  .execute("4", { task_id: "T-1" }, signal, undefined, ctx);
assert.match((result.content[0] as { text: string }).text, /Found cause/);

// subagentId defaults to null, supports explicit set/clear, backward-compatible migration, and board display.
{
  const created = createTask(
    createEmptyTaskBoard(),
    { title: "Async job", description: "Delegate to subagent" },
    now,
  );
  assert.equal(created.task.subagentId, null);

  const assigned = updateTask(
    created.state,
    { taskId: "T-1", subagentId: "sub-2" },
    now,
  );
  assert.equal(assigned.task.subagentId, "sub-2");
  assert.match(formatTaskResumeSnapshot(assigned.task), /Subagent: sub-2/);
  const boardText = buildTaskContextContent(assigned.state) ?? "";
  assert.match(boardText, /\[subagent: sub-2\]/);

  const cleared = updateTask(
    assigned.state,
    { taskId: "T-1", subagentId: null },
    now,
  );
  assert.equal(cleared.task.subagentId, null);
  assert.doesNotMatch(
    buildTaskContextContent(cleared.state) ?? "",
    /\[subagent:/,
  );

  // Empty/whitespace string also normalizes to null.
  const blankCleared = updateTask(
    assigned.state,
    { taskId: "T-1", subagentId: "   " },
    now,
  );
  assert.equal(blankCleared.task.subagentId, null);

  // Existing snapshots without subagentId deserialize cleanly with subagentId: null.
  const legacyNoSubagent = structuredClone(
    created.state,
  ) as unknown as Record<string, unknown>;
  delete (legacyNoSubagent.tasks as Array<Record<string, unknown>>)[0]!
    .subagentId;
  const migrated = reconstructTaskBoard([
    {
      type: "custom",
      customType: TASK_SNAPSHOT_KIND,
      data: legacyNoSubagent,
    },
  ]);
  assert.equal(migrated.tasks[0]?.subagentId, null);

  // task_update and task_list expose subagent_id / subagentId.
  const subStore = new TaskStore();
  const subTools = new Map(createTaskTools(subStore).map((t) => [t.name, t]));
  await subTools
    .get("task_create")!
    .execute(
      "sub-c1",
      { title: "Worker task", description: "Run in background" },
      signal,
      undefined,
      ctx,
    );
  const updRes = await subTools
    .get("task_update")!
    .execute(
      "sub-u1",
      { task_id: "T-1", subagent_id: "sub-7" },
      signal,
      undefined,
      ctx,
    );
  const updJson = JSON.parse((updRes.content[0] as { text: string }).text);
  assert.equal(updJson.updated.subagentId, "sub-7");

  const listRes = await subTools
    .get("task_list")!
    .execute("sub-l1", {}, signal, undefined, ctx);
  const listJson = JSON.parse((listRes.content[0] as { text: string }).text);
  assert.equal(listJson.tasks[0].subagentId, "sub-7");

  const clrRes = await subTools
    .get("task_update")!
    .execute(
      "sub-u2",
      { task_id: "T-1", subagent_id: null },
      signal,
      undefined,
      ctx,
    );
  const clrJson = JSON.parse((clrRes.content[0] as { text: string }).text);
  assert.equal(clrJson.updated.subagentId, null);
}

console.log("tasks tests passed");
