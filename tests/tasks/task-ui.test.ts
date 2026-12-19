import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { registerTaskFeature } from "../../src/tasks/index.ts";
import {
  createEmptyTaskBoard,
  createTask,
  getTaskById,
  updateTask,
} from "../../src/tasks/task-state.ts";
import {
  formatTaskWidgetLines,
  runTaskBrowseWithLoader,
  TASK_WIDGET_KEY,
} from "../../src/tasks/task-ui.ts";
import { TASK_SNAPSHOT_KIND } from "../../src/tasks/task-types.ts";

assert.ok(process.versions.bun, "Task UI tests must run under Bun");

// 1. Widget line formatting across empty, working, input-required, and completed states
{
  assert.equal(formatTaskWidgetLines(createEmptyTaskBoard()), undefined);

  let board = createEmptyTaskBoard();
  board = createTask(board, {
    title: "Investigate login 502 gateway timeout in production cluster",
    description: "Check nginx upstream timeout.",
    status: "in_progress",
  }).state;
  board = createTask(board, {
    title: "Draft release notes",
    description: "Summarize PRs.",
    status: "waiting",
  }).state;

  const activeLines = formatTaskWidgetLines(board);
  assert.ok(activeLines);
  assert.equal(activeLines.length, 1);
  assert.match(activeLines[0]!, /▶ T-1 Investigate login 502/);
  assert.match(activeLines[0]!, /open: 2 \(paused: 0, done: 0\)/);
  assert.match(activeLines[0]!, /\/tasks/);

  board = updateTask(board, { taskId: "T-1", status: "completed" }).state;
  board = updateTask(board, { taskId: "T-2", status: "completed" }).state;
  const doneLines = formatTaskWidgetLines(board);
  assert.deepEqual(doneLines, ["Tasks: ✓ all 2 completed  |  /tasks"]);
}

// 2. End-to-end /tasks command, widget sync on tool_result, and branch snapshot persistence
{
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const commands = new Map<
    string,
    {
      description: string;
      handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
    }
  >();
  const tools = new Map<
    string,
    { execute: (...args: unknown[]) => Promise<unknown> }
  >();
  const appended: Array<{ customType: string; data: unknown }> = [];
  const widgets = new Map<string, string[] | undefined>();
  const notifications: Array<{ msg: string; level: string }> = [];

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
      tools.set(tool.name, tool);
    },
    registerCommand(
      name: string,
      cmd: {
        description: string;
        handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
      },
    ) {
      commands.set(name, cmd);
    },
    appendEntry(customType: string, data: unknown) {
      appended.push({ customType, data });
    },
  } as unknown as ExtensionAPI;

  const store = registerTaskFeature(mockPi);
  assert.ok(commands.has("tasks"));

  let selectQueue: Array<string | undefined> = [];
  const mockCtx = {
    sessionManager: { getBranch: () => [], getSessionId: () => "sess-ui-2" },
    ui: {
      setWidget(key: string, lines: string[] | undefined) {
        widgets.set(key, lines);
      },
      notify(msg: string, level: string) {
        notifications.push({ msg, level });
      },
      async select(_title: string, options: string[]) {
        const next = selectQueue.shift();
        if (next === "__FIRST__") return options[0];
        if (next === "__SECOND__") return options[1];
        return next;
      },
    },
  } as unknown as ExtensionCommandContext;

  const signal = new AbortController().signal;

  await tools
    .get("task_create")!
    .execute(
      "t1",
      {
        title: "Fix OAuth",
        description: "Patch callback",
        status: "in_progress",
      },
      signal,
      undefined,
      mockCtx as unknown as ExtensionContext,
    );
  await tools
    .get("task_create")!
    .execute(
      "t2",
      { title: "Write docs", description: "Document tasks" },
      signal,
      undefined,
      mockCtx as unknown as ExtensionContext,
    );
  for (const fn of handlers.get("tool_result") ?? []) {
    fn({ toolName: "task_create" }, mockCtx);
  }
  assert.match(widgets.get(TASK_WIDGET_KEY)?.[0] ?? "", /▶ T-1 Fix OAuth/);

  // Interactive /tasks: pick second task (T-2) -> "Focus task"
  selectQueue = ["__SECOND__", "Focus task"];
  await commands.get("tasks")!.handler("", mockCtx);

  assert.equal(store.getState().activeTaskId, "T-2");
  assert.equal(getTaskById(store.getState(), "T-1")?.status, "in_progress");
  assert.equal(appended.length, 1);
  assert.equal(appended[0]?.customType, TASK_SNAPSHOT_KIND);
  assert.match(widgets.get(TASK_WIDGET_KEY)?.[0] ?? "", /○ T-2 Write docs/);

  // Direct shortcut: /tasks @T-1 switches back immediately
  await commands.get("tasks")!.handler("@T-1", mockCtx);
  assert.equal(store.getState().activeTaskId, "T-1");
  assert.equal(appended.length, 2);
  assert.match(widgets.get(TASK_WIDGET_KEY)?.[0] ?? "", /▶ T-1 Fix OAuth/);

  // Unknown shortcut warns cleanly
  await commands.get("tasks")!.handler("T-99", mockCtx);
  assert.equal(notifications.at(-1)?.level, "warning");
  assert.match(notifications.at(-1)?.msg ?? "", /T-99 not found/);
}

