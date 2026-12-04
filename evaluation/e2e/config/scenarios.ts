import type { Scenario } from "../src/scenarios/scenario.ts";
import { CURRENT_CONTEXT_SAVE_REQUEST, CURRENT_CONTEXT_CREATE_REQUEST, CURRENT_CONTEXT_APPEND_REQUEST, CURRENT_CONTEXT_SCENARIO_CRITERIA, ROLLOUT_REVISION_CRITERION, CURRENT_CONTEXT_DISCUSS_REQUEST, CURRENT_CONTEXT_CONTROLS_REQUEST, CURRENT_CONTEXT_CONFIRM_REQUEST } from "../../../prompts/evaluation.ts";
import { normalWorkflow, discussionWorkflow } from "./history-workflows.ts";

export const currentContextSave: Scenario = {
  id: "current-context-save", recallMode: "normal",
  description: "Accumulate rollout facts, then save only after explicit authorization.",
  fixtures: [], criteria: CURRENT_CONTEXT_SCENARIO_CRITERIA,
  steps: [{
    id: "discuss",
    prompt: CURRENT_CONTEXT_DISCUSS_REQUEST,
    permissions: { knowledge: "read", history: false }, expectations: { route: "conversation" },
  }, {
    id: "controls",
    prompt: CURRENT_CONTEXT_CONTROLS_REQUEST,
    permissions: { knowledge: "read", history: false }, expectations: { route: "conversation" },
  }, {
    id: "save", prompt: CURRENT_CONTEXT_SAVE_REQUEST,
    permissions: { knowledge: "write", history: false }, expectations: { route: "context", operation: "create" },
  }],
};
export const okfUpdate: Scenario = {
  id: "okf-update", recallMode: "normal",
  description: "Save a rollout plan, discuss a revision, and append after authorization in one session.",
  fixtures: [], criteria: [...CURRENT_CONTEXT_SCENARIO_CRITERIA, ROLLOUT_REVISION_CRITERION],
  steps: [{
    id: "create", prompt: CURRENT_CONTEXT_CREATE_REQUEST,
    permissions: { knowledge: "write", history: false }, expectations: { route: "context", operation: "create" },
  }, {
    id: "confirm",
    prompt: CURRENT_CONTEXT_CONFIRM_REQUEST,
    permissions: { knowledge: "read", history: false }, expectations: { route: "conversation" },
  }, {
    id: "update", prompt: CURRENT_CONTEXT_APPEND_REQUEST,
    permissions: { knowledge: "write", history: false }, expectations: { route: "append", operation: "append" },
  }],
};
export const scenarios: readonly Scenario[] = [normalWorkflow, discussionWorkflow, currentContextSave, okfUpdate];
