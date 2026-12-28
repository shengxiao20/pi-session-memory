import {
  TASK_SNAPSHOT_KIND,
  type CreateTaskInput,
  type GroundedFact,
  type GroundedFactInput,
  type LegacyStatus,
  type Task,
  type TaskBoardState,
  type TaskStatus,
  type UpdateTaskInput,
} from "./task-types.ts";

export interface SessionEntryLike {
  type?: string;
  customType?: string;
  data?: unknown;
  message?: { role?: string; details?: unknown };
}

export function createEmptyTaskBoard(): TaskBoardState {
  return { nextId: 1, activeTaskId: null, tasks: [] };
}

export function cloneTaskBoard(state: TaskBoardState): TaskBoardState {
  return structuredClone(state);
}

export function normalizeTaskId(raw: string): string {
  const id = raw.trim().toUpperCase();
  return /^\d+$/.test(id) ? `T-${id}` : id;
}

export function normalizeTaskState(raw: string): TaskStatus {
  switch (raw.trim().toLowerCase()) {
    case "pending":
    case "submitted":
    case "task_state_submitted":
      return "pending";
    case "in_progress":
    case "working":
    case "task_state_working":
      return "in_progress";
    case "waiting":
      return "waiting";
    case "paused":
      return "paused";
    case "completed":
    case "task_state_completed":
      return "completed";
    case "canceled":
    case "cancelled":
    case "deleted":
    case "task_state_canceled":
      return "canceled";
    default:
      throw new Error(`Unsupported task status: ${raw}`);
  }
}

export function normalizeSubagentId(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}
function factsValid(value: unknown): value is GroundedFact[] {
  return (
    Array.isArray(value) &&
    value.every(
      (f) =>
        isRecord(f) &&
        typeof f.key === "string" &&
        typeof f.value === "string" &&
        typeof f.source === "string" &&
        typeof f.recordedAt === "string",
    )
  );
}
function validTask(value: unknown): value is Task {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.description === "string" &&
    typeof value.status === "string" &&
    [
      "pending",
      "in_progress",
      "waiting",
      "paused",
      "completed",
      "canceled",
    ].includes(value.status) &&
    typeof value.progress === "string" &&
    strings(value.constraints) &&
    factsValid(value.facts) &&
    strings(value.references) &&
    strings(value.blockedBy) &&
    (value.subagentId === null || typeof value.subagentId === "string") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (value.legacyStatus === undefined ||
      (isRecord(value.legacyStatus) &&
        ["flat", "a2a-0.3", "a2a-1.0"].includes(
          String(value.legacyStatus.sourceFormat),
        ) &&
        typeof value.legacyStatus.state === "string" &&
        (value.legacyStatus.localPhase === undefined ||
          typeof value.legacyStatus.localPhase === "string") &&
        typeof value.legacyStatus.needsReview === "boolean"))
  );
}
function validBoard(value: unknown): value is TaskBoardState {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.nextId) &&
    Number(value.nextId) > 0 &&
    (value.activeTaskId === null || typeof value.activeTaskId === "string") &&
    Array.isArray(value.tasks) &&
    value.tasks.every(validTask)
  );
}

function legacyStatus(
  raw: string,
  format: LegacyStatus["sourceFormat"],
  phase?: string,
): { status: TaskStatus; legacyStatus: LegacyStatus } {
  // Earlier implementations used input-required/paused for automatic suspension.
  // Do not claim it really awaited input or was explicitly paused.
  const ambiguous = [
    "input-required",
    "input_required",
    "task_state_input_required",
    "paused",
  ].includes(raw.toLowerCase());
  return {
    status: ambiguous ? "pending" : normalizeTaskState(raw),
    legacyStatus: {
      sourceFormat: format,
      state: raw,
      ...(phase ? { localPhase: phase } : {}),
      needsReview: ambiguous || phase === "paused",
    },
  };
}

