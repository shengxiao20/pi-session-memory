import { scenarios } from "../config/scenarios.ts";

export interface ScenarioStep {
  id: string;
  prompt: string;
  expectations: {
    route: "transcript" | "context" | "append" | "conversation";
    primaryEntity: string;
    requiredTools: readonly string[];
    forbiddenTools: readonly string[];
    order: readonly string[];
    semantics: readonly { id: string; requirement: string }[];
  };
}
export interface Scenario {
  id: string;
  description: string;
  fixtures: readonly { id: string; cwdName: string; timestamp: string; user: string; assistant: string }[];
  steps: readonly ScenarioStep[];
}

export function getScenario(id: string): Scenario {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}. Choose ${scenarios.map(item => item.id).join(", ")}`);
  validateScenario(scenario);
  return scenario;
}

export function validateScenario(scenario: Scenario): void {
  if (scenario.steps.length === 0) throw new Error("Scenario requires evaluation steps");
  if (new Set(scenario.steps.map(step => step.id)).size !== scenario.steps.length) throw new Error("Duplicate step IDs");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  let existingDocument = false;
  for (const step of scenario.steps) {
    if (!/^[a-z0-9-]+$/.test(step.id) || !step.prompt.trim()) throw new Error("Invalid step ID or prompt");
    if (!step.expectations.primaryEntity || !step.prompt.includes(step.expectations.primaryEntity)) throw new Error("Primary entity must occur verbatim in the prompt");
    if (step.expectations.route === "transcript" && scenario.fixtures.length < 2) throw new Error("History review requires two historical fixtures");
    if (step.expectations.route === "append" && !existingDocument) throw new Error("OKF update requires a prior save step");
    if (step.expectations.route === "context") existingDocument = true;
    if (!step.expectations.semantics.length || new Set(step.expectations.semantics.map(item => item.id)).size !== step.expectations.semantics.length) throw new Error("Step requires unique semantic criteria");
    if (step.expectations.requiredTools.some(tool => step.expectations.forbiddenTools.includes(tool))) throw new Error("Conflicting tool expectations");
  }
}
