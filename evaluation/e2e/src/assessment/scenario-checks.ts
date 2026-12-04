// Assess tool calls, tool results, and completion across the full scenario.
import type { Scenario } from "../scenarios/scenario.ts";
import type { ToolTrace } from "./checks.ts";
import {
  assertTrajectoryIdentity,
  type ScenarioFinding,
  type ScenarioTrajectory,
} from "./trajectory.ts";

type ToolRequirement = {
  id: string;
  tools: readonly string[];
  stepId?: string;
  beforeWriteStepId?: string;
};

const historyTools = new Set([
  "backfill_memory",
  "clean_memory_tool_turns",
  "fetch_session",
  "finish_session_consultation",
  "follow_up_session",
  "get_memory_stats",
  "obs_recall",
  "read_compacted_history",
  "recall_memory",
  "review_jev_filtered",
  "search_compacted_history",
]);
const writeTools = new Set(["edit", "write"]);

function requiredTools(scenario: Scenario): ToolRequirement[] {
  const requirements: ToolRequirement[] = [];
  for (const step of scenario.steps) {
    const { route, operation } = step.expectations;
    if (route === "transcript" || route === "consultation") {
      requirements.push({
        id: `history-search:${step.id}`,
        tools: ["recall_memory"],
        stepId: step.id,
      });
    }
    if (route === "knowledge") {
      requirements.push({
        id: `knowledge-read:${step.id}`,
        tools: ["read"],
        stepId: step.id,
      });
    }
    if (operation === "create" || operation === "append") {
      requirements.push(
        {
          id: `knowledge-write:${step.id}`,
          tools: ["write", "edit"],
          stepId: step.id,
        },
        {
          id: `okf-validation:${step.id}`,
          tools: ["validate_okf"],
          stepId: step.id,
        },
      );
    }
    if (operation === "append") {
      requirements.push({
        id: `read-before-update:${step.id}`,
        tools: ["read"],
        beforeWriteStepId: step.id,
      });
    }
  }
  if (scenario.steps.some((step) => step.expectations.route === "consultation")) {
    requirements.push(
      { id: "consultation-follow-up", tools: ["follow_up_session"] },
      { id: "consultation-finish", tools: ["finish_session_consultation"] },
    );
  }
  return requirements;
}

function successful(trace: ToolTrace): boolean {
  return trace.end !== undefined && trace.isError === false;
}

function matchingTraces(
  requirement: ToolRequirement,
  traces: readonly ToolTrace[],
): ToolTrace[] {
  let candidates = traces.filter(
    (trace) =>
      requirement.tools.includes(trace.name) &&
      (!requirement.stepId || trace.stepId === requirement.stepId) &&
      successful(trace),
  );
  if (requirement.beforeWriteStepId) {
    const firstWrite = traces
      .filter(
        (trace) =>
          trace.stepId === requirement.beforeWriteStepId &&
          writeTools.has(trace.name),
      )
      .sort((left, right) => left.start - right.start)[0];
    if (firstWrite) {
      candidates = candidates.filter(
        (trace) => trace.end !== undefined && trace.end < firstWrite.start,
      );
    }
  }
  return candidates;
}

function toolUsage(
  scenario: Scenario,
  trajectory: ScenarioTrajectory,
): ScenarioFinding {
  const missing = requiredTools(scenario).filter(
    (requirement) =>
      matchingTraces(requirement, trajectory.traces).length === 0,
  );
  const steps = new Map(scenario.steps.map((step) => [step.id, step]));
  const forbidden = trajectory.traces.filter((trace) => {
    const step = steps.get(trace.stepId);
    return (
      step &&
      ((!step.permissions.history && historyTools.has(trace.name)) ||
        (step.permissions.knowledge === "read" && writeTools.has(trace.name)))
    );
  });
  const details = [
    ...missing.map((requirement) => `missing ${requirement.id}`),
    ...forbidden.map(
      (trace) => `forbidden ${trace.name} in ${trace.stepId} (${trace.callId})`,
    ),
  ];
  return {
    id: "tool-usage",
    status: details.length ? "FAIL" : "PASS",
    evidence: details.length
      ? details.join("; ")
      : "All required tool groups completed, with no forbidden history or write calls.",
    eventRefs: trajectory.traces
      .filter((trace) =>
        requiredTools(scenario).some((requirement) =>
          matchingTraces(requirement, [trace]).length > 0,
        ),
      )
      .map((trace) => trace.callId),
    snapshotRefs: [],
  };
}

function toolOutputHealth(trajectory: ScenarioTrajectory): ScenarioFinding {
  const errorResults = trajectory.traces.filter((trace) => trace.isError === true);
  const unobserved = trajectory.traces.filter(
    (trace) =>
      trace.end === undefined ||
      trace.isError === undefined ||
      (trace.result === undefined && trace.restoredResult === undefined),
  );
  const extensionErrors = trajectory.extensionErrors.length;
  const status =
    extensionErrors
      ? "FAIL"
      : unobserved.length
        ? "BLOCKED"
        : "PASS";
  const evidence = [
    `${trajectory.traces.length} tool calls observed`,
    `${errorResults.length} tool calls returned errors`,
    `${unobserved.length} calls without complete results`,
    `${extensionErrors} extension errors`,
  ].join("; ");
  return {
    id: "tool-output-health",
    status,
    evidence,
    eventRefs: [
      ...new Set([...errorResults, ...unobserved].map((trace) => trace.callId)),
    ],
    snapshotRefs: [],
  };
}

function scenarioCompletion(
  scenario: Scenario,
  trajectory: ScenarioTrajectory,
): ScenarioFinding {
  const turns = new Map(trajectory.turns.map((turn) => [turn.stepId, turn]));
  const missing = scenario.steps.filter((step) => !turns.has(step.id));
  const incomplete = scenario.steps.flatMap((step) => {
    const turn = turns.get(step.id);
    if (!turn) return [];
    const issues: string[] = [];
    if (!turn.submitted) issues.push(`${step.id}: input was not submitted`);
    if (turn.status !== "complete") issues.push(`${step.id}: exchange did not complete`);
    if (turn.answer === undefined) issues.push(`${step.id}: no final answer was observed`);
    return issues;
  });
  const sessionIds = new Set(trajectory.turns.map((turn) => turn.sessionId));
  if (sessionIds.size > 1) incomplete.push("scenario used multiple sessions");
  const status = incomplete.length
    ? "FAIL"
    : missing.length
      ? "BLOCKED"
      : "PASS";
  const details = [
    ...missing.map((step) => `${step.id}: no exchange observation`),
    ...incomplete,
  ];
  return {
    id: "scenario-complete",
    status,
    evidence: details.length
      ? details.join("; ")
      : `All ${scenario.steps.length} inputs completed in one session.`,
    eventRefs: trajectory.turns.flatMap((turn) => [
      `${turn.stepId}:input`,
      `${turn.stepId}:answer`,
    ]),
    snapshotRefs: trajectory.turns.flatMap((turn) => [
      `${turn.stepId}:before`,
      `${turn.stepId}:after`,
    ]),
  };
}

export function checkScenario(
  scenario: Scenario,
  trajectory: ScenarioTrajectory,
): ScenarioFinding[] {
  assertTrajectoryIdentity(scenario, trajectory);
  return [
    toolUsage(scenario, trajectory),
    toolOutputHealth(trajectory),
    scenarioCompletion(scenario, trajectory),
  ];
}
