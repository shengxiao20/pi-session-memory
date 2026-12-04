// Frozen observations are independent of verdicts and document validity.
import type { OkfValidationResult } from "../../../../src/knowledge/okf/okf-validation.ts";
import type { Scenario } from "../scenarios/scenario.ts";
import type { ConversationTurn } from "../execution/steps.ts";
import type {
  KnowledgeSnapshot,
  SavedArtifact,
  StorageState,
  ToolTrace,
} from "./checks.ts";
import type { ConsultationObservation } from "../observation/consultation-observer.ts";
import type { IndexedTurn } from "../observation/indexed-evidence.ts";

export interface HistoryObservation {
  fixtureId: string;
  sessionId: string;
  turnIds: string[];
  unchanged: boolean;
}
export interface TrajectoryTurn extends ConversationTurn {
  submitted: boolean;
  sessionId: string;
  start: number;
  end: number;
  storage: StorageState;
  historyFiles: HistoryObservation[];
}
export interface ObservedEffect {
  callId: string;
  stepId: string;
  at: number;
  before: KnowledgeSnapshot;
  after: KnowledgeSnapshot;
  historyFiles: HistoryObservation[];
}
export interface ScenarioTrajectory {
  scope: "scenario";
  scenarioId: string;
  turns: TrajectoryTurn[];
  traces: ToolTrace[];
  effects: ObservedEffect[];
  consultation: ConsultationObservation;
  indexedTurns: IndexedTurn[];
  extensionErrors: unknown[];
  finalKnowledge: KnowledgeSnapshot;
  artifacts: SavedArtifact[];
  validation: OkfValidationResult;
}
export type AssessmentStatus = "PASS" | "FAIL" | "BLOCKED";
export interface ScenarioFinding {
  id: string;
  status: AssessmentStatus;
  evidence: string;
  eventRefs: string[];
  snapshotRefs: string[];
}
export interface ScenarioAssessment {
  scope: "scenario";
  version: 2;
  scenarioId: string;
  checks: ScenarioFinding[];
  status: AssessmentStatus;
}
export interface ArchivedScenarioAssessment {
  scope: "scenario";
  scenarioId: string;
  checks: ScenarioFinding[];
  criteria: ScenarioFinding[];
  status: AssessmentStatus;
}
export function assessmentVerdict(
  checks: readonly ScenarioFinding[],
): AssessmentStatus {
  if (checks.some((finding) => finding.status === "FAIL")) return "FAIL";
  if (!checks.length || checks.some((finding) => finding.status === "BLOCKED")) {
    return "BLOCKED";
  }
  return "PASS";
}
export function archivedAssessmentVerdict(
  checks: readonly ScenarioFinding[],
  criteria: readonly ScenarioFinding[],
): AssessmentStatus {
  const findings = [...checks, ...criteria];
  if (findings.some((finding) => finding.status === "FAIL")) return "FAIL";
  if (!checks.length || !criteria.length || findings.some((finding) => finding.status === "BLOCKED")) {
    return "BLOCKED";
  }
  return "PASS";
}
export function trajectoryRefs(trajectory: ScenarioTrajectory): Set<string> {
  return new Set([
    ...trajectory.traces.map((trace) => trace.callId),
    ...trajectory.turns.flatMap((turn) => [
      `${turn.stepId}:input`,
      `${turn.stepId}:answer`,
    ]),
  ]);
}
export function snapshotRefs(trajectory: ScenarioTrajectory): Set<string> {
  return new Set([
    "final",
    ...trajectory.turns.flatMap((turn) => [
      `${turn.stepId}:before`,
      `${turn.stepId}:after`,
    ]),
    ...trajectory.effects.map((effect) => `${effect.callId}:after`),
  ]);
}
export function assertTrajectoryIdentity(
  scenario: Scenario,
  trajectory: ScenarioTrajectory,
): void {
  if (trajectory.scope !== "scenario" || trajectory.scenarioId !== scenario.id) {
    throw new Error("Trajectory belongs to another scenario");
  }
  const steps = new Set(scenario.steps.map((step) => step.id));
  const turns = new Map(trajectory.turns.map((turn) => [turn.stepId, turn]));
  if (turns.size !== trajectory.turns.length) {
    throw new Error("Trajectory has duplicate input observations");
  }
  const calls = new Map(trajectory.traces.map((trace) => [trace.callId, trace]));
  if (
    calls.size !== trajectory.traces.length ||
    trajectory.traces.some((trace) => !steps.has(trace.stepId))
  ) {
    throw new Error("Trajectory has duplicate or unknown tool events");
  }
  for (const trace of trajectory.traces) {
    const turn = turns.get(trace.stepId);
    if (
      !turn ||
      trace.start < turn.start ||
      trace.start > turn.end ||
      (trace.end !== undefined &&
        (trace.end < trace.start || trace.end > turn.end))
    ) {
      throw new Error(`Tool event is outside its input exchange: ${trace.callId}`);
    }
  }
  for (const effect of trajectory.effects) {
    const trace = calls.get(effect.callId);
    if (
      !trace ||
      trace.stepId !== effect.stepId ||
      trace.end !== effect.at
    ) {
      throw new Error(`Effect lacks a matching completed tool event: ${effect.callId}`);
    }
  }
}
