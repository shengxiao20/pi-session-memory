// Define scenario contracts and reject inconsistent routes before execution.
// config/ supplies concrete scenarios; this module resolves and validates them.
import { scenarios } from "../../config/scenarios.ts";

export interface ScenarioStep {
  id: string;
  prompt: string;
  expectations: {
    route: "transcript" | "consultation" | "knowledge" | "context" | "append" | "conversation";
    operation?: "create" | "append" | "reuse";
    finalOutput?: "saved-path" | "exact-document";
    executionPolicy?: "completed" | "zero-errors";
    followUpFixture?: string;
    primaryEntity: string;
    requiredTools: readonly string[];
    forbiddenTools: readonly string[];
    order: readonly string[];
    semantics: readonly { id: string; requirement: string }[];
  };
}
export interface HistoryFixture {
  id: string;
  cwdName: string;
  timestamp: string;
  beforeStep: string;
  turns: readonly { user: string; assistant: string }[];
}
export interface Scenario {
  id: string;
  description: string;
  recallMode: "normal" | "discussion";
  fixtures: readonly HistoryFixture[];
  steps: readonly ScenarioStep[];
}

export function isHistorical(step: ScenarioStep): boolean {
  return step.expectations.route === "transcript" || step.expectations.route === "consultation";
}

export function isAppend(step: ScenarioStep): boolean {
  return step.expectations.route === "append" || step.expectations.operation === "append";
}

export function getScenario(id: string): Scenario {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}. Choose ${scenarios.map(item => item.id).join(", ")}`);
  validateScenario(scenario);
  return scenario;
}

export function validateScenario(scenario: Scenario): void {
  if (scenario.steps.length === 0) throw new Error("Scenario requires evaluation steps");
  if (!["normal", "discussion"].includes(scenario.recallMode)) throw new Error("Scenario requires a preset recall mode");
  if (new Set(scenario.steps.map(step => step.id)).size !== scenario.steps.length) throw new Error("Duplicate step IDs");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  for (const fixture of scenario.fixtures) {
    if (!scenario.steps.some(step => step.id === fixture.beforeStep) || !fixture.turns.length || !Number.isFinite(Date.parse(fixture.timestamp))) throw new Error("Invalid history preparation boundary");
  }
  // Track declared saves so append and reuse steps have an earlier document.
  let existingDocument = false;
  for (const [index, step] of scenario.steps.entries()) {
    if (!/^[a-z0-9-]+$/.test(step.id) || !step.prompt.trim()) throw new Error("Invalid step ID or prompt");
    if (!step.expectations.primaryEntity || !step.prompt.includes(step.expectations.primaryEntity)) throw new Error("Primary entity must occur verbatim in the prompt");
    const { route, operation, finalOutput, executionPolicy } = step.expectations;
    if (finalOutput !== undefined && !["saved-path", "exact-document"].includes(finalOutput)) throw new Error("Invalid final output contract");
    if (executionPolicy !== undefined && !["completed", "zero-errors"].includes(executionPolicy)) throw new Error("Invalid execution policy");
    if (finalOutput === "saved-path" && ["knowledge", "conversation"].includes(route)) throw new Error("Saved-path output requires a save operation");
    if ((route === "knowledge") !== (operation === "reuse") || (operation === "create" && !isHistorical(step) && route !== "context") || (operation === "append" && !isHistorical(step) && route !== "append")) throw new Error("Operation conflicts with the evidence route");
    const available = scenario.fixtures.filter(fixture => scenario.steps.findIndex(item => item.id === fixture.beforeStep) <= index);
    if (isHistorical(step) && available.length < 2) throw new Error("History review requires two historical fixtures");
    if (step.expectations.route === "consultation" && (scenario.recallMode !== "discussion" || available.some(fixture => fixture.turns.length <= 5))) throw new Error("Discussion requires eligible historical sessions");
    if (step.expectations.route === "transcript" && scenario.recallMode !== "normal") throw new Error("Transcript steps require normal mode");
    if (step.expectations.followUpFixture && !available.some(fixture => fixture.id === step.expectations.followUpFixture)) throw new Error("Follow-up participant is unavailable");
    if ((isAppend(step) || step.expectations.route === "knowledge") && !existingDocument) throw new Error("OKF update or reuse requires a prior save step");
    if (step.expectations.route === "context" || isHistorical(step)) existingDocument = true;
    if (!step.expectations.semantics.length || new Set(step.expectations.semantics.map(item => item.id)).size !== step.expectations.semantics.length) throw new Error("Step requires unique semantic criteria");
    if (step.expectations.requiredTools.some(tool => step.expectations.forbiddenTools.includes(tool))) throw new Error("Conflicting tool expectations");
  }
}
