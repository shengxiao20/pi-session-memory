export const SUBAGENT_TOOL_NAMES = {
  subagentSpawn: "subagent_spawn",
  subagentStatus: "subagent_status",
  subagentCancel: "subagent_cancel",
  subagentCleanup: "subagent_cleanup",
} as const;

export interface SubagentToolPrompt {
  description: string;
  promptSnippet: string;
  promptGuidelines: string[];
}

export const SUBAGENT_TOOL_PROMPTS: Record<
  (typeof SUBAGENT_TOOL_NAMES)[keyof typeof SUBAGENT_TOOL_NAMES],
  SubagentToolPrompt
> = {
  subagent_spawn: {
    description:
      "Spawn one or more asynchronous background subagents with the same " +
      "configuration, model, and tools as the main Pi agent. Returns " +
      "immediately without blocking; completed subagents automatically " +
      "notify the main agent via an event-driven followUp message.",
    promptSnippet:
      "Spawn async background subagents (with git worktree for code edits).",
    promptGuidelines: [
      "Prefer codemode for deterministic multi-tool batching or output " +
        "filtering; use subagent_spawn when work needs independent " +
        "reasoning, multi-turn debugging, context isolation, or parallel " +
        "code edits.",
      "When appropriate, split independent work into tasks with task_create " +
        "and dispatch them in parallel via subagent_spawn.",
      "For any background subagent that modifies code, always set " +
        "worktree: true so it edits in an isolated git worktree branch.",
      "subagent_spawn is non-blocking; continue assisting the user and " +
        "wait for the automatic followUp callback when each subagent " +
        "finishes.",
      "When a worktree subagent completes, review its diff and tests, " +
        "merge or resolve conflicts into the main branch, clean up with " +
        "subagent_cleanup, and update the linked task with task_update.",
    ],
  },
  subagent_status: {
    description:
      "Inspect status, elapsed time, activity, worktree info, and output " +
      "of background subagent jobs.",
    promptSnippet: "Inspect background subagent job status and output.",
    promptGuidelines: [
      "Use subagent_status only when checking progress or reading output " +
        "before or after a callback; normal completion delivers a followUp " +
        "automatically.",
    ],
  },
  subagent_cancel: {
    description:
      "Cancel a queued or running background subagent job and terminate " +
      "its subprocess.",
    promptSnippet: "Cancel a running or queued background subagent.",
    promptGuidelines: [
      "Use subagent_cancel if a background subagent is no longer needed " +
        "or stuck; optionally set cleanup_worktree: true to remove its " +
        "temporary worktree.",
    ],
  },
  subagent_cleanup: {
    description:
      "Remove the temporary git worktree directory and branch created for " +
      "a finished, failed, or canceled subagent job after review/merge.",
    promptSnippet: "Clean up a subagent git worktree and temporary branch.",
    promptGuidelines: [
      "Call subagent_cleanup only after reviewing and merging (or " +
        "discarding) changes from a worktree subagent.",
    ],
  },
};

export const SUBAGENT_PARAMETER_HELP = {
  tasks: "One or more background tasks to dispatch asynchronously.",
  task: "Complete self-contained instructions for the background subagent.",
  cwd: "Working directory for the subagent; defaults to current cwd.",
  worktree:
    "Create an isolated git worktree and branch for this subagent. " +
    "Required when modifying code so edits never collide with the main " +
    "workspace.",
  taskId:
    "Optional local task ID (e.g. T-2) from task_create to associate with " +
    "this subagent and include in its completion callback.",
  label: "Optional short label to identify this subagent in status displays.",
  jobId: "Background subagent job ID (e.g. sub-1). Omit to list all jobs.",
  cancelJobId: "Background subagent job ID to cancel.",
  cleanupWorktree:
    "When true, also remove the job's temporary git worktree and branch.",
  cleanupJobId: "Finished subagent job ID whose worktree should be removed.",
  deleteBranch:
    "When true (default), also delete the temporary git branch created " +
    "for the worktree.",
} as const;

export function formatWorktreeTaskPreface(
  branch: string,
  worktreePath: string,
): string {
  return (
    `[Isolated Git Worktree]\n` +
    `You are working inside an isolated git worktree at ${worktreePath} ` +
    `on branch ${branch}.\n` +
    `Make all edits and run verification in this worktree. When finished, ` +
    `commit your verified changes to branch ${branch} so the main agent ` +
    `can review and merge cleanly.\n\n`
  );
}

export interface SubagentCallbackInput {
  jobId: string;
  label?: string;
  linkedTaskId?: string;
  status: "completed" | "failed";
  durationSeconds: number;
  turns: number;
  finalOutput: string;
  errorMessage?: string;
  worktree?: {
    branch: string;
    worktreePath: string;
    commitsAhead: string[];
    diffStat: string;
    statusShort: string;
  };
}

export function formatSubagentCallbackMessage(
  input: SubagentCallbackInput,
): string {
  const headerParts = [
    `[Background Subagent ${input.status.toUpperCase()}] ${input.jobId}`,
  ];
  if (input.label) headerParts.push(`(${input.label})`);
  if (input.linkedTaskId) headerParts.push(`[Task ${input.linkedTaskId}]`);

  const lines: string[] = [
    headerParts.join(" "),
    `Duration: ${input.durationSeconds.toFixed(1)}s | Turns: ${input.turns}`,
  ];

  if (input.worktree) {
    lines.push(
      "",
      "Git Worktree Summary:",
      `- Branch: ${input.worktree.branch}`,
      `- Path: ${input.worktree.worktreePath}`,
      `- Commits ahead: ${input.worktree.commitsAhead.length}`,
    );
    if (input.worktree.commitsAhead.length > 0) {
      for (const commit of input.worktree.commitsAhead) {
        lines.push(`  * ${commit}`);
      }
    }
    if (input.worktree.diffStat) {
      lines.push("", "Diff stat:", input.worktree.diffStat);
    }
    if (input.worktree.statusShort) {
      lines.push("", "Uncommitted status:", input.worktree.statusShort);
    }
    lines.push(
      "",
      "Next steps for main agent: review the worktree diff/tests, " +
        `merge branch ${input.worktree.branch} (or resolve conflicts), ` +
        `then call subagent_cleanup for ${input.jobId}` +
        (input.linkedTaskId
          ? ` and update ${input.linkedTaskId} via task_update.`
          : "."),
    );
  } else if (input.linkedTaskId) {
    lines.push(
      "",
      `Next step for main agent: review the result and update ` +
        `${input.linkedTaskId} via task_update.`,
    );
  }

  if (input.errorMessage) {
    lines.push("", "Error:", input.errorMessage);
  }

  lines.push("", "Subagent output:", input.finalOutput || "(no output)");
  return lines.join("\n");
}
