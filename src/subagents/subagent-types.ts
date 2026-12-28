export const SUBAGENT_CALLBACK_MESSAGE_TYPE = "async-subagent-result";
export const PI_SUBAGENT_DEPTH_ENV = "PI_SUBAGENT_DEPTH";

export type SubagentJobStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "canceled";

export interface SubagentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
}

export interface SubagentWorktreeInfo {
  repoRoot: string;
  worktreePath: string;
  branch: string;
  baseCommit: string;
  cleanedUp: boolean;
}

export interface SubagentWorktreeSummary {
  branch: string;
  worktreePath: string;
  commitsAhead: string[];
  diffStat: string;
  statusShort: string;
}

export interface SubagentSpawnRequest {
  task: string;
  cwd?: string;
  worktree?: boolean;
  linkedTaskId?: string;
  label?: string;
}

export interface SubagentSpawnContext {
  cwd: string;
  sessionId: string;
  model?: string;
  thinkingLevel?: string;
}

export interface SubagentRunnerInput {
  jobId: string;
  prompt: string;
  cwd: string;
  model?: string;
  thinkingLevel?: string;
  signal: AbortSignal;
  onProgress?: (update: {
    turns: number;
    lastActivity?: string;
    usage: SubagentUsage;
  }) => void;
}

export interface SubagentRunnerResult {
  exitCode: number;
  finalOutput: string;
  stderr: string;
  turns: number;
  usage: SubagentUsage;
  stopReason?: string;
  errorMessage?: string;
  aborted: boolean;
}

export type SubagentRunner = (
  input: SubagentRunnerInput,
) => Promise<SubagentRunnerResult>;

export interface SubagentJob {
  id: string;
  label?: string;
  linkedTaskId?: string;
  sessionId: string;
  task: string;
  cwd: string;
  effectiveCwd: string;
  model?: string;
  thinkingLevel?: string;
  status: SubagentJobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  turns: number;
  lastActivity?: string;
  usage: SubagentUsage;
  finalOutput: string;
  stderr: string;
  errorMessage?: string;
  worktree?: SubagentWorktreeInfo;
  worktreeSummary?: SubagentWorktreeSummary;
}
