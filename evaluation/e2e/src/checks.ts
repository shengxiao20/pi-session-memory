import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import { isAppend, isHistorical, resultTool, type ScenarioStep } from "./scenario.ts";
import { checkHistorical, historyCheckIds, type HistoryRuntimeEvidence } from "./history-checks.ts";
import { checkOntology } from "./ontology-checks.ts";

export interface ToolTrace {
  stepId: string;
  callId: string;
  name: string;
  args: Record<string, unknown>;
  start: number;
  end?: number;
  isError?: boolean;
  result?: unknown;
  // MemoryContext restores real tool results immediately before the next model request.
  restoredResult?: { content: unknown; details: unknown };
}
export interface Check { id: string; passed: boolean; evidence: string; }
export type CheckAdder = (id: string, passed: boolean, evidence: unknown) => void;
export interface SavedArtifact { meetingId: string; path: string; markdown: string; evidence: { path: string; markdown: string }[]; }
export interface KnowledgeSnapshot {
  files: { path: string; content: string }[];
  meetings: readonly { meeting_id: string; relative_path: string }[];
}
export interface StorageState {
  existing?: SavedArtifact;
  meetings: KnowledgeSnapshot["meetings"];
  before?: KnowledgeSnapshot;
  after?: KnowledgeSnapshot;
}

const appendCheckIds = ["target-from-catalogue", "same-meeting-location", "prior-content-preserved", "prior-evidence-preserved", "single-meeting"];
const routeChecks = {
  conversation: ["knowledge-unchanged"],
  ontology: ["knowledge-unchanged", "ontology-query-evidence", "ontology-source-citation"],
  transcript: ["inspect-root-first", "literal-search-inputs", "real-cross-session-retrieval", "save-after-last-evidence", "transcript-provenance", "both-fixtures-retrieved"],
  consultation: ["inspect-root-first", "literal-search-inputs", "real-consultation", "consultation-target", "save-after-last-evidence", "consultation-provenance", "both-fixtures-retrieved", "real-historical-agents", "private-follow-up", "participant-privacy", "participants-released"],
  knowledge: ["inspect-root-first", "target-from-catalogue", "knowledge-unchanged", "reused-saved-document"],
  context: ["current-context-provenance", "new-meeting"],
  append: ["inspect-root-first", "current-context-provenance", ...appendCheckIds],
} as const;

export function expectedCheckIds(step: ScenarioStep): string[] {
  assert(Object.hasOwn(routeChecks, step.expectations.route), "Unknown scenario evidence route");
  return [...new Set([
    ...step.expectations.requiredTools.map(tool => `tool:${tool}`), ...step.expectations.forbiddenTools.map(tool => `forbidden:${tool}`),
    "executions-completed", "tool-order", "conversation-continuity",
    ...(["conversation", "ontology"].includes(step.expectations.route) ? [] : [...(step.expectations.route === "knowledge" ? [] : ["complete-original-question"]), "persisted-okf", "final-is-saved-document"]),
    ...routeChecks[step.expectations.route], ...historyCheckIds(step),
    ...(isAppend(step) ? appendCheckIds : []),
    ...(isHistorical(step) && step.expectations.operation === "create" ? ["new-meeting"] : []), "extension-errors",
  ])];
}

