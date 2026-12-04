// Load retained run files and validate them before building the report model.
// Reports stay offline and use captured checks, evidence, and usage estimates.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { expectedCheckIds, parseJudge, type Check, type JudgeCriterion } from "../assessment/legacy-checks.ts";
import type { SavedArtifact, StorageState, ToolTrace } from "../assessment/checks.ts";
import type { LegacyScenario as Scenario, LegacyScenarioStep as ScenarioStep } from "../scenarios/scenario.ts";
import type { ConversationTurn } from "../execution/steps.ts";
import type { ConsultationObservation } from "../observation/consultation-observer.ts";
import { readStepMetrics, type StepMetrics } from "../observation/metrics.ts";

export type ReportStatus = "PASS" | "FAIL" | "ERROR" | "PENDING";
export interface ReportRule { id: string; rule: string; status: ReportStatus; evidence: string; }
export interface ReportStep {
  id: string;
  status: ReportStatus;
  sessionId?: string;
  dialogue?: ConversationTurn[];
  question: string;
  submitted: boolean;
  answer?: string;
  checks: ReportRule[];
  reviews: ReportRule[];
  reviewAnswer?: string;
  traces: ToolTrace[];
  tracesRecorded: boolean;
  requiredOrder: readonly string[];
  executionPolicy?: ScenarioStep["expectations"]["executionPolicy"];
  artifact?: SavedArtifact;
  consultation?: ConsultationObservation;
  metrics?: StepMetrics;
  storage?: StorageState;
}
export interface ReportScenario {
  id: string;
  description: string;
  run: string;
  status: ReportStatus;
  agent: string;
  judge: string;
  durationMs?: number;
  error?: string;
  steps: ReportStep[];
}
type StepDefinition = ScenarioStep;
type ScenarioDefinition = Pick<Scenario, "id" | "description" | "steps">;
interface Summary { status: ReportStatus; agent: string; judge: string; durationMs?: number; error?: string; errorStep?: string; }

const rules = {
  "executions-completed": "Every tool call completes with a successful execution result.",
  "conversation-continuity": "The same Pi session retains the exact evaluated questions and final answers through this step.",
  "knowledge-unchanged": "Knowledge documents, evidence, and directory indexes remain byte-for-byte unchanged before save authorization.",
  "tool-order": "Required tools run in the specified order. Each tool completes before the next tool starts.",
  "inspect-root-first": "The first knowledge inspection starts at the bundle root.",
  "native-read": "The Agent reads the selected document through a native Pi file tool.",
  "native-file-write": "The Agent writes the requested files through native Pi file tools.",
  "okf-validation": "The Agent validates the written OKF and corrects any reported errors.",
  "literal-search-inputs": "Recall uses the complete topic phrase verbatim and submits the full user question.",
  "real-cross-session-retrieval": "Real retrieval uses normal mode and returns transcripts from at least two historical sessions.",
  "save-after-last-evidence": "The conclusion is saved successfully after the last evidence read completes.",
  "complete-original-question": "The save request includes the complete original user question.",
  "persisted-okf": "The OKF file is persisted with at least two evidence documents.",
  "final-is-saved-document": "The Agent's final answer matches the saved OKF file exactly.",
  "saved-path-reported": "The Agent's final answer cites the persisted OKF file path.",
  "transcript-provenance": "Saved transcript sources and evidence correspond to history that was actually retrieved or read.",
  "both-fixtures-retrieved": "The retrieval results include both historical sessions prepared for this scenario.",
  "extension-errors": "The extension reports zero execution errors.",
  "current-context-provenance": "The new evidence document contains the submitted current-context snapshot and uses context sources.",
  "new-meeting": "The save creates exactly one meeting with a new meeting ID.",
  "target-from-catalogue": "The update reads and writes the exact user-selected path from the current OKF catalogue.",
  "same-meeting-location": "The saved update retains the original file path and meeting ID.",
  "prior-content-preserved": "The updated document retains the complete original body before the appended update.",
  "prior-evidence-preserved": "The update retains the original source references and evidence files unchanged.",
  "single-meeting": "The update leaves exactly one meeting and creates no duplicate meeting.",
  "real-consultation": "Discussion opens an active consultation with real historical participants.",
  "consultation-target": "Follow-ups and consultation completion use the returned consultation ID and participating session IDs.",
  "real-historical-agents": "Confirmed native historical sessions run real Agents and produce completed private answers.",
  "private-follow-up": "The Agent privately asks the required historical participant and receives its answer before saving.",
  "participant-privacy": "Private answers are kept out of other participants' questions.",
  "participants-released": "Every historical Agent is released when the main Agent receives the evidence bundle.",
  "consultation-provenance": "New consultation evidence contains the actual private questions, answers, and each participant's indexed history.",
  "historical-files-unchanged": "Original native Pi history files remain byte-for-byte unchanged.",
  "indexed-evidence": "Returned evidence IDs belong to real SQLite-indexed turns with matching session IDs.",
  "reused-saved-document": "Knowledge reuse returns the same meeting, path, document bytes, and evidence without writing.",
} as const;

