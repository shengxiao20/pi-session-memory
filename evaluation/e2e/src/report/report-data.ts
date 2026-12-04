// Read versioned scenario assessments without changing archived step verdicts.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { loadReportScenario as loadLegacyScenario, type ReportScenario as LegacyReportScenario, type ReportStep as LegacyReportStep } from "./legacy-report-data.ts";
import type { Scenario } from "../scenarios/scenario.ts";
import { assessmentVerdict, trajectoryRefs, snapshotRefs, type ScenarioTrajectory, type ScenarioAssessment, type ScenarioFinding } from "../assessment/trajectory.ts";
import { readStepMetrics, type StepMetrics } from "../observation/metrics.ts";
export type { ReportRule } from "./legacy-report-data.ts";
export type ReportStatus = "PASS" | "FAIL" | "ERROR" | "PENDING" | "BLOCKED";
export interface ReportStep extends LegacyReportStep { error?: string; }
export interface ReportScenario extends Omit<LegacyReportScenario, "status" | "steps"> {
  steps: ReportStep[];
  status: ReportStatus;
  assessmentScope?: "scenario" | "step";
  assessment?: ScenarioAssessment;
  trajectory?: ScenarioTrajectory;
  reviewAnswer?: string;
  metrics?: StepMetrics;
  requirements?: Scenario["criteria"];
}
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
function validateFinding(finding: ScenarioFinding, trajectory: ScenarioTrajectory): void {
  assert(["PASS", "FAIL", "BLOCKED"].includes(finding.status));
  assert(typeof finding.id === "string" && typeof finding.evidence === "string");
  const events = trajectoryRefs(trajectory), snapshots = snapshotRefs(trajectory);
  assert(Array.isArray(finding.eventRefs) && finding.eventRefs.every(ref => events.has(ref)));
  assert(Array.isArray(finding.snapshotRefs) && finding.snapshotRefs.every(ref => snapshots.has(ref)));
}
export function loadReportScenario(directory: string): ReportScenario {
  const summary = json<{ status: ReportStatus; assessmentScope?: string; agent: string; judge: string; durationMs?: number; error?: string }>(join(directory, "summary.json"));
  if (summary.assessmentScope !== "scenario") return { ...loadLegacyScenario(directory), assessmentScope: "step" };
  const scenario = json<Scenario>(join(directory, "scenario.json"));
  const trajectory = existsSync(join(directory, "trajectory.json")) ? json<ScenarioTrajectory>(join(directory, "trajectory.json")) : undefined;
  const assessment = existsSync(join(directory, "assessment.json")) ? json<ScenarioAssessment>(join(directory, "assessment.json")) : undefined;
  if (assessment) {
    assert(trajectory && trajectory.scenarioId === scenario.id && assessment.scenarioId === scenario.id && assessment.scope === "scenario");
    for (const finding of [...assessment.checks, ...assessment.criteria]) validateFinding(finding, trajectory);
    assert.deepEqual(assessment.criteria.map(item => item.id).sort(), scenario.criteria.map(item => item.id).sort());
    assert.equal(assessment.status, assessmentVerdict(assessment.checks, assessment.criteria));
    assert.equal(summary.status, assessment.status);
  } else assert.equal(summary.status, "ERROR", "Completed scenario requires its whole-trajectory assessment");
  const steps: ReportStep[] = scenario.steps.map(step => {
    const path = join(directory, "steps", step.id), turn = trajectory?.turns.find(item => item.stepId === step.id);
    const input = existsSync(join(path, "input.json")) ? json<{ prompt: string; sessionId?: string }>(join(path, "input.json")) : undefined;
    const traces = existsSync(join(path, "traces.json")) ? json<ReportStep["traces"]>(join(path, "traces.json")) : [];
    assert(traces.every(trace => trace.stepId === step.id), "Timeline contains another input's execution");
    return {
      id: step.id, status: "PENDING", sessionId: input?.sessionId, question: input?.prompt ?? step.prompt, submitted: turn?.submitted ?? !!input,
      answer: existsSync(join(path, "answer.md")) ? readFileSync(join(path, "answer.md"), "utf8") : undefined,
      error: turn?.error,
      dialogue: existsSync(join(path, "dialogue.json")) ? json(join(path, "dialogue.json")) : undefined,
      storage: turn?.storage ?? (existsSync(join(path, "storage.json")) ? json(join(path, "storage.json")) : undefined),
      traces, tracesRecorded: existsSync(join(path, "traces.json")), requiredOrder: [], checks: [], reviews: [],
      metrics: existsSync(join(path, "metrics.json")) ? readStepMetrics(json(join(path, "metrics.json")), step.id) : undefined,
    };
  });
  return { id: scenario.id, description: scenario.description, run: basename(directory), ...summary, assessmentScope: "scenario", assessment, trajectory, steps, requirements: scenario.criteria,
    reviewAnswer: existsSync(join(directory, "judge-response.json")) ? readFileSync(join(directory, "judge-response.json"), "utf8") : undefined,
    metrics: existsSync(join(directory, "metrics.json")) ? readStepMetrics(json(join(directory, "metrics.json")), "scenario-judge") : undefined };
}
export function loadReportRun(directory: string): ReportScenario[] {
  const raw = existsSync(join(directory, "raw", "index.json")) ? join(directory, "raw") : directory;
  const index = join(raw, "index.json");
  if (!existsSync(index)) return [loadReportScenario(directory)];
  const ids = json<unknown>(index);
  assert(Array.isArray(ids) && ids.length && ids.every(id => typeof id === "string" && /^[a-z0-9-]+$/.test(id)) && new Set(ids).size === ids.length, "Invalid run catalogue");
  return ids.map(id => loadReportScenario(join(raw, id)));
}
