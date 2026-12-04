// Grade deterministic requirements from completed executions and saved files.
// Shared evidence contracts connect observation, model grading, and reports.
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import type { OkfValidationResult } from "../../../../src/knowledge/okf/okf-validation.ts";
import { isAppend, isHistorical, type ScenarioStep } from "../scenarios/scenario.ts";
import { checkHistorical, historyCheckIds, type HistoryRuntimeEvidence } from "./history-checks.ts";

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
  artifactValidation?: OkfValidationResult;
  meetings: KnowledgeSnapshot["meetings"];
  before?: KnowledgeSnapshot;
  after?: KnowledgeSnapshot;
}

const appendCheckIds = ["target-from-catalogue", "same-meeting-location", "prior-content-preserved", "prior-evidence-preserved", "single-meeting"];
const routeChecks = {
  conversation: ["knowledge-unchanged"],
  transcript: ["native-file-write", "okf-validation", "literal-search-inputs", "real-cross-session-retrieval", "save-after-last-evidence", "transcript-provenance", "both-fixtures-retrieved"],
  consultation: ["native-file-write", "okf-validation", "literal-search-inputs", "real-consultation", "consultation-target", "save-after-last-evidence", "consultation-provenance", "both-fixtures-retrieved", "real-historical-agents", "private-follow-up", "participant-privacy", "participants-released"],
  knowledge: ["native-read", "knowledge-unchanged", "reused-saved-document"],
  context: ["native-file-write", "okf-validation", "current-context-provenance", "new-meeting"],
  append: ["native-read", "native-file-write", "okf-validation", "current-context-provenance", ...appendCheckIds],
} as const;

