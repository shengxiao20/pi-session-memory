import type { Scenario } from "../../evaluation/e2e/src/scenarios/scenario.ts";
import type { KnowledgeSnapshot } from "../../evaluation/e2e/src/assessment/checks.ts";
import type { ScenarioTrajectory } from "../../evaluation/e2e/src/assessment/trajectory.ts";
export const emptyKnowledge = (): KnowledgeSnapshot => ({ files: [], meetings: [] });
export function trajectoryFixture(scenario: Scenario, finalKnowledge = emptyKnowledge()): ScenarioTrajectory {
  return {
    scope: "scenario", scenarioId: scenario.id,
    turns: scenario.steps.map((step, index) => ({ stepId: step.id, question: step.prompt, submitted: true, answer: "Fixture response", sessionId: "fixture-session", continuity: true, start: index * 100 + 1, end: index * 100 + 90,
      storage: { meetings: finalKnowledge.meetings, before: index === 0 ? emptyKnowledge() : finalKnowledge, after: finalKnowledge }, historyFiles: [] })),
    traces: [], effects: [], consultation: { selected: [], agents: [] }, indexedTurns: [], extensionErrors: [],
    finalKnowledge, artifacts: [], validation: { scope: "catalogue", checked: 0, valid: true, issues: [], truncated: false },
  };
}