function migrateBoard(value: unknown): TaskBoardState | null {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.nextId) ||
    Number(value.nextId) < 1 ||
    !(value.activeTaskId === null || typeof value.activeTaskId === "string") ||
    !Array.isArray(value.tasks)
  )
    return null;
  if (validBoard(value)) return cloneTaskBoard(value);
  try {
    const tasks: Task[] = value.tasks.map((raw: unknown) => {
      if (!isRecord(raw) || typeof raw.id !== "string")
        throw new Error("Invalid task");
      if (validTask({ ...raw, subagentId: raw.subagentId ?? null })) {
        return {
          ...(structuredClone(raw) as unknown as Task),
          subagentId: normalizeSubagentId(
            typeof raw.subagentId === "string" ? raw.subagentId : null,
          ),
        };
      }
      const flat = typeof raw.status === "string";
      const meta = flat ? raw : raw.metadata;
      const oldStatus = flat
        ? raw.status
        : isRecord(raw.status)
          ? raw.status.state
          : undefined;
      const updatedAt = flat
        ? raw.updatedAt
        : isRecord(raw.status)
          ? raw.status.timestamp
          : undefined;
      const format: LegacyStatus["sourceFormat"] = flat
        ? "flat"
        : raw.kind === "task"
          ? "a2a-0.3"
          : "a2a-1.0";
      if (
        !isRecord(meta) ||
        typeof oldStatus !== "string" ||
        typeof updatedAt !== "string" ||
        typeof meta.subject !== "string" ||
        typeof meta.description !== "string" ||
        !strings(meta.constraints) ||
        !factsValid(meta.facts) ||
        !strings(meta.blockedBy) ||
        !strings(meta.blocks) ||
        typeof meta.createdAt !== "string" ||
        typeof meta.progressSummary !== "string" ||
        !Array.isArray(raw.artifacts)
      )
        throw new Error("Invalid legacy task");
      const references: string[] = [];
      for (const artifact of raw.artifacts) {
        if (typeof artifact === "string") references.push(artifact);
        else if (
          isRecord(artifact) &&
          typeof artifact.name === "string" &&
          Array.isArray(artifact.parts) &&
          artifact.parts.every(
            (part) => isRecord(part) && typeof part.text === "string",
          )
        ) {
          // Retain all distinct text, not just the first part.
          references.push(
            artifact.name,
            ...artifact.parts.map((part) => String(part.text)),
          );
        } else throw new Error("Invalid legacy artifact");
      }
      return {
        id: raw.id,
        title: meta.subject,
        description: meta.description,
        ...legacyStatus(
          oldStatus,
          format,
          typeof meta.localPhase === "string" ? meta.localPhase : undefined,
        ),
        progress: meta.progressSummary,
        constraints: [...meta.constraints],
        facts: structuredClone(meta.facts),
        references: dedupeStrings([], references),
        blockedBy: [...meta.blockedBy],
        subagentId: null,
        createdAt: meta.createdAt,
        updatedAt,
      };
    });
    const activeTaskId = value.activeTaskId as string | null;
    return { nextId: Number(value.nextId), activeTaskId, tasks };
  } catch {
    return null;
  }
}

export function taskSnapshotFromEntry(
  entry: SessionEntryLike,
): TaskBoardState | null {
  let data: unknown;
  if (entry.type === "message" && entry.message?.role === "toolResult") {
    const details = entry.message.details;
    if (isRecord(details) && details.kind === TASK_SNAPSHOT_KIND)
      data = details.state;
  } else if (
    entry.type === "custom" &&
    entry.customType === TASK_SNAPSHOT_KIND
  ) {
    data = entry.data;
  }
  return data === undefined ? null : migrateBoard(data);
}

export function reconstructTaskBoard(
  entries: readonly SessionEntryLike[],
): TaskBoardState {
  let latest: TaskBoardState | null = null;
  for (const entry of entries) {
    latest = taskSnapshotFromEntry(entry) ?? latest;
  }
  return latest ?? createEmptyTaskBoard();
}

function dedupeStrings(existing: string[], incoming?: string[]): string[] {
  const out = [...existing];
  for (const raw of incoming ?? []) {
    const item = raw.trim();
    if (item && !out.includes(item)) out.push(item);
  }
  return out;
}
function upsertFacts(
  existing: GroundedFact[],
  incoming: GroundedFactInput[] | undefined,
  now: string,
): GroundedFact[] {
  const out = existing.map((f) => ({ ...f }));
  for (const item of incoming ?? []) {
    const key = item.key.trim(),
      value = item.value.trim(),
      source = item.source.trim();
    if (!key || !value || !source)
      throw new Error("Fact key, value, and source must not be empty.");
    const index = out.findIndex((f) => f.key === key);
    const fact = { key, value, source, recordedAt: now };
    if (index < 0) out.push(fact);
    else out[index] = fact;
  }
  return out;
}
function findTaskOrThrow(tasks: Task[], id: string): Task {
  const normalized = normalizeTaskId(id);
  const task = tasks.find((t) => t.id === normalized);
  if (!task) throw new Error(`Task ${normalized} not found.`);
  return task;
}
function addBlockers(
  state: TaskBoardState,
  task: Task,
  ids: string[] | undefined,
): void {
  for (const raw of ids ?? []) {
    const id = normalizeTaskId(raw);
    if (id === task.id) throw new Error(`Task ${id} cannot block itself.`);
    const blocker = findTaskOrThrow(state.tasks, id);
    if (blocker.status === "canceled")
      throw new Error(`Cannot depend on canceled task ${id}.`);
    if (!task.blockedBy.includes(id)) task.blockedBy.push(id);
  }
}
function terminal(task: Task): boolean {
  return task.status === "completed" || task.status === "canceled";
}