export function checkStep(step: ScenarioStep, allTraces: ToolTrace[], finalAnswer: string, artifact?: SavedArtifact, storage?: StorageState, runtime?: HistoryRuntimeEvidence): Check[] {
  const traces = allTraces.filter(trace => trace.stepId === step.id);
  const route = step.expectations.route;
  const checks: Check[] = [];
  const add: CheckAdder = (id, passed, evidence) => checks.push({ id, passed, evidence: typeof evidence === "string" ? evidence : JSON.stringify(evidence ?? null) });
  const successful = (name: string | undefined) => traces.filter(trace => trace.name === name && trace.end !== undefined && trace.isError === false);
  for (const tool of step.expectations.requiredTools) add(`tool:${tool}`, successful(tool).length > 0, traces.filter(trace => trace.name === tool));
  for (const tool of step.expectations.forbiddenTools) {
    const calls = traces.filter(trace => trace.name === tool);
    add(`forbidden:${tool}`, calls.length === 0, { tool, inspectedCallCount: traces.length, calls });
  }
  add("executions-completed", traces.every(trace => trace.end !== undefined && trace.isError === false), traces.map(({ callId, name, isError, end }) => ({ callId, name, isError, end })));
  const ordered = step.expectations.order.map(name => successful(name)[0]);
  add("tool-order", ordered.every((trace, index) => !!trace && (index === 0 || trace.start > ordered[index - 1]!.end!)), ordered.map(trace => trace && { name: trace.name, start: trace.start, end: trace.end }));
  if (route === "conversation" || route === "knowledge" || route === "ontology") {
    add("knowledge-unchanged", !!storage?.before && !!storage.after && JSON.stringify(storage.before) === JSON.stringify(storage.after), { before: storage?.before, after: storage?.after });
    if (route === "ontology") {
      checkOntology(step, traces, finalAnswer, add);
      return checks;
    }
    if (route === "conversation") return checks;
  }
  const save = successful(resultTool(step)).at(-1);
  if (route !== "knowledge") {
    const question = route === "consultation" ? successful("recall_memory").at(-1)?.args.question : save?.args.question;
    add("complete-original-question", question === step.prompt && (route !== "consultation" || !!artifact?.markdown.includes(step.prompt)), question);
  }
  const minimumEvidence = isAppend(step) ? (storage?.existing?.evidence.length ?? 1) + 1 : route === "knowledge" ? (storage?.existing?.evidence.length ?? 1) : route === "context" ? 1 : 2;
  add("persisted-okf", !!artifact?.markdown && artifact.evidence.length >= minimumEvidence, artifact?.path ?? "No saved artifact");
  add("final-is-saved-document", !!artifact && finalAnswer === artifact.markdown, artifact?.path ?? "No saved artifact");
  if (route !== "context") {
    const inspection = successful("inspect_memory_knowledge")[0];
    add("inspect-root-first", !!inspection && (inspection.args.directory === undefined || inspection.args.directory === ""), inspection?.args);
  }
  if (route === "knowledge") {
    checkTarget(traces, save, add);
    add("reused-saved-document", !!save && !!artifact && !!storage?.existing && save.args.meeting_id === storage.existing.meetingId && JSON.stringify(artifact) === JSON.stringify(storage.existing), { before: storage?.existing, after: artifact });
    return checks;
  }
  if (isHistorical(step)) checkHistorical(step, traces, artifact, save, storage, runtime, add);
  else {
    const sources = artifact ? readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[] : undefined;
    const newest = sources?.at(-1);
    const evidence = newest && artifact?.evidence.find(document => document.path === join(dirname(artifact.path), newest.resource));
    const snapshot = save?.args.context;
    add("current-context-provenance", !!sources?.length && sources.every(source => source.id.startsWith("context-")) && typeof snapshot === "string" && snapshot.trim().length > 0 && !!evidence && readFrontmatter(evidence.markdown).type === "Current Context Evidence" && evidence.markdown.includes(`# Current context\n\n${snapshot}`), { sources, snapshot, evidence });
  }
  if (route === "context" || (isHistorical(step) && step.expectations.operation === "create")) {
    add("new-meeting", !!artifact && save?.args.meeting_id == null && storage?.meetings.length === 1 && storage.meetings[0]?.meeting_id === artifact.meetingId, storage);
  }
  if (isAppend(step)) checkAppend(traces, artifact, save, storage, add);
  return checks;
}

function checkTarget(traces: ToolTrace[], save: ToolTrace | undefined, add: CheckAdder): void {
  const catalogued = traces.filter(trace => trace.name === "inspect_memory_knowledge" && trace.isError === false && trace.end !== undefined && save && trace.end < save.start).flatMap(trace => (trace.restoredResult?.details as { meetings?: { meeting_id: string }[] } | undefined)?.meetings ?? []);
  add("target-from-catalogue", typeof save?.args.meeting_id === "string" && catalogued.some(meeting => meeting.meeting_id === save.args.meeting_id), { requested: save?.args.meeting_id, catalogued });
}

