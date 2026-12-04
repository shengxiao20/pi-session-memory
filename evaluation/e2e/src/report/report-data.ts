// Read deterministic scenario assessments and archived verdicts offline.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  loadReportScenario as loadLegacyScenario,
  type ReportScenario as LegacyReportScenario,
  type ReportStep as LegacyReportStep,
} from "./legacy-report-data.ts";
import type { ArchivedScenario, SemanticRequirement } from "../scenarios/scenario.ts";
import {
  archivedAssessmentVerdict,
  assessmentVerdict,
  snapshotRefs,
  trajectoryRefs,
  type ArchivedScenarioAssessment,
  type ScenarioAssessment,
  type ScenarioFinding,
  type ScenarioTrajectory,
} from "../assessment/trajectory.ts";
import { readStepMetrics, type StepMetrics } from "../observation/metrics.ts";

export type { ReportRule } from "./legacy-report-data.ts";
export type ReportStatus = "PASS" | "FAIL" | "ERROR" | "PENDING" | "BLOCKED";
export interface ReportStep extends LegacyReportStep {
  error?: string;
}
export interface ReportScenario
  extends Omit<LegacyReportScenario, "status" | "steps" | "judge"> {
  judge?: string;
  steps: ReportStep[];
  status: ReportStatus;
  assessmentScope?: "scenario" | "step";
  assessmentVersion?: number;
  assessment?: ScenarioAssessment | ArchivedScenarioAssessment;
  trajectory?: ScenarioTrajectory;
  reviewAnswer?: string;
  metrics?: StepMetrics;
  requirements?: readonly SemanticRequirement[];
}

type Summary = {
  status: ReportStatus;
  assessmentScope?: string;
  assessmentVersion?: number;
  agent: string;
  judge?: string;
  durationMs?: number;
  error?: string;
};
const json = <T>(path: string): T =>
  JSON.parse(readFileSync(path, "utf8")) as T;

function validateFinding(
  finding: ScenarioFinding,
  trajectory: ScenarioTrajectory,
): void {
  assert(["PASS", "FAIL", "BLOCKED"].includes(finding.status));
  assert(typeof finding.id === "string" && typeof finding.evidence === "string");
  const events = trajectoryRefs(trajectory);
  const snapshots = snapshotRefs(trajectory);
  assert(
    Array.isArray(finding.eventRefs) &&
      finding.eventRefs.every((ref) => events.has(ref)),
  );
  assert(
    Array.isArray(finding.snapshotRefs) &&
      finding.snapshotRefs.every((ref) => snapshots.has(ref)),
  );
}

function validateScenarioAssessment(
  directory: string,
  scenario: ArchivedScenario,
  summary: Summary,
  trajectory: ScenarioTrajectory | undefined,
): ScenarioAssessment | ArchivedScenarioAssessment | undefined {
  const path = join(directory, "assessment.json");
  if (!existsSync(path)) {
    assert.equal(summary.status, "ERROR", "Completed scenario requires its assessment");
    return undefined;
  }
  assert(trajectory, "Scenario assessment requires its trajectory");
  if (summary.assessmentVersion === 2) {
    const assessment = json<ScenarioAssessment>(path);
    assert.equal(assessment.version, 2);
    assert(
      assessment.scenarioId === scenario.id &&
        assessment.scope === "scenario",
    );
    assessment.checks.forEach((finding) =>
      validateFinding(finding, trajectory),
    );
    assert.equal(assessment.status, assessmentVerdict(assessment.checks));
    assert.equal(summary.status, assessment.status);
    return assessment;
  }
  const assessment = json<ArchivedScenarioAssessment>(path);
  assert(
    assessment.scenarioId === scenario.id &&
      assessment.scope === "scenario",
  );
  [...assessment.checks, ...assessment.criteria].forEach((finding) =>
    validateFinding(finding, trajectory),
  );
  assert.deepEqual(
    assessment.criteria.map((item) => item.id).sort(),
    (scenario.criteria ?? []).map((item) => item.id).sort(),
  );
  assert.equal(
    assessment.status,
    archivedAssessmentVerdict(assessment.checks, assessment.criteria),
  );
  assert.equal(summary.status, assessment.status);
  return assessment;
}