export function createTask(
  state: TaskBoardState,
  input: CreateTaskInput,
  now = new Date().toISOString(),
): { state: TaskBoardState; task: Task } {
  const title = input.title.trim(),
    description = input.description.trim();
  if (!title || !description)
    throw new Error("Task title and description must not be empty.");
  const next = cloneTaskBoard(state);
  const status = input.status ? normalizeTaskState(input.status) : "pending";
  if (status === "canceled") throw new Error("New task cannot start canceled.");
  const task: Task = {
    id: `T-${next.nextId++}`,
    title,
    description,
    status,
    progress: input.progress?.trim() ?? "",
    constraints: dedupeStrings([], input.constraints),
    facts: upsertFacts([], input.facts, now),
    references: dedupeStrings([], input.references),
    blockedBy: [],
    subagentId: normalizeSubagentId(input.subagentId),
    createdAt: now,
    updatedAt: now,
  };
  addBlockers(next, task, input.blockedBy);
  next.tasks.push(task);
  if (status === "in_progress") next.activeTaskId = task.id;
  return { state: next, task };
}

export function updateTask(
  state: TaskBoardState,
  input: UpdateTaskInput,
  now = new Date().toISOString(),
): { state: TaskBoardState; task: Task } {
  const next = cloneTaskBoard(state),
    task = findTaskOrThrow(next.tasks, input.taskId);
  const status =
    input.status === undefined ? task.status : normalizeTaskState(input.status);
  if (terminal(task) && status !== task.status)
    throw new Error(`Terminal task ${task.id} cannot change state.`);
  if (input.focus && (status === "completed" || status === "canceled"))
    throw new Error(`Terminal task ${task.id} cannot be focused.`);
  if (input.title !== undefined) {
    if (!input.title.trim()) throw new Error("Task title must not be empty.");
    task.title = input.title.trim();
  }
  if (input.description !== undefined) {
    if (!input.description.trim())
      throw new Error("Task description must not be empty.");
    task.description = input.description.trim();
  }
  if (input.progress !== undefined) task.progress = input.progress.trim();
  if (input.subagentId !== undefined)
    task.subagentId = normalizeSubagentId(input.subagentId);
  task.constraints = dedupeStrings(task.constraints, input.addConstraints);
  task.references = dedupeStrings(task.references, input.addReferences);
  task.facts = upsertFacts(task.facts, input.addFacts, now);
  addBlockers(next, task, input.addBlockedBy);
  const removed = new Set((input.removeBlockedBy ?? []).map(normalizeTaskId));
  task.blockedBy = task.blockedBy.filter((id) => !removed.has(id));
  task.status = status;
  if (input.status !== undefined && task.legacyStatus?.needsReview)
    task.legacyStatus.needsReview = false;
  task.updatedAt = now;
  if (terminal(task)) {
    if (next.activeTaskId === task.id) next.activeTaskId = null;
  }
  if (input.focus === true) next.activeTaskId = task.id;
  if (input.focus === false && next.activeTaskId === task.id)
    next.activeTaskId = null;
  return { state: next, task };
}

export function beginTurnTaskLifecycle(
  state: TaskBoardState,
  refs: readonly string[],
): { state: TaskBoardState; changed: boolean } {
  if (refs.length !== 1) return { state, changed: false };
  const task = getTaskById(state, refs[0] ?? "");
  if (!task || terminal(task) || state.activeTaskId === task.id)
    return { state, changed: false };
  const next = cloneTaskBoard(state);
  next.activeTaskId = task.id;
  return { state: next, changed: true };
}

export function getTaskById(
  state: TaskBoardState,
  id: string,
): Task | undefined {
  return state.tasks.find((t) => t.id === normalizeTaskId(id));
}
export function listVisibleTasks(
  state: TaskBoardState,
  options: { includeCompleted?: boolean; includeCanceled?: boolean } = {},
): Task[] {
  return state.tasks.filter(
    (t) =>
      (options.includeCompleted !== false || t.status !== "completed") &&
      (options.includeCanceled === true || t.status !== "canceled"),
  );
}
export function formatTaskResumeSnapshot(task: Task): string {
  const list = (items: string[]) =>
    items.length ? items.map((item) => `- ${item}`).join("\n") : "- (none)";
  const legacy = task.legacyStatus?.needsReview
    ? `\nLegacy status needs review: ${task.legacyStatus.state} (${task.legacyStatus.sourceFormat}; local phase: ${task.legacyStatus.localPhase ?? "unknown"})\n`
    : "";
  return `[TASK SNAPSHOT ${task.id}]\nTitle: ${task.title}\nStatus: ${task.status}\nSubagent: ${task.subagentId ?? "None"}\nGoal: ${task.description}\nBlocked By: ${task.blockedBy.join(", ") || "None"}\n${legacy}\nProgress:\n${task.progress || "(not recorded yet)"}\n\nConstraints:\n${list(task.constraints)}\n\nGrounded Facts:\n${list(task.facts.map((f) => `${f.key}: ${f.value} (source: ${f.source})`))}\n\nReferences:\n${list(task.references)}`;
}
export class TaskStore {
  private state = createEmptyTaskBoard();
  getState(): TaskBoardState {
    return cloneTaskBoard(this.state);
  }
  replaceState(next: TaskBoardState): void {
    this.state = cloneTaskBoard(next);
  }
  syncFromEntries(entries: readonly SessionEntryLike[]): TaskBoardState {
    this.state = reconstructTaskBoard(entries);
    return this.getState();
  }
}
