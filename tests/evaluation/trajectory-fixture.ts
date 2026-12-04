import type { Scenario } from "../../evaluation/e2e/src/scenarios/scenario.ts";
import type {
  KnowledgeSnapshot,
  ToolTrace,
} from "../../evaluation/e2e/src/assessment/checks.ts";
import type { ScenarioTrajectory } from "../../evaluation/e2e/src/assessment/trajectory.ts";

export const emptyKnowledge = (): KnowledgeSnapshot => ({ files: [], meetings: [] });

export function trajectoryFixture(
  scenario: Scenario,
  finalKnowledge = emptyKnowledge(),
): ScenarioTrajectory {
  const traces: ToolTrace[] = [];
  const addedConsultationTools = new Set<string>();
  for (const [index, step] of scenario.steps.entries()) {
    const offset = index * 100;
    const tools: string[] = [];
    const { route, operation } = step.expectations;
    if (route === "transcript" || route === "consultation") {
      tools.push("recall_memory");
    }
    if (route === "knowledge" || operation === "append") {
      tools.push("read");
    }
    if (route === "consultation") {
      for (const name of ["follow_up_session", "finish_session_consultation"]) {
        if (!addedConsultationTools.has(name)) {
          tools.push(name);
          addedConsultationTools.add(name);
        }
      }
    }
    if (operation === "create" || operation === "append") {
      tools.push("write", "validate_okf");
    }
    tools.forEach((name, toolIndex) => {
      const start = offset + 10 + toolIndex * 2;
      traces.push({
        stepId: step.id,
        callId: `${step.id}-${name}-${toolIndex}`,
        name,
        args: {},
        start,
        end: start + 1,
        isError: false,
        result: { content: [] },
      });
    });
  }
  return {
    scope: "scenario",
    scenarioId: scenario.id,
    turns: scenario.steps.map((step, index) => ({
      stepId: step.id,
      question: step.prompt,
      submitted: true,
      answer: "Fixture response",
      status: "complete",
      sessionId: "fixture-session",
      start: index * 100 + 1,
      end: index * 100 + 90,
      storage: {
        meetings: finalKnowledge.meetings,
        before: index === 0 ? emptyKnowledge() : finalKnowledge,
        after: finalKnowledge,
      },
      historyFiles: [],
    })),
    traces,
    effects: [],
    consultation: { selected: [], agents: [] },
    indexedTurns: [],
    extensionErrors: [],
    finalKnowledge,
    artifacts: [],
    validation: {
      scope: "catalogue",
      checked: 0,
      valid: true,
      issues: [],
      truncated: false,
    },
  };
}