// 3. Cross-session browser groups by workspace, supports back, and remains read-only.
{
  const root = await mkdtemp(join(tmpdir(), "task-browse-ui-"));
  const originalHome = process.env.HOME;
  process.env.HOME = root;
  try {
    const sessions = join(root, "sessions");
    await mkdir(sessions);
    const time = "2026-01-01T00:00:00Z";
    const makeSession = (id: string, cwd: string, board: unknown) => [
      { type: "session", id, cwd, version: 3, timestamp: time },
      { type: "custom", id: "snapshot", parentId: null,
        customType: TASK_SNAPSHOT_KIND, data: board },
    ].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
    const alpha = createTask(createEmptyTaskBoard(), {
      title: "Alpha", description: "Workspace A", progress: "first checkpoint",
    }, time).state;
    let beta = createTask(createEmptyTaskBoard(), {
      title: "Beta", description: "Workspace B", status: "completed",
    }, time).state;
    beta = createTask(beta, {
      title: "Canceled", description: "Hidden",
    }, time).state;
    beta = updateTask(beta, { taskId: "T-2", status: "canceled" }, time).state;
    const fileA = join(sessions, "a.jsonl");
    const fileB = join(sessions, "b.jsonl");
    const originalA = makeSession("session-a", "/ws/a", alpha);
    const originalB = makeSession("session-b", "/ws/b", beta);
    await writeFile(fileA, originalA);
    await writeFile(fileB, originalB);
    await writeFile(join(sessions, "bad.jsonl"), `${TASK_SNAPSHOT_KIND}\nnot-json\n`);

    const commands = new Map<string, {
      handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;
    }>();
    const appended: unknown[] = [];
    const mockPi = {
      on() {}, registerTool() {},
      registerCommand(name: string, command: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) {
        commands.set(name, command);
      },
      appendEntry(...args: unknown[]) { appended.push(args); },
    } as unknown as ExtensionAPI;
    registerTaskFeature(mockPi);
    assert.ok(commands.has("task-search"));
    const selections: Array<number | undefined> = [0, undefined, 1, 0];
    const menus: Array<{ title: string; options: string[] }> = [];
    const notices: Array<{ message: string; level: string }> = [];
    const statuses: Array<string | undefined> = [];
    const ctx = {
      hasUI: true,
      sessionManager: { getSessionDir: () => sessions },
      ui: {
        setStatus(_key: string, value: string | undefined) { statuses.push(value); },
        notify(message: string, level: string) { notices.push({ message, level }); },
        async select(title: string, options: string[]) {
          menus.push({ title, options });
          const index = selections.shift();
          return index === undefined ? undefined : options[index];
        },
      },
    } as unknown as ExtensionCommandContext;
    await commands.get("task-search")!.handler("", ctx);
    assert.deepEqual(menus.map((m) => m.title), [
      "Task Workspaces", "Tasks: /ws/a (read-only)",
      "Task Workspaces", "Tasks: /ws/b (read-only)",
    ]);
    assert.match(menus[0]!.options[0]!, /\/ws\/a \(1\)/);
    assert.match(menus[0]!.options[1]!, /\/ws\/b \(1\)/);
    assert.match(menus[3]!.options[0]!, /✓ T-1 \[completed\] Beta/);
    assert.equal(menus[3]!.options.length, 1);
    assert.ok(notices.some((notice) => notice.level === "warning" && /scan errors/.test(notice.message)));
    assert.match(notices.at(-1)!.message, /Read-only snapshot[\s\S]*session-b[\s\S]*Beta/);
    assert.equal(statuses.at(-1), undefined);
    assert.deepEqual(appended, []);
    assert.equal(await readFile(fileA, "utf8"), originalA);
    assert.equal(await readFile(fileB, "utf8"), originalB);

    await commands.get("task-search")!.handler("", {
      ...ctx, hasUI: false,
    } as ExtensionCommandContext);
    assert.match(notices.at(-1)!.message, /requires an interactive UI/);
    await rm(fileA);
    await rm(fileB);
    await rm(join(sessions, "bad.jsonl"));
    await commands.get("task-search")!.handler("", ctx);
    assert.equal(notices.at(-1)!.message, "No saved tasks found.");
  } finally {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    await rm(root, { recursive: true, force: true });
  }
}