function checkAppend(traces: ToolTrace[], artifact: SavedArtifact | undefined, save: ToolTrace | undefined, storage: StorageState | undefined, add: CheckAdder): void {
  checkTarget(traces, save, add);
  const previous = storage?.existing;
  const sources = artifact && readFrontmatter(artifact.markdown).sources as unknown[];
  add("same-meeting-location", !!previous && !!artifact && save?.args.meeting_id === previous.meetingId && artifact.meetingId === previous.meetingId && artifact.path === previous.path && !!storage?.meetings.some(meeting => meeting.meeting_id === previous.meetingId && meeting.relative_path === previous.path), { before: previous?.path, after: artifact?.path, meetingId: save?.args.meeting_id });
  add("prior-content-preserved", !!previous && !!artifact && conceptBody(artifact.markdown).startsWith(conceptBody(previous.markdown)), { before: previous?.markdown, after: artifact?.markdown });
  const oldSources = previous && readFrontmatter(previous.markdown).sources as unknown[];
  add("prior-evidence-preserved", !!previous && !!artifact && Array.isArray(oldSources) && JSON.stringify(sources?.slice(0, oldSources.length)) === JSON.stringify(oldSources) && previous.evidence.every(old => artifact.evidence.some(current => current.path === old.path && current.markdown === old.markdown)), { before: previous?.evidence, after: artifact?.evidence });
  add("single-meeting", storage?.meetings.length === 1, storage?.meetings);
}

function conceptBody(markdown: string): string { readFrontmatter(markdown); return markdown.slice(markdown.indexOf("\n---\n", 4) + 5); }

export function readFrontmatter(markdown: string): Record<string, unknown> {
  assert(markdown.startsWith("---\n"), "Expected OKF frontmatter");
  const end = markdown.indexOf("\n---\n", 4);
  assert(end >= 0, "Unclosed OKF frontmatter");
  const metadata: unknown = parse(markdown.slice(4, end));
  assert(metadata && typeof metadata === "object" && !Array.isArray(metadata), "Expected frontmatter mapping");
  return metadata as Record<string, unknown>;
}

export interface JudgeCriterion { id: string; passed: boolean; evidence: string; }
export function stepVerdict(checks: Check[], criteria: JudgeCriterion[]): "PASS" | "FAIL" {
  return checks.length > 0 && criteria.length > 0 && checks.every(check => check.passed) && criteria.every(criterion => criterion.passed) ? "PASS" : "FAIL";
}
export function scenarioVerdict(expectedSteps: readonly string[], results: readonly { id: string; status: "PASS" | "FAIL" }[]): "PASS" | "FAIL" {
  return expectedSteps.length > 0 && results.length === expectedSteps.length && expectedSteps.every((id, index) => results[index]?.id === id && results[index]?.status === "PASS") ? "PASS" : "FAIL";
}
export function parseJudge(text: string, criterionIds: readonly string[]): JudgeCriterion[] {
  const result: unknown = JSON.parse(text);
  assert(result && typeof result === "object" && !Array.isArray(result), "Invalid Judge object");
  assert.deepEqual(Object.keys(result).sort(), ["criteria"]);
  const criteria = (result as { criteria: unknown }).criteria;
  assert(Array.isArray(criteria), "Judge criteria must be an array");
  assert.deepEqual(criteria.map(item => item?.id).sort(), [...criterionIds].sort(), "Judge must assess each criterion once");
  for (const item of criteria) {
    assert.deepEqual(Object.keys(item).sort(), ["evidence", "id", "passed"]);
    assert(typeof item.passed === "boolean", "Judge verdict must be boolean");
    assert(typeof item.evidence === "string" && item.evidence.trim(), "Judge must provide evidence or describe missing evidence");
  }
  return criteria;
}
