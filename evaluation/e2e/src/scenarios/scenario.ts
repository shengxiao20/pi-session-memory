// Scenario contracts describe outcomes and permission boundaries, not tool paths.
import { scenarios } from "../../config/scenarios.ts";

export type EvidenceRoute = "transcript" | "consultation" | "knowledge" | "context" | "append" | "conversation";
export interface ScenarioStep {
  id: string;
  prompt: string;
  permissions: { knowledge: "read" | "write"; history: boolean };
  expectations: { route: EvidenceRoute; operation?: "create" | "append" | "reuse" };
}
export interface SemanticRequirement { id: string; requirement: string; }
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
  criteria: readonly SemanticRequirement[];
}

// Only the archived report reader uses the former step assessment contract.
export interface LegacyScenarioStep {
  id: string;
  prompt: string;
  expectations: {
    route: EvidenceRoute;
    operation?: "create" | "append" | "reuse";
    finalOutput?: "saved-path" | "exact-document";
    executionPolicy?: "completed" | "zero-errors";
    followUpFixture?: string;
    primaryEntity: string;
    requiredTools: readonly string[];
    forbiddenTools: readonly string[];
    order: readonly string[];
    semantics: readonly SemanticRequirement[];
  };
}
export interface LegacyScenario extends Omit<Scenario, "steps" | "criteria"> { steps: readonly LegacyScenarioStep[]; }
type RoutedStep = Pick<ScenarioStep, "expectations">;
export function isHistorical(step: RoutedStep): boolean {
  return ["transcript", "consultation"].includes(step.expectations.route);
}
export function isAppend(step: RoutedStep): boolean {
  return step.expectations.route === "append" || step.expectations.operation === "append";
}
export function getScenario(id: string): Scenario {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}. Choose ${scenarios.map(item => item.id).join(", ")}`);
  validateScenario(scenario);
  return scenario;
}
export function validateScenario(scenario: Scenario): void {
  if (!scenario.steps.length || !scenario.criteria.length) throw new Error("Scenario requires inputs and outcome criteria");
  if (!["normal", "discussion"].includes(scenario.recallMode)) throw new Error("Invalid recall mode");
  if (new Set(scenario.steps.map(step => step.id)).size !== scenario.steps.length) throw new Error("Duplicate step IDs");
  if (new Set(scenario.criteria.map(criterion => criterion.id)).size !== scenario.criteria.length) throw new Error("Duplicate criterion IDs");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  for (const step of scenario.steps) {
    if (!/^[a-z0-9-]+$/.test(step.id) || !step.prompt.trim()) throw new Error("Invalid scenario input");
    if (!["read", "write"].includes(step.permissions.knowledge) || typeof step.permissions.history !== "boolean") throw new Error("Invalid permission boundary");
  }
  for (const fixture of scenario.fixtures) {
    if (!scenario.steps.some(step => step.id === fixture.beforeStep) || !fixture.turns.length || !Number.isFinite(Date.parse(fixture.timestamp))) throw new Error("Invalid fixture availability boundary");
  }
  for (const criterion of scenario.criteria) {
    if (!criterion.id.trim() || !criterion.requirement.trim()) throw new Error("Invalid outcome criterion");
  }
}
