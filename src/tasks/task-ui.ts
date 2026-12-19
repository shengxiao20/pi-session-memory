import { BorderedLoader } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  TASK_COMMAND_DESCRIPTION,
  TASK_TOOL_NAMES,
} from "../../prompts/tasks.ts";
import {
  CrossSessionTaskSearch,
  defaultTaskSearchRoots,
} from "./task-search.ts";
import {
  formatTaskResumeSnapshot,
  getTaskById,
  listVisibleTasks,
  normalizeTaskId,
  TaskStore,
  updateTask,
} from "./task-state.ts";
import {
  TASK_SNAPSHOT_KIND,
  type Task,
  type TaskStatus,
  type TaskBoardState,
} from "./task-types.ts";

export const TASK_WIDGET_KEY = "pi-tasks:bar" as const;

const TASK_TOOL_NAME_SET = new Set<string>(Object.values(TASK_TOOL_NAMES));

const TASK_ACTIONS = {
  activate: "Focus task",
  pause: "Pause task",
  complete: "Mark completed",
  show: "Show full task snapshot",
  remove: "Cancel task",
} as const;

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, maxLen - 1)}…`;
}

function statusIcon(state: TaskStatus): string {
  switch (state) {
    case "in_progress":
      return "▶";
    case "waiting":
      return "◷";
    case "paused":
      return "⏸";
    case "pending":
      return "○";
    case "completed":
      return "✓";
    case "canceled":
      return "×";
  }
}

function taskIcon(task: Task): string {
  return statusIcon(task.status);
}

/**
 * Format a compact single-line widget displayed above the Pi editor.
 * Returns undefined when no visible tasks exist so the widget stays hidden.
 */
export function formatTaskWidgetLines(
  state: TaskBoardState,
): string[] | undefined {
  const visible = listVisibleTasks(state, {
    includeCompleted: true,
    includeCanceled: false,
  });
  if (visible.length === 0) {
    return undefined;
  }

  const open = visible.filter((task) => task.status !== "completed");
  const waiting = visible.filter((task) => task.status === "paused").length;
  const done = visible.length - open.length;
  const active = state.activeTaskId
    ? getTaskById(state, state.activeTaskId)
    : undefined;

  if (open.length === 0) {
    return [`Tasks: ✓ all ${done} completed  |  /tasks`];
  }

  const focusLabel =
    active && active.status !== "canceled"
      ? `${taskIcon(active)} ${active.id} ${truncate(active.title, 48)}`
      : "(no active task)";

  const counts = `open: ${open.length} (paused: ${waiting}, done: ${done})`;
  return [`Tasks: ${focusLabel}  |  ${counts}  |  /tasks`];
}

export function syncTaskWidget(ctx: ExtensionContext, store: TaskStore): void {
  if (!ctx.ui?.setWidget) {
    return;
  }
  ctx.ui.setWidget(TASK_WIDGET_KEY, formatTaskWidgetLines(store.getState()));
}

function formatTaskOption(task: Task): string {
  const progress = task.progress ? ` — ${truncate(task.progress, 40)}` : "";
  return `${taskIcon(task)} ${task.id} [${task.status}] ${truncate(task.title, 44)}${progress}`;
}

function applyStateChange(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  store: TaskStore,
  taskId: string,
  status?: TaskStatus,
  focus?: boolean,
): Task {
  const result = updateTask(store.getState(), { taskId, status, focus });
  store.replaceState(result.state);
  pi.appendEntry(TASK_SNAPSHOT_KIND, result.state);
  syncTaskWidget(ctx, store);
  return result.task;
}

async function handleTasksCommand(
  args: string,
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  store: TaskStore,
): Promise<void> {
  const trimmed = args.trim();

  // Direct shortcut: /tasks T-2 or /tasks @T-2 switches focus immediately.
  if (trimmed) {
    const cleaned = trimmed.replace(/^[@#]/, "");
    const targetId = normalizeTaskId(cleaned);
    const existing = getTaskById(store.getState(), targetId);
    if (!existing || existing.status === "canceled") {
      ctx.ui.notify(`Task ${targetId} not found.`, "warning");
      return;
    }
    if (existing.status === "completed") {
      ctx.ui.notify(
        `Task ${targetId} is completed and cannot be restarted.`,
        "warning",
      );
      return;
    }
    const updated = applyStateChange(
      pi,
      ctx,
      store,
      existing.id,
      undefined,
      true,
    );
    ctx.ui.notify(
      `Switched active task to ${updated.id}: ${updated.title}`,
      "info",
    );
    return;
  }

  const visible = listVisibleTasks(store.getState(), {
    includeCompleted: true,
    includeCanceled: false,
  });
  if (visible.length === 0) {
    ctx.ui.notify("No tasks in this session yet.", "info");
    return;
  }

  const optionToTask = new Map<string, Task>();
  const options = visible.map((task) => {
    const label = formatTaskOption(task);
    optionToTask.set(label, task);
    return label;
  });

  const chosenLabel = await ctx.ui.select("Session Tasks", options);
  if (!chosenLabel) {
    return;
  }
  const chosenTask = optionToTask.get(chosenLabel);
  if (!chosenTask) {
    return;
  }

  const action = await ctx.ui.select(
    `${chosenTask.id}: ${chosenTask.title}`,
    Object.values(TASK_ACTIONS),
  );
  if (!action) {
    return;
  }

  if (chosenTask.status === "completed" && action !== TASK_ACTIONS.show) {
    ctx.ui.notify(
      `Task ${chosenTask.id} is completed and cannot change state.`,
      "warning",
    );
    return;
  }
  if (action === TASK_ACTIONS.show) {
    ctx.ui.notify(formatTaskResumeSnapshot(chosenTask), "info");
    return;
  }
  if (action === TASK_ACTIONS.activate) {
    const updated = applyStateChange(
      pi,
      ctx,
      store,
      chosenTask.id,
      undefined,
      true,
    );
    ctx.ui.notify(
      `Switched active task to ${updated.id}: ${updated.title}`,
      "info",
    );
    return;
  }
  if (action === TASK_ACTIONS.pause) {
    const result = updateTask(store.getState(), {
      taskId: chosenTask.id,
      status: "paused",
    });
    store.replaceState(result.state);
    pi.appendEntry(TASK_SNAPSHOT_KIND, result.state);
    syncTaskWidget(ctx, store);
    const updated = result.task;
    ctx.ui.notify(`Paused ${updated.id}: ${updated.title}`, "info");
    return;
  }
  if (action === TASK_ACTIONS.complete) {
    const updated = applyStateChange(
      pi,
      ctx,
      store,
      chosenTask.id,
      "completed",
    );
    ctx.ui.notify(`Completed ${updated.id}: ${updated.title}`, "info");
    return;
  }
  if (action === TASK_ACTIONS.remove) {
    const updated = applyStateChange(pi, ctx, store, chosenTask.id, "canceled");
    ctx.ui.notify(`Canceled ${updated.id}: ${updated.title}`, "info");
  }
}

type BrowseOutcome<T> =
  | { canceled: true }
  | { canceled: false; value: T }
  | { canceled: false; error: unknown };

/** Run the scan in a native modal so keys cannot reach the editor. */
export async function runTaskBrowseWithLoader<T>(
  ctx: ExtensionCommandContext,
  browse: (signal: AbortSignal) => Promise<T>,
): Promise<BrowseOutcome<T>> {
  if (ctx.mode !== "tui") {
    ctx.ui.setStatus("task-search", "Scanning saved tasks…");
    try {
      return { canceled: false, value: await browse(new AbortController().signal) };
    } finally {
      ctx.ui.setStatus("task-search", undefined);
    }
  }

  return ctx.ui.custom<BrowseOutcome<T>>((tui, theme, _keys, done) => {
    const loader = new BorderedLoader(tui, theme, "Scanning saved tasks…", {
      cancellable: true,
    });
    let settled = false;
    const finish = (outcome: BrowseOutcome<T>) => {
      if (settled) return;
      settled = true;
      done(outcome);
    };
    loader.onAbort = () => finish({ canceled: true });
    void Promise.resolve()
      .then(() => browse(loader.signal))
      .then((value) => finish({ canceled: false, value }))
      .catch((error: unknown) => {
        if (loader.signal.aborted) finish({ canceled: true });
        else finish({ canceled: false, error });
      })
      .finally(() => loader.dispose());
    return {
      capturesViewportInput: true,
      render: (width) => loader.render(width),
      invalidate: () => loader.invalidate(),
      handleInput: (data) => loader.handleInput(data),
      dispose: () => loader.dispose(),
    };
  });
}

export function registerTaskUi(pi: ExtensionAPI, store: TaskStore): void {
  pi.on("session_start", (_event, ctx) => {
    syncTaskWidget(ctx, store);
  });

  pi.on("session_tree", (_event, ctx) => {
    syncTaskWidget(ctx, store);
  });

  pi.on("session_compact", (_event, ctx) => {
    syncTaskWidget(ctx, store);
  });

  pi.on("before_agent_start", (_event, ctx) => {
    syncTaskWidget(ctx, store);
  });

  pi.on("agent_settled", (_event, ctx) => {
    syncTaskWidget(ctx, store);
  });

  pi.on("tool_result", (event, ctx) => {
    if (TASK_TOOL_NAME_SET.has(event.toolName)) {
      syncTaskWidget(ctx, store);
    }
  });

  const browseSearch = new CrossSessionTaskSearch(() =>
    defaultTaskSearchRoots(sessionDir),
  );
  let sessionDir = "";
  pi.registerCommand("task-search", {
    description: "Browse saved tasks by workspace (read-only).",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) {
        ctx.ui.notify("Task browsing requires an interactive UI.", "warning");
        return;
      }
      sessionDir = ctx.sessionManager.getSessionDir();
      try {
        const outcome = await runTaskBrowseWithLoader(ctx, (signal) =>
          browseSearch.browse(signal),
        );
        if (outcome.canceled) {
          ctx.ui.notify("Task browsing canceled.", "info");
          return;
        }
        if ("error" in outcome) throw outcome.error;
        const result = outcome.value;
        if (result.issues.length) {
          const details = result.issues.slice(0, 3)
            .map((issue) => `${issue.path}: ${issue.error}`).join("\n");
          ctx.ui.notify(
            `Task browsing may be incomplete (${result.issues.length} scan errors):\n${details}`,
            "warning",
          );
        }
        const groups = new Map<string | null, typeof result.hits>();
        for (const hit of result.hits) {
          if (hit.task.status === "canceled") continue;
          const group = groups.get(hit.source.cwd) ?? [];
          group.push(hit);
          groups.set(hit.source.cwd, group);
        }
        const workspaces = [...groups.entries()].sort(([a], [b]) =>
          (a ?? "").localeCompare(b ?? ""),
        );
        if (!workspaces.length) {
          ctx.ui.notify("No saved tasks found.", "info");
          return;
        }
        const workspaceOptions = workspaces.map(([cwd, hits], index) =>
          `${index + 1}. ${(cwd ?? "(unknown workspace)").replace(/[\r\n]/g, " ")} (${hits.length})`,
        );
        while (true) {
          const selected = await ctx.ui.select("Task Workspaces", workspaceOptions);
          if (!selected) return;
          const workspaceIndex = workspaceOptions.indexOf(selected);
          if (workspaceIndex < 0) return;
          const [cwd, hits] = workspaces[workspaceIndex]!;
          const taskOptions = hits.map((hit, index) =>
            `${index + 1}. ${formatTaskOption(hit.task)} · ${hit.source.sessionId} · ${hit.source.snapshotEntryId}`,
          );
          const taskLabel = await ctx.ui.select(
            `Tasks: ${cwd ?? "(unknown workspace)"} (read-only)`,
            taskOptions,
          );
          if (!taskLabel) continue;
          const hit = hits[taskOptions.indexOf(taskLabel)];
          if (!hit) return;
          ctx.ui.notify(
            `Read-only snapshot\nWorkspace: ${cwd ?? "(unknown)"}\n` +
            `Session: ${hit.source.sessionId}\nFile: ${hit.source.sessionFile}\n` +
            `Snapshot: ${hit.source.snapshotEntryId}\n\n${formatTaskResumeSnapshot(hit.task)}`,
            "info",
          );
          return;
        }
      } catch (error) {
        ctx.ui.notify(`Cannot browse tasks: ${String(error)}`, "error");
      }
    },
  });

  pi.registerCommand("tasks", {
    description: TASK_COMMAND_DESCRIPTION,
    handler: async (args, ctx) => {
      await handleTasksCommand(args, pi, ctx, store);
    },
  });
}