function ruleDescription(id: string, definition: StepDefinition): string {
  if (id.startsWith("tool:")) return `The Agent must execute ${id.slice(5)} for real and complete it successfully.`;
  if (id.startsWith("forbidden:")) return `The Agent must avoid calling ${id.slice(10)} in this step.`;
  assert(Object.hasOwn(rules, id), `Unknown report check ID: ${id}`);
  const rule = rules[id as keyof typeof rules];
  if (id === "executions-completed" && definition.expectations.executionPolicy === "completed") return "Every tool call completes. Required tools must succeed, and saved documents must pass validation. Captured errors remain visible.";
  if (id === "persisted-okf" && definition.expectations.route === "context") return "The OKF file and its current-context evidence document are persisted.";
  if (id === "persisted-okf" && definition.expectations.route === "append") return "The updated OKF file, original evidence, and new evidence document are persisted.";
  if (id === "knowledge-unchanged" && definition.expectations.route === "knowledge") return "Reading saved knowledge leaves all documents, evidence, and directory indexes byte-for-byte unchanged.";
  if (id === "both-fixtures-retrieved" && definition.expectations.operation) return "The evidence includes every historical session available at this step, including the new revision during append.";
  if (id === "persisted-okf" && definition.expectations.route === "knowledge") return "The returned OKF and all its evidence documents match real saved files.";
  if (id === "target-from-catalogue" && definition.expectations.route === "knowledge") return "The read uses a meeting ID returned by a completed knowledge catalogue inspection.";
  if (id === "tool-order") return `${rule}\n${definition.expectations.order.join(" → ")}`;
  if (id === "literal-search-inputs") return `${rule}\nTopic: ${definition.expectations.primaryEntity}`;
  return rule;
}

function json<T>(path: string): T { return JSON.parse(readFileSync(path, "utf8")) as T; }
function optionalJson<T>(path: string): T | undefined { return existsSync(path) ? json<T>(path) : undefined; }

/** Read selected scenarios in their recorded order without model calls. */
export function loadReportRun(directory: string): ReportScenario[] {
  const raw = join(directory, "raw");
  const ids = json<string[]>(join(raw, "index.json"));
  assert(Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === "string" && /^[a-z0-9-]+$/.test(id)), "Invalid run scenario index");
  assert.equal(new Set(ids).size, ids.length, "Duplicate indexed scenarios");
  return ids.map(id => {
    const scenario = loadReportScenario(join(raw, id));
    assert.equal(scenario.id, id, "Scenario differs from the run index");
    return { ...scenario, run: basename(directory) };
  });
}