// 4. Native modal owns input, cancels the scan, and handles completion races.
{
  initTheme("dark", false);
  type Component = {
    capturesViewportInput?: boolean;
    render(width: number): string[];
    handleInput(data: string): void;
    dispose(): void;
  };
  function createModalHarness() {
    let component: Component | undefined;
    let renders = 0;
    const ctx = {
      mode: "tui",
      ui: {
        custom(factory: (tui: unknown, theme: unknown, keys: unknown, done: (value: unknown) => void) => Component) {
          return new Promise((resolve) => {
            component = factory(
              { requestRender() { renders++; } },
              { fg(_color: string, text: string) { return text; } },
              {},
              (value) => { component?.dispose(); resolve(value); },
            );
          });
        },
      },
    } as unknown as ExtensionCommandContext;
    return {
      ctx,
      component: () => { assert.ok(component); return component; },
      renders: () => renders,
    };
  }

  const modal = createModalHarness();
  let scanSignal: AbortSignal | undefined;
  let resolveScan!: (value: string) => void;
  const outcome = runTaskBrowseWithLoader(modal.ctx, (signal) => {
    scanSignal = signal;
    return new Promise<string>((resolve) => { resolveScan = resolve; });
  });
  await Promise.resolve();
  assert.equal(modal.component().capturesViewportInput, true);
  const firstFrame = modal.component().render(80).join("\n");
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.notEqual(modal.component().render(80).join("\n"), firstFrame);
  assert.ok(modal.renders() >= 2);
  modal.component().handleInput("unwanted text");
  assert.equal(scanSignal?.aborted, false);
  modal.component().handleInput("\x1b");
  assert.equal(scanSignal?.aborted, true);
  assert.deepEqual(await outcome, { canceled: true });
  resolveScan("late success");
  await Promise.resolve();
  const rendersAfterCancel = modal.renders();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(modal.renders(), rendersAfterCancel, "spinner must stop after cancellation");

  const rejectedCancel = createModalHarness();
  const aborted = runTaskBrowseWithLoader(rejectedCancel.ctx, (signal) =>
    new Promise<string>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  );
  await Promise.resolve();
  rejectedCancel.component().handleInput("\x1b");
  assert.deepEqual(await aborted, { canceled: true });
  await Promise.resolve();

  const success = createModalHarness();
  assert.deepEqual(await runTaskBrowseWithLoader(success.ctx, async () => "found"),
    { canceled: false, value: "found" });
  const failure = createModalHarness();
  const error = new Error("scan failed");
  assert.deepEqual(await runTaskBrowseWithLoader(failure.ctx, async () => { throw error; }),
    { canceled: false, error });
  const undefinedFailure = createModalHarness();
  const failed = await runTaskBrowseWithLoader(undefinedFailure.ctx, async () => { throw undefined; });
  assert.equal("error" in failed, true);
}

console.log("task UI tests passed");
