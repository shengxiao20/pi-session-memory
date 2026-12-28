export type TaskStatus =
  "pending" | "in_progress" | "waiting" | "paused" | "completed" | "canceled";

export interface GroundedFactInput {
  key: string;
  value: string;
  source: string;
}

export interface GroundedFact extends GroundedFactInput {
  recordedAt: string;
}

/** Preserves the original meaning when legacy status cannot be determined. */
export interface LegacyStatus {
  sourceFormat: "flat" | "a2a-0.3" | "a2a-1.0";
  state: string;
  localPhase?: string;
  needsReview: boolean;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  progress: string;
  constraints: string[];
  facts: GroundedFact[];
  references: string[];
  blockedBy: string[];
  subagentId: string | null;
  createdAt: string;
  updatedAt: string;
  legacyStatus?: LegacyStatus;
}

export interface TaskBoardState {
  nextId: number;
  activeTaskId: string | null;
  tasks: Task[];
}

export const TASK_SNAPSHOT_KIND = "pi-tasks:snapshot" as const;
export type TaskToolAction = "create" | "list" | "get" | "update";
export interface TaskSnapshotDetails {
  kind: typeof TASK_SNAPSHOT_KIND;
  action: TaskToolAction;
  taskId?: string;
  state: TaskBoardState;
}

export interface CreateTaskInput {
  title: string;
  description: string;
  status?: Exclude<TaskStatus, "canceled">;
  progress?: string;
  constraints?: string[];
  references?: string[];
  facts?: GroundedFactInput[];
  blockedBy?: string[];
  subagentId?: string | null;
}

export interface UpdateTaskInput {
  taskId: string;
  title?: string;
  description?: string;
  status?: TaskStatus;
  focus?: boolean;
  progress?: string;
  subagentId?: string | null;
  addConstraints?: string[];
  addReferences?: string[];
  addFacts?: GroundedFactInput[];
  addBlockedBy?: string[];
  removeBlockedBy?: string[];
}
