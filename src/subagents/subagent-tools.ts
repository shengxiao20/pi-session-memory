import {
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  SUBAGENT_PARAMETER_HELP as help,
  SUBAGENT_TOOL_NAMES,
  SUBAGENT_TOOL_PROMPTS,
} from "../../prompts/subagents.ts";
import type { SubagentManager } from "./subagent-manager.ts";
import type { SubagentJob } from "./subagent-types.ts";

const SpawnTaskItemSchema = Type.Object({
  task: Type.String({ minLength: 1, description: help.task }),
  cwd: Type.Optional(Type.String({ minLength: 1, description: help.cwd })),
  worktree: Type.Optional(Type.Boolean({ description: help.worktree })),
  task_id: Type.Optional(
    Type.String({ minLength: 1, description: help.taskId }),
  ),
  label: Type.Optional(Type.String({ minLength: 1, description: help.label })),
});

function projectJob(job: SubagentJob) {
  const durationSeconds = job.startedAt
    ? Number((((job.finishedAt ?? Date.now()) - job.startedAt) / 1000).toFixed(1))
    : 0;
  return {
    id: job.id,
    ...(job.label ? { label: job.label } : {}),
    ...(job.linkedTaskId ? { task_id: job.linkedTaskId } : {}),
    status: job.status,
    cwd: job.effectiveCwd,
    duration_seconds: durationSeconds,
    turns: job.turns,
    ...(job.lastActivity ? { last_activity: job.lastActivity } : {}),
    ...(job.worktree
      ? {
          worktree: {
            branch: job.worktree.branch,
            path: job.worktree.worktreePath,
            cleaned_up: job.worktree.cleanedUp,
          },
        }
      : {}),
    ...(job.worktreeSummary ? { worktree_summary: job.worktreeSummary } : {}),
    ...(job.errorMessage ? { error: job.errorMessage } : {}),
    ...(job.finalOutput ? { output: job.finalOutput } : {}),
  };
}

type ProjectedSubagentJob = ReturnType<typeof projectJob>;

interface SubagentStatusDetails {
  kind: "async-subagent-status";
  found?: boolean;
  job?: ProjectedSubagentJob;
  jobs?: ProjectedSubagentJob[];
}

export function createSubagentTools(
  pi: ExtensionAPI,
  manager: SubagentManager,
  options?: {
    isEnabled?: () => boolean;
    onJobSpawned?: (job: SubagentJob) => void;
    onJobCanceled?: (job: SubagentJob) => void;
  },
): ToolDefinition[] {
  return [
    defineTool({
      name: SUBAGENT_TOOL_NAMES.subagentSpawn,
      label: "Spawn background subagent",
      ...SUBAGENT_TOOL_PROMPTS.subagent_spawn,
      parameters: Type.Object({
        tasks: Type.Array(SpawnTaskItemSchema, {
          minItems: 1,
          maxItems: 8,
          description: help.tasks,
        }),
      }),
      async execute(_id, params, _signal, _onUpdate, ctx) {
        if (options?.isEnabled && !options.isEnabled()) {
          return {
            content: [
              {
                type: "text",
                text: "Async subagents are disabled (subagentEnable is false). Enable subagentEnable in /pi-session-memory → Edit configuration or set PI_SESSION_MEMORY_SUBAGENT_ENABLE=true.",
              },
            ],
            details: {
              kind: "async-subagent-spawn",
              jobs: [] as ProjectedSubagentJob[],
            },
            isError: true,
          };
        }
        const model = ctx.model
          ? `${ctx.model.provider}/${ctx.model.id}`
          : undefined;
        const thinkingLevel = pi.getThinkingLevel?.() ?? undefined;
        const sessionId = ctx.sessionManager.getSessionId();

        const jobs = await manager.spawn(
          params.tasks.map((item) => ({
            task: item.task,
            cwd: item.cwd,
            worktree: item.worktree,
            linkedTaskId: item.task_id,
            label: item.label,
          })),
          {
            cwd: ctx.cwd,
            sessionId,
            model,
            thinkingLevel,
          },
        );

        for (const job of jobs) {
          options?.onJobSpawned?.(job);
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  dispatched: jobs.map(projectJob),
                  note: "Subagents are running asynchronously in the background. You will receive an automatic followUp message when each finishes.",
                },
                null,
                2,
              ),
            },
          ],
          details: {
            kind: "async-subagent-spawn",
            jobs: jobs.map(projectJob),
          },
        };
      },
    }),
    defineTool({
      name: SUBAGENT_TOOL_NAMES.subagentStatus,
      label: "Subagent status",
      ...SUBAGENT_TOOL_PROMPTS.subagent_status,
      parameters: Type.Object({
        job_id: Type.Optional(
          Type.String({ minLength: 1, description: help.jobId }),
        ),
      }),
      async execute(_id, params) {
        if (params.job_id) {
          const job = manager.getJob(params.job_id);
          if (!job) {
            const details: SubagentStatusDetails = {
              kind: "async-subagent-status",
              found: false,
            };
            return {
              content: [
                {
                  type: "text",
                  text: `Unknown subagent job: "${params.job_id}".`,
                },
              ],
              details,
              isError: true,
            };
          }
          const projected = projectJob(job);
          const details: SubagentStatusDetails = {
            kind: "async-subagent-status",
            found: true,
            job: projected,
          };
          return {
            content: [{ type: "text", text: JSON.stringify(projected, null, 2) }],
            details,
          };
        }

        const jobs = manager.listJobs().map(projectJob);
        const details: SubagentStatusDetails = {
          kind: "async-subagent-status",
          jobs,
        };
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ total: jobs.length, jobs }, null, 2),
            },
          ],
          details,
        };
      },
    }),
    defineTool({
      name: SUBAGENT_TOOL_NAMES.subagentCancel,
      label: "Cancel subagent",
      ...SUBAGENT_TOOL_PROMPTS.subagent_cancel,
      parameters: Type.Object({
        job_id: Type.String({ minLength: 1, description: help.cancelJobId }),
        cleanup_worktree: Type.Optional(
          Type.Boolean({ description: help.cleanupWorktree }),
        ),
      }),
      async execute(_id, params) {
        const job = await manager.cancel(params.job_id, {
          cleanupWorktree: params.cleanup_worktree,
        });
        options?.onJobCanceled?.(job);
        const projected = projectJob(job);
        return {
          content: [{ type: "text", text: JSON.stringify(projected, null, 2) }],
          details: { kind: "async-subagent-cancel", job: projected },
        };
      },
    }),
    defineTool({
      name: SUBAGENT_TOOL_NAMES.subagentCleanup,
      label: "Clean up subagent worktree",
      ...SUBAGENT_TOOL_PROMPTS.subagent_cleanup,
      parameters: Type.Object({
        job_id: Type.String({ minLength: 1, description: help.cleanupJobId }),
        delete_branch: Type.Optional(
          Type.Boolean({ default: true, description: help.deleteBranch }),
        ),
      }),
      async execute(_id, params) {
        const job = await manager.cleanup(params.job_id, {
          deleteBranch: params.delete_branch ?? true,
        });
        const projected = projectJob(job);
        return {
          content: [{ type: "text", text: JSON.stringify(projected, null, 2) }],
          details: { kind: "async-subagent-cleanup", job: projected },
        };
      },
    }),
  ];
}
