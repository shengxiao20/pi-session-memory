import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { formatSubagentCallbackMessage } from "../../prompts/subagents.ts";
import { isSubagentEnabled } from "../settings/config.ts";
import { getTaskById, type TaskStore, updateTask } from "../tasks/task-state.ts";
import { TASK_SNAPSHOT_KIND } from "../tasks/task-types.ts";
import { SubagentManager } from "./subagent-manager.ts";
import { isInsideSubagent } from "./subagent-runner.ts";
import { createSubagentTools } from "./subagent-tools.ts";
import {
  SUBAGENT_CALLBACK_MESSAGE_TYPE,
  type SubagentJob,
  type SubagentRunner,
} from "./subagent-types.ts";
import {
  registerSubagentMessageRenderer,
  updateSubagentStatusBar,
} from "./subagent-ui.ts";

export interface RegisterSubagentOptions {
  env?: NodeJS.ProcessEnv;
  maxConcurrency?: number;
  runner?: SubagentRunner;
  isEnabled?: () => boolean;
  taskStore?: TaskStore;
}

/**
 * Asynchronous isomorphic subagent feature with git worktree isolation and
 * event-driven followUp callbacks into the main Pi session.
 */
export function registerSubagentFeature(
  pi: ExtensionAPI,
  options: RegisterSubagentOptions = {},
): SubagentManager | null {
  const env = options.env ?? process.env;
  // Prevent recursive spawning inside child subagent processes.
  if (isInsideSubagent(env)) {
    return null;
  }

  const checkEnabled = options.isEnabled ?? (() => isSubagentEnabled(env));
  // Skip tool registration when disabled so main-session prompt tokens stay lean.
  if (!checkEnabled()) {
    return null;
  }

  let activeSessionId: string | null = null;
  let latestCtx: ExtensionContext | null = null;
  const taskStore = options.taskStore;

  const persistTaskState = (): void => {
    if (!taskStore) return;
    if (typeof pi.appendEntry === "function") {
      pi.appendEntry(TASK_SNAPSHOT_KIND, taskStore.getState());
    }
  };

  const syncTaskSubagent = (
    taskId: string | undefined,
    subagentId: string | null,
    expectedCurrentId?: string,
  ): void => {
    if (!taskStore || !taskId) return;
    const state = taskStore.getState();
    const task = getTaskById(state, taskId);
    if (!task) return;
    if (expectedCurrentId !== undefined && task.subagentId !== expectedCurrentId) {
      return;
    }
    if (task.subagentId === subagentId) return;
    try {
      const updated = updateTask(state, { taskId: task.id, subagentId });
      taskStore.replaceState(updated.state);
      persistTaskState();
    } catch {
      // Never block subagent lifecycle if a task cannot be updated.
    }
  };

  const clearStaleTaskSubagents = (): void => {
    if (!taskStore) return;
    let state = taskStore.getState();
    let changed = false;
    for (const task of state.tasks) {
      if (!task.subagentId) continue;
      const liveJob = manager.getJob(task.subagentId);
      const isLive =
        liveJob !== undefined &&
        (liveJob.status === "running" || liveJob.status === "queued");
      if (!isLive) {
        try {
          state = updateTask(state, {
            taskId: task.id,
            subagentId: null,
          }).state;
          changed = true;
        } catch {
          // Ignore tasks that cannot be updated.
        }
      }
    }
    if (changed) {
      taskStore.replaceState(state);
      persistTaskState();
    }
  };

  const deliverCallback = (job: SubagentJob): void => {
    if (job.status !== "completed" && job.status !== "failed") return;
    syncTaskSubagent(job.linkedTaskId, null, job.id);
    if (activeSessionId && job.sessionId !== activeSessionId) {
      return;
    }

    const durationSeconds = job.startedAt
      ? ((job.finishedAt ?? Date.now()) - job.startedAt) / 1000
      : 0;

    const content = formatSubagentCallbackMessage({
      jobId: job.id,
      label: job.label,
      linkedTaskId: job.linkedTaskId,
      status: job.status,
      durationSeconds,
      turns: job.turns,
      finalOutput: job.finalOutput,
      errorMessage: job.errorMessage,
      worktree: job.worktreeSummary,
    });

    pi.sendMessage(
      {
        customType: SUBAGENT_CALLBACK_MESSAGE_TYPE,
        content,
        display: true,
        details: {
          jobId: job.id,
          label: job.label,
          linkedTaskId: job.linkedTaskId,
          status: job.status,
          durationSeconds,
          branch: job.worktree?.branch,
          worktreePath: job.worktree?.worktreePath,
        },
      },
      {
        triggerTurn: true,
        deliverAs: "followUp",
      },
    );
  };

  const manager = new SubagentManager({
    maxConcurrency: options.maxConcurrency ?? 4,
    runner: options.runner,
    onJobSettled: deliverCallback,
    onStateChange: (activeCount, queuedCount) => {
      updateSubagentStatusBar(latestCtx, activeCount, queuedCount);
    },
  });

  registerSubagentMessageRenderer(pi);
  for (const tool of createSubagentTools(pi, manager, {
    isEnabled: checkEnabled,
    onJobSpawned: (job) => {
      syncTaskSubagent(job.linkedTaskId, job.id);
    },
    onJobCanceled: (job) => {
      syncTaskSubagent(job.linkedTaskId, null, job.id);
    },
  })) {
    pi.registerTool(tool);
  }

  const syncContext = (ctx: ExtensionContext) => {
    latestCtx = ctx;
    activeSessionId = ctx.sessionManager.getSessionId();
  };

  pi.on("session_start", (_event, ctx) => {
    syncContext(ctx);
    clearStaleTaskSubagents();
  });

  pi.on("session_shutdown", () => {
    manager.shutdown();
  });

  return manager;
}
