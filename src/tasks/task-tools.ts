import {
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  TASK_PARAMETER_HELP as help,
  TASK_TOOL_NAMES,
  TASK_TOOL_PROMPTS,
} from "../../prompts/tasks.ts";
import {
  createTask,
  formatTaskResumeSnapshot,
  getTaskById,
  listVisibleTasks,
  TaskStore,
  updateTask,
} from "./task-state.ts";
import {
  CrossSessionTaskSearch,
  defaultTaskSearchRoots,
} from "./task-search.ts";
import { TASK_SNAPSHOT_KIND, type TaskSnapshotDetails } from "./task-types.ts";

const FactSchema = Type.Object({
  key: Type.String({ minLength: 1 }),
  value: Type.String({ minLength: 1 }),
  source: Type.String({ minLength: 1 }),
});
const CreateStatus = Type.Union(
  [
    Type.Literal("pending"),
    Type.Literal("in_progress"),
    Type.Literal("waiting"),
    Type.Literal("paused"),
    Type.Literal("completed"),
  ],
  { description: help.status },
);
const Status = Type.Union(
  [
    Type.Literal("pending"),
    Type.Literal("in_progress"),
    Type.Literal("waiting"),
    Type.Literal("paused"),
    Type.Literal("completed"),
    Type.Literal("canceled"),
  ],
  { description: help.status },
);
const stringList = (description: string) =>
  Type.Array(Type.String({ minLength: 1 }), { description });