/** Read persisted scenario evidence only. Interrupted results remain pending. */
export function loadReportScenario(directory: string): ReportScenario {
  const definition = json<ScenarioDefinition>(join(directory, "scenario.json"));
  const summary = json<Summary>(join(directory, "summary.json"));
  assert(typeof definition.id === "string" && typeof definition.description === "string" && Array.isArray(definition.steps), "Invalid saved scenario");
  assert(["PASS", "FAIL", "ERROR"].includes(summary.status), "Invalid run status");
  assert(typeof summary.agent === "string" && typeof summary.judge === "string", "Missing model identities");
  const steps = definition.steps.map((step: StepDefinition) => {
    assert(typeof step.id === "string" && /^[a-z0-9-]+$/.test(step.id) && typeof step.prompt === "string", "Invalid step definition");
    const stepDir = join(directory, "steps", step.id);
    const input = optionalJson<{ prompt: string; sessionId?: string }>(join(stepDir, "input.json"));
    const checks = optionalJson<Check[]>(join(stepDir, "checks.json"));
    const review = optionalJson<{ criteria: JudgeCriterion[] }>(join(stepDir, "judge.json"));
    const answerPath = join(stepDir, "answer.md");
    if (summary.status !== "ERROR") assert(input && checks && review && existsSync(answerPath), "Completed run requires Q&A and both check results");
    const expectedIds = expectedCheckIds(step);
    if (checks) {
      assert(Array.isArray(checks), "Invalid saved checks");
      assert(new Set(checks.map(check => check.id)).size === checks.length, "Duplicate saved checks");
      for (const check of checks) assert(expectedIds.includes(check.id) && typeof check.passed === "boolean", "Invalid saved check result");
      if (summary.status !== "ERROR") assert.deepEqual(checks.map(check => check.id).sort(), [...expectedIds].sort(), "Completed step requires every deterministic verdict");
    }
    const checkRows = expectedIds.map(id => {
      const check = checks?.find(item => item.id === id);
      return { id, rule: ruleDescription(id, step), status: check ? check.passed ? "PASS" : "FAIL" : "PENDING", evidence: check?.evidence ?? "This check has no recorded result yet." } as ReportRule;
    });
    const reviewCriteria = review ? parseJudge(JSON.stringify({ criteria: review.criteria }), step.expectations.semantics.map(criterion => criterion.id)) : undefined;
    const reviewRows = step.expectations.semantics.map(criterion => {
      const result = reviewCriteria?.find(item => item.id === criterion.id);
      return { id: criterion.id, rule: criterion.requirement, status: result ? result.passed ? "PASS" : "FAIL" : "PENDING", evidence: result?.evidence ?? "The Judge has no valid verdict yet." } as ReportRule;
    });
    const rawReview = optionalJson<{ response: { content: { type: string; text?: string }[]; errorMessage?: string } }>(join(stepDir, "judge-response.json"));
    const reviewAnswer = rawReview ? rawReview.response.content.filter(part => part.type === "text").map(part => part.text ?? "").join("\n") + (rawReview.response.errorMessage ? `\n${rawReview.response.errorMessage}` : "") : undefined;
    const rows = [...checkRows, ...reviewRows];
    const status: ReportStatus = summary.errorStep === step.id ? "ERROR" : rows.some(row => row.status === "FAIL") ? "FAIL" : rows.every(row => row.status === "PASS") && input && existsSync(answerPath) ? "PASS" : "PENDING";
    const recordedTraces = optionalJson<ToolTrace[]>(join(stepDir, "traces.json"));
    const traces = recordedTraces ?? [];
    assert(traces.every(trace => trace.stepId === step.id), "Step traces must belong to the evaluated step");
    const recordedMetrics = optionalJson<unknown>(join(stepDir, "metrics.json"));
    const metrics = recordedMetrics === undefined ? undefined : readStepMetrics(recordedMetrics, step.id);
    return { id: step.id, status, sessionId: input?.sessionId, dialogue: optionalJson<ConversationTurn[]>(join(stepDir, "dialogue.json")), question: input?.prompt ?? step.prompt, submitted: !!input, answer: existsSync(answerPath) ? readFileSync(answerPath, "utf8") : undefined, checks: checkRows, reviews: reviewRows, reviewAnswer, traces, tracesRecorded: recordedTraces !== undefined, metrics, requiredOrder: step.expectations.order, executionPolicy: step.expectations.executionPolicy, artifact: optionalJson<SavedArtifact>(join(stepDir, "artifact.json")), consultation: optionalJson<ConsultationObservation>(join(stepDir, "consultation.json")), storage: optionalJson<StorageState>(join(stepDir, "storage.json")) };
  });
  if (summary.status === "PASS") assert(steps.length > 0 && steps.every(step => step.status === "PASS"), "Passing scenario requires every step to pass");
  return { id: definition.id, description: definition.description, run: basename(directory), status: summary.status, agent: summary.agent, judge: summary.judge, durationMs: summary.durationMs, error: summary.error, steps };
}