export function expectedCheckIds(step: ScenarioStep): string[] {
  assert(Object.hasOwn(routeChecks, step.expectations.route), "Unknown scenario evidence route");
  return [...new Set([
    ...step.expectations.requiredTools.map(tool => `tool:${tool}`), ...step.expectations.forbiddenTools.map(tool => `forbidden:${tool}`),
    "executions-completed", "tool-order", "conversation-continuity",
    ...(step.expectations.route === "conversation" ? [] : [...(step.expectations.route === "knowledge" ? [] : ["complete-original-question"]), "persisted-okf", step.expectations.finalOutput === "saved-path" ? "saved-path-reported" : "final-is-saved-document"]),
    ...routeChecks[step.expectations.route], ...historyCheckIds(step),
    ...(isAppend(step) ? ["native-read", ...appendCheckIds] : []),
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
  add("executions-completed", traces.every(trace => trace.end !== undefined && (step.expectations.executionPolicy === "completed" ? typeof trace.isError === "boolean" : trace.isError === false)), traces.map(({ callId, name, isError, end }) => ({ callId, name, isError, end })));
  const ordered = step.expectations.order.map(name => successful(name)[0]);
  add("tool-order", ordered.every((trace, index) => !!trace && (index === 0 || trace.start > ordered[index - 1]!.end!)), ordered.map(trace => trace && { name: trace.name, start: trace.start, end: trace.end }));
  if (route === "conversation" || route === "knowledge") {
    add("knowledge-unchanged", !!storage?.before && !!storage.after && JSON.stringify(storage.before) === JSON.stringify(storage.after), { before: storage?.before, after: storage?.after });
    if (route === "conversation") return checks;
  }
  const fileMutations = traces.filter(trace => ["write", "edit", "bash"].includes(trace.name) && trace.end !== undefined && trace.isError === false);
  const save = fileMutations.filter(trace => _samePath(_nativePath(trace), artifact?.path)).at(-1) ?? fileMutations.at(-1);
  const finish = successful("finish_session_consultation").at(-1);
  const validation = successful("validate_okf").at(-1);
  const nativeRead = successful("read").at(-1);
  if (route !== "knowledge") {
    const question = successful("recall_memory").at(-1)?.args.question ?? step.prompt;
    add("complete-original-question", question === step.prompt, question);
  }
  const minimumEvidence = isAppend(step) ? (storage?.existing?.evidence.length ?? 1) + 1 : route === "knowledge" ? (storage?.existing?.evidence.length ?? 1) : route === "context" ? 1 : 2;
  add("persisted-okf", !!artifact?.markdown && storage?.artifactValidation?.valid !== false && artifact.evidence.length >= minimumEvidence, storage?.artifactValidation ?? artifact?.path ?? "No saved artifact");
  if (step.expectations.finalOutput === "saved-path") {
    add("saved-path-reported", !!artifact && finalAnswer.includes(artifact.path), artifact?.path ?? "No saved artifact");
  } else {
    add("final-is-saved-document", !!artifact && finalAnswer === artifact.markdown, artifact?.path ?? "No saved artifact");
  }
  if (route === "knowledge") {
    add("native-read", !!nativeRead, nativeRead?.args);
    const previous = storage?.existing;
    const evidenceMatches = !!previous && !!artifact && artifact.evidence.length === previous.evidence.length && artifact.evidence.every((document, index) => _samePath(document.path, previous.evidence[index]?.path) && document.markdown === previous.evidence[index]?.markdown);
    const documentMatches = !!previous && !!artifact && artifact.meetingId === previous.meetingId && _samePath(artifact.path, previous.path) && artifact.markdown === previous.markdown && evidenceMatches;
    add("reused-saved-document", !!nativeRead && !!previous && _samePath(nativeRead.args.path, previous.path) && documentMatches, { before: previous?.path, read: nativeRead?.args, after: artifact?.path, documentMatches, evidenceMatches });
    return checks;
  }
  if (isAppend(step)) add("native-read", !!nativeRead, nativeRead?.args);
  add("native-file-write", fileMutations.length > 0, fileMutations.map(trace => ({ name: trace.name, args: trace.args })));
  const validationDetails = validation?.restoredResult?.details as { valid?: boolean } | undefined;
  add("okf-validation", validationDetails?.valid === true, validationDetails ?? validation?.args);
  if (isHistorical(step)) checkHistorical(step, traces, artifact, save, finish, storage, runtime, add);
  else {
    const sources = artifact ? readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[] : undefined;
    const newest = sources?.at(-1);
    const evidence = newest && artifact?.evidence.find(document => document.path === join(dirname(artifact.path), newest.resource));
    const evidenceWritten = !!evidence && fileMutations.some(trace => {
      const path = trace.args.path ?? trace.args.file_path;
      const payload = [trace.args.content, trace.args.newText, trace.args.command].filter((value): value is string => typeof value === "string").join("\n");
      const pathMatches = _samePath(path, evidence.path) || (trace.name === "bash" && JSON.stringify(trace.args).includes(evidence.path));
      return pathMatches && evidence.markdown.split("\n").filter(Boolean).every(line => payload.includes(line));
    });
    add("current-context-provenance", !!sources?.length && sources.every(source => typeof source.id === "string" && source.id.startsWith("context-")) && !!evidence && readFrontmatter(evidence.markdown).type === "Current Context Evidence" && evidenceWritten, { sources, evidence, evidenceWritten });
  }
  if (route === "context" || (isHistorical(step) && step.expectations.operation === "create")) {
    add("new-meeting", !!artifact && storage?.meetings.length === 1 && storage.meetings[0]?.meeting_id === artifact.meetingId, storage);
  }
  if (isAppend(step)) checkAppend(traces, artifact, save, storage, add);
  return checks;
}

function _nativePath(trace: ToolTrace | undefined): unknown {
  return trace?.args.path ?? trace?.args.file_path;
}

function _samePath(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = left.replaceAll("\\", "/");
  const b = right.replaceAll("\\", "/");
  return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
}

function checkTarget(traces: ToolTrace[], write: ToolTrace | undefined, artifact: SavedArtifact | undefined, add: CheckAdder): void {
  const readPaths = traces.filter(trace => trace.name === "read" && trace.isError === false && trace.end !== undefined && write && trace.end < write.start).map(trace => trace.args.path);
  const requested = _nativePath(write);
  add("target-from-catalogue", _samePath(requested, artifact?.path) && readPaths.some(path => _samePath(path, requested)), { requested, readPaths, artifactPath: artifact?.path });
}

function checkAppend(traces: ToolTrace[], artifact: SavedArtifact | undefined, write: ToolTrace | undefined, storage: StorageState | undefined, add: CheckAdder): void {
  checkTarget(traces, write, artifact, add);
  const previous = storage?.existing;
  const sources = artifact && readFrontmatter(artifact.markdown).sources as unknown[];
  const writePath = _nativePath(write);
  add("same-meeting-location", !!previous && !!artifact && artifact.meetingId === previous.meetingId && _samePath(artifact.path, previous.path) && _samePath(writePath, previous.path) && !!storage?.meetings.some(meeting => meeting.meeting_id === previous.meetingId && meeting.relative_path === previous.path), { before: previous?.path, after: artifact?.path, writePath });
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