function snapshot(
  action: TaskSnapshotDetails["action"],
  store: TaskStore,
  taskId?: string,
): TaskSnapshotDetails {
  return {
    kind: TASK_SNAPSHOT_KIND,
    action,
    ...(taskId ? { taskId } : {}),
    state: store.getState(),
  };
}
export function createTaskTools(store: TaskStore): ToolDefinition[] {
  let sessionDir = "";
  const search = new CrossSessionTaskSearch(() =>
    defaultTaskSearchRoots(sessionDir),
  );
  return [
    defineTool({
      name: TASK_TOOL_NAMES.taskSearch,
      label: "Search saved tasks",
      ...TASK_TOOL_PROMPTS.task_search,
      executionMode: "sequential",
      parameters: Type.Object({
        keywords: Type.Array(Type.String({ minLength: 1 }), {
          minItems: 1,
          description: help.searchKeywords,
        }),
        limit: Type.Optional(
          Type.Integer({ minimum: 1, maximum: 100, default: 20 }),
        ),
        offset: Type.Optional(Type.Integer({ minimum: 0, default: 0 })),
      }),
      async execute(_id, params, signal, _onUpdate, ctx) {
        sessionDir = ctx.sessionManager.getSessionDir();
        const result = await search.search(
          params.keywords,
          params.limit,
          params.offset,
          signal,
        );
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ...result,
                  hits: result.hits.map(({ source, task }) => ({
                    source,
                    id: task.id,
                    title: task.title,
                    status: task.status,
                    progress: task.progress,
                    updatedAt: task.updatedAt,
                  })),
                },
                null,
                2,
              ),
            },
          ],
          details: {
            kind: "cross-session-task-search",
            total: result.total,
            scannedFiles: result.scannedFiles,
            issues: result.issues,
          },
        };
      },
    }),
    defineTool({
      name: TASK_TOOL_NAMES.taskSearchGet,
      label: "Read saved task",
      ...TASK_TOOL_PROMPTS.task_search_get,
      executionMode: "sequential",
      parameters: Type.Object({
        source_id: Type.String({
          minLength: 1,
          description: help.sourceId,
        }),
      }),
      async execute(_id, params, signal, _onUpdate, ctx) {
        sessionDir = ctx.sessionManager.getSessionDir();
        const hit = await search.get(params.source_id, signal);
        return {
          content: [{ type: "text", text: JSON.stringify(hit, null, 2) }],
          details: { kind: "cross-session-task-read", source: hit.source },
        };
      },
    }),
    defineTool({
      name: TASK_TOOL_NAMES.taskCreate,
      label: "Create task",
      ...TASK_TOOL_PROMPTS.task_create,
      executionMode: "sequential",
      parameters: Type.Object({
        title: Type.String({ minLength: 1, description: help.title }),
        description: Type.String({
          minLength: 1,
          description: help.description,
        }),
        status: Type.Optional(CreateStatus),
        progress: Type.Optional(Type.String({ description: help.progress })),
        constraints: Type.Optional(stringList(help.constraints)),
        references: Type.Optional(stringList(help.references)),
        facts: Type.Optional(
          Type.Array(FactSchema, { description: help.facts }),
        ),
        blocked_by: Type.Optional(stringList(help.blockedBy)),
      }),
      async execute(_id, params) {
        const result = createTask(store.getState(), {
          title: params.title,
          description: params.description,
          status: params.status,
          progress: params.progress,
          constraints: params.constraints,
          references: params.references,
          facts: params.facts,
          blockedBy: params.blocked_by,
        });
        store.replaceState(result.state);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  created: result.task,
                  activeTaskId: result.state.activeTaskId,
                  totalTasks: listVisibleTasks(result.state).length,
                },
                null,
                2,
              ),
            },
          ],
          details: snapshot("create", store, result.task.id),
        };
      },
    }),
    defineTool({
      name: TASK_TOOL_NAMES.taskList,
      label: "List tasks",
      ...TASK_TOOL_PROMPTS.task_list,
      executionMode: "sequential",
      parameters: Type.Object({
        include_completed: Type.Optional(
          Type.Boolean({ default: true, description: help.includeCompleted }),
        ),
        include_canceled: Type.Optional(
          Type.Boolean({ default: false, description: help.includeCanceled }),
        ),
      }),
      async execute(_id, params) {
        const state = store.getState();
        const tasks = listVisibleTasks(state, {
          includeCompleted: params.include_completed ?? true,
          includeCanceled: params.include_canceled ?? false,
        });
        const summary = {
          activeTaskId: state.activeTaskId,
          tasks: tasks.map((task) => ({
            id: task.id,
            title: task.title,
            status: task.status,
            subagentId: task.subagentId,
            blockedBy: task.blockedBy,
            progress: task.progress,
            needsReview: task.legacyStatus?.needsReview ?? false,
            constraintsCount: task.constraints.length,
            factsCount: task.facts.length,
            referencesCount: task.references.length,
          })),
        };
        return {
          content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
          details: snapshot("list", store),
        };
      },
    }),
    defineTool({
      name: TASK_TOOL_NAMES.taskGet,
      label: "Get task",
      ...TASK_TOOL_PROMPTS.task_get,
      executionMode: "sequential",
      parameters: Type.Object({
        task_id: Type.String({ minLength: 1, description: help.taskId }),
      }),
      async execute(_id, params) {
        const task = getTaskById(store.getState(), params.task_id);
        if (!task) throw new Error(`Task ${params.task_id} not found.`);
        return {
          content: [{ type: "text", text: formatTaskResumeSnapshot(task) }],
          details: snapshot("get", store, task.id),
        };
      },
    }),
    defineTool({
      name: TASK_TOOL_NAMES.taskUpdate,
      label: "Update task",
      ...TASK_TOOL_PROMPTS.task_update,
      executionMode: "sequential",
      parameters: Type.Object({
        task_id: Type.String({ minLength: 1, description: help.taskId }),
        title: Type.Optional(
          Type.String({ minLength: 1, description: help.title }),
        ),
        description: Type.Optional(
          Type.String({ minLength: 1, description: help.description }),
        ),
        status: Type.Optional(Status),
        focus: Type.Optional(Type.Boolean({ description: help.focus })),
        progress: Type.Optional(Type.String({ description: help.progress })),
        subagent_id: Type.Optional(
          Type.Union([Type.String(), Type.Null()], {
            description: help.subagentId,
          }),
        ),
        add_constraints: Type.Optional(stringList(help.constraints)),
        add_references: Type.Optional(stringList(help.references)),
        add_facts: Type.Optional(
          Type.Array(FactSchema, { description: help.facts }),
        ),
        add_blocked_by: Type.Optional(stringList(help.blockedBy)),
        remove_blocked_by: Type.Optional(stringList(help.removeBlockedBy)),
      }),
      async execute(_id, params) {
        const result = updateTask(store.getState(), {
          taskId: params.task_id,
          title: params.title,
          description: params.description,
          status: params.status,
          focus: params.focus,
          progress: params.progress,
          subagentId: params.subagent_id,
          addConstraints: params.add_constraints,
          addReferences: params.add_references,
          addFacts: params.add_facts,
          addBlockedBy: params.add_blocked_by,
          removeBlockedBy: params.remove_blocked_by,
        });
        store.replaceState(result.state);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  updated: result.task,
                  activeTaskId: result.state.activeTaskId,
                },
                null,
                2,
              ),
            },
          ],
          details: snapshot("update", store, result.task.id),
        };
      },
    }),
  ];
}
export function registerTaskTools(
  registerTool: ExtensionAPI["registerTool"],
  store: TaskStore,
): void {
  for (const tool of createTaskTools(store)) registerTool(tool);
}