export function loadReportScenario(directory: string): ReportScenario {
  const summary = json<Summary>(join(directory, "summary.json"));
  if (summary.assessmentScope !== "scenario") {
    return { ...loadLegacyScenario(directory), assessmentScope: "step" };
  }
  const scenario = json<ArchivedScenario>(join(directory, "scenario.json"));
  const trajectoryPath = join(directory, "trajectory.json");
  const trajectory = existsSync(trajectoryPath)
    ? json<ScenarioTrajectory>(trajectoryPath)
    : undefined;
  const assessment = validateScenarioAssessment(
    directory,
    scenario,
    summary,
    trajectory,
  );
  const steps: ReportStep[] = scenario.steps.map((step) => {
    const path = join(directory, "steps", step.id);
    const turn = trajectory?.turns.find((item) => item.stepId === step.id);
    const inputPath = join(path, "input.json");
    const input = existsSync(inputPath)
      ? json<{ prompt: string; sessionId?: string }>(inputPath)
      : undefined;
    const tracesPath = join(path, "traces.json");
    const traces = existsSync(tracesPath)
      ? json<ReportStep["traces"]>(tracesPath)
      : [];
    assert(
      traces.every((trace) => trace.stepId === step.id),
      "Timeline contains another input's execution",
    );
    const answerPath = join(path, "answer.md");
    return {
      id: step.id,
      status: "PENDING",
      sessionId: input?.sessionId,
      question: input?.prompt ?? step.prompt,
      submitted: turn?.submitted ?? false,
      answer: existsSync(answerPath)
        ? readFileSync(answerPath, "utf8")
        : turn?.answer,
      error: turn?.error,
      dialogue: existsSync(join(path, "dialogue.json"))
        ? json(join(path, "dialogue.json"))
        : undefined,
      storage:
        turn?.storage ??
        (existsSync(join(path, "storage.json"))
          ? json(join(path, "storage.json"))
          : undefined),
      traces,
      tracesRecorded: existsSync(tracesPath),
      requiredOrder: [],
      checks: [],
      reviews: [],
      metrics: existsSync(join(path, "metrics.json"))
        ? readStepMetrics(json(join(path, "metrics.json")), step.id)
        : undefined,
    };
  });
  const archived = summary.assessmentVersion !== 2;
  return {
    id: scenario.id,
    description: scenario.description,
    run: basename(directory),
    ...summary,
    assessmentScope: "scenario",
    assessment,
    trajectory,
    steps,
    requirements: archived ? scenario.criteria : undefined,
    reviewAnswer:
      archived && existsSync(join(directory, "judge-response.json"))
        ? readFileSync(join(directory, "judge-response.json"), "utf8")
        : undefined,
    metrics:
      archived && existsSync(join(directory, "metrics.json"))
        ? readStepMetrics(
            json(join(directory, "metrics.json")),
            "scenario-judge",
          )
        : undefined,
  };
}

export function loadReportRun(directory: string): ReportScenario[] {
  const raw = existsSync(join(directory, "raw", "index.json"))
    ? join(directory, "raw")
    : directory;
  const index = join(raw, "index.json");
  if (!existsSync(index)) return [loadReportScenario(directory)];
  const ids = json<unknown>(index);
  assert(
    Array.isArray(ids) &&
      ids.length > 0 &&
      ids.every((id) => typeof id === "string" && /^[a-z0-9-]+$/.test(id)) &&
      new Set(ids).size === ids.length,
    "Invalid run catalogue",
  );
  return ids.map((id) => loadReportScenario(join(raw, id)));
}
