// Decode archived step assessments only. New runs use checkScenario.
import assert from "node:assert/strict";
import { isAppend, isHistorical, type LegacyScenarioStep } from "../scenarios/scenario.ts";
export interface Check { id: string; passed: boolean; evidence: string; }
export interface JudgeCriterion { id: string; passed: boolean; evidence: string; }
const append = ["target-from-catalogue", "same-meeting-location", "prior-content-preserved", "prior-evidence-preserved", "single-meeting"];
const routes = {
  conversation: ["knowledge-unchanged"],
  transcript: ["native-file-write", "okf-validation", "literal-search-inputs", "real-cross-session-retrieval", "save-after-last-evidence", "transcript-provenance", "both-fixtures-retrieved"],
  consultation: ["native-file-write", "okf-validation", "literal-search-inputs", "real-consultation", "consultation-target", "save-after-last-evidence", "consultation-provenance", "both-fixtures-retrieved", "real-historical-agents", "private-follow-up", "participant-privacy", "participants-released"],
  knowledge: ["native-read", "knowledge-unchanged", "reused-saved-document"],
  context: ["native-file-write", "okf-validation", "current-context-provenance", "new-meeting"],
  append: ["native-read", "native-file-write", "okf-validation", "current-context-provenance", ...append],
};
export function expectedCheckIds(step: LegacyScenarioStep): string[] {
  assert(Object.hasOwn(routes, step.expectations.route));
  return [...new Set([
    ...step.expectations.requiredTools.map(tool => `tool:${tool}`), ...step.expectations.forbiddenTools.map(tool => `forbidden:${tool}`),
    "executions-completed", "tool-order", "conversation-continuity",
    ...(step.expectations.route === "conversation" ? [] : [...(step.expectations.route === "knowledge" ? [] : ["complete-original-question"]), "persisted-okf", step.expectations.finalOutput === "saved-path" ? "saved-path-reported" : "final-is-saved-document"]),
    ...routes[step.expectations.route],
    ...(isHistorical(step) && step.expectations.operation ? ["historical-files-unchanged", "indexed-evidence"] : []),
    ...(isAppend(step) ? ["native-read", ...append] : []),
    ...(isHistorical(step) && step.expectations.operation === "create" ? ["new-meeting"] : []), "extension-errors",
  ])];
}
export function parseJudge(text: string, ids: readonly string[]): JudgeCriterion[] {
  const result = JSON.parse(text) as { criteria: JudgeCriterion[] };
  assert.deepEqual(Object.keys(result), ["criteria"]);
  assert(Array.isArray(result.criteria));
  assert.deepEqual(result.criteria.map(item => item.id).sort(), [...ids].sort());
  for (const item of result.criteria) {
    assert.deepEqual(Object.keys(item).sort(), ["evidence", "id", "passed"]);
    assert(typeof item.passed === "boolean" && typeof item.evidence === "string" && item.evidence.trim());
  }
  return result.criteria;
}
