import type {
  ContextEvent,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { TASK_CONTEXT_NOTICE } from "../../prompts/tasks.ts";
import {
  beginTurnTaskLifecycle,
  formatTaskResumeSnapshot,
  getTaskById,
  listVisibleTasks,
  normalizeTaskId,
  TaskStore,
  type SessionEntryLike,
} from "./task-state.ts";
import {
  TASK_SNAPSHOT_KIND,
  type Task,
  type TaskBoardState,
} from "./task-types.ts";

export const TASK_CONTEXT_TYPE = "pi-tasks/context" as const;

const EXPLICIT_TASK_REF_PATTERN =
  /(?<![A-Za-z0-9._+-])[@#](T-\d+)(?![A-Za-z0-9_.-])/gi;

/**
 * Extract explicit @T-N or #T-N task references from user input.
 * Avoids false positives inside emails/domains such as user@T-1.com.
 */
export function extractTaskReferences(text: string): string[] {
  const seen = new Set<string>();
  const refs: string[] = [];
  EXPLICIT_TASK_REF_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = EXPLICIT_TASK_REF_PATTERN.exec(text)) !== null) {
    const id = normalizeTaskId(match[1] ?? "");
    if (id && !seen.has(id)) {
      seen.add(id);
      refs.push(id);
    }
  }
  return refs;
}

function formatOpenTaskIndexLine(
  task: Task,
  activeTaskId: string | null,
): string {
  const activeMarker = task.id === activeTaskId ? " [ACTIVE]" : "";
  const subagentMarker = task.subagentId
    ? ` [subagent: ${task.subagentId}]`
    : "";
  const blocked =
    task.blockedBy.length > 0
      ? ` (blocked_by: ${task.blockedBy.join(", ")})`
      : "";
  const progress = task.progress ? ` — ${task.progress}` : "";
  return `- ${task.id}${activeMarker}${subagentMarker} [${task.status}] ${task.title}${blocked}${progress}`;
}

/**
 * Build transient model-facing task context for the current LLM call.
 * Returns null when no tasks exist and no explicit references were made.
 */
export function buildTaskContextContent(
  state: TaskBoardState,
  explicitRefs: readonly string[] = [],
): string | null {
  const visible = listVisibleTasks(state, {
    includeCompleted: true,
    includeCanceled: false,
  });
  if (visible.length === 0 && explicitRefs.length === 0) {
    return null;
  }

  const openTasks = visible.filter((task) => task.status !== "completed");
  const completedCount = visible.length - openTasks.length;

  const sections: string[] = ["[SESSION TASK BOARD]", TASK_CONTEXT_NOTICE, ""];

  if (openTasks.length > 0) {
    sections.push("Open Tasks:");
    for (const task of openTasks) {
      sections.push(formatOpenTaskIndexLine(task, state.activeTaskId));
    }
  } else {
    sections.push("Open Tasks: (none)");
  }

  if (completedCount > 0) {
    sections.push(`Completed Tasks: ${completedCount} (use task_list to view)`);
  }

  const hydratedIds = new Set<string>();
  const missingRefs: string[] = [];

  if (explicitRefs.length > 0) {
    for (const ref of explicitRefs) {
      const target = getTaskById(state, ref);
      if (!target || target.status === "canceled") {
        missingRefs.push(ref);
      } else {
        hydratedIds.add(target.id);
      }
    }
  } else if (state.activeTaskId) {
    const active = getTaskById(state, state.activeTaskId);
    if (active && active.status !== "canceled") {
      hydratedIds.add(active.id);
    }
  }

  if (missingRefs.length > 0) {
    sections.push(
      "",
      `Unresolved Explicit References: ${missingRefs.join(", ")} (not found; ask user to clarify or check task_list).`,
    );
  }

  if (hydratedIds.size > 0) {
    sections.push("", "Task Snapshots:");
    for (const id of hydratedIds) {
      const task = getTaskById(state, id);
      if (task) {
        sections.push("", formatTaskResumeSnapshot(task));
      }
    }
  }

  return sections.join("\n");
}

/**
 * Inject a single transient task-board custom message at the tail of the
 * request messages so earlier conversation history keeps prompt cache hits
 * and stale task-board injections never accumulate.
 */
export function injectTaskContext(
  messages: ContextEvent["messages"],
  state: TaskBoardState,
  explicitRefs: readonly string[] = [],
): ContextEvent["messages"] {
  const projected = messages.filter(
    (message) =>
      message.role !== "custom" || message.customType !== TASK_CONTEXT_TYPE,
  );
  const content = buildTaskContextContent(state, explicitRefs);
  if (!content) {
    return projected;
  }
  return [
    ...projected,
    {
      role: "custom",
      customType: TASK_CONTEXT_TYPE,
      display: false,
      timestamp: Date.now(),
      content,
    },
  ];
}

function syncStoreFromSession(store: TaskStore, ctx: ExtensionContext): void {
  const branch = ctx.sessionManager.getBranch() as readonly SessionEntryLike[];
  store.syncFromEntries(branch);
}

export function registerTaskLifecycle(
  pi: ExtensionAPI,
  store: TaskStore,
): void {
  let pendingExplicitRefs: string[] = [];

  pi.on("session_start", (_event, ctx) => {
    pendingExplicitRefs = [];
    syncStoreFromSession(store, ctx);
  });

  pi.on("session_tree", (_event, ctx) => {
    pendingExplicitRefs = [];
    syncStoreFromSession(store, ctx);
  });

  pi.on("session_compact", () => {
    const state = store.getState();
    if (state.tasks.length > 0) {
      pi.appendEntry(TASK_SNAPSHOT_KIND, state);
    }
  });

  pi.on("input", (event) => {
    pendingExplicitRefs = extractTaskReferences(event.text);
    return { action: "continue" };
  });

  // An explicit reference selects focus without changing the task status.
  pi.on("before_agent_start", () => {
    const res = beginTurnTaskLifecycle(store.getState(), pendingExplicitRefs);
    if (res.changed) {
      store.replaceState(res.state);
      pi.appendEntry(TASK_SNAPSHOT_KIND, res.state);
    }
  });

  pi.on("context", (event) => {
    const messages = injectTaskContext(
      event.messages,
      store.getState(),
      pendingExplicitRefs,
    );
    return { messages };
  });

  // A completed turn is not a task pause, completion, or waiting state.
  pi.on("agent_settled", () => {
    pendingExplicitRefs = [];
  });
}
