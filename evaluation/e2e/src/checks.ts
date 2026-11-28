import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import type { ScenarioStep } from "./scenario.ts";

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

const routeChecks = {
  conversation: ["knowledge-unchanged"],
  transcript: ["inspect-root-first", "literal-search-inputs", "real-cross-session-retrieval", "save-after-last-evidence", "transcript-provenance", "both-fixtures-retrieved"],
  context: ["current-context-provenance", "new-meeting"],
  append: ["inspect-root-first", "current-context-provenance", "target-from-catalogue", "same-meeting-location", "prior-content-preserved", "prior-evidence-preserved", "single-meeting"],
} as const;

export function expectedCheckIds(step: ScenarioStep): string[] {
  assert(Object.hasOwn(routeChecks, step.expectations.route), "Unknown scenario evidence route");
  return [
    ...step.expectations.requiredTools.map(tool => `tool:${tool}`), ...step.expectations.forbiddenTools.map(tool => `forbidden:${tool}`),
    "executions-completed", "tool-order", "conversation-continuity",
    ...(step.expectations.route === "conversation" ? [] : ["complete-original-question", "persisted-okf", "final-is-saved-document"]),
    ...routeChecks[step.expectations.route], "extension-errors",
  ];
}

export function checkStep(step: ScenarioStep, allTraces: ToolTrace[], finalAnswer: string, artifact?: SavedArtifact, storage?: StorageState): Check[] {
  const traces = allTraces.filter(trace => trace.stepId === step.id);
  const route = step.expectations.route;
  const checks: Check[] = [];
  const add = (id: string, passed: boolean, evidence: unknown) => checks.push({ id, passed, evidence: typeof evidence === "string" ? evidence : JSON.stringify(evidence ?? null) });
  const successful = (name: string) => traces.filter(trace => trace.name === name && trace.end !== undefined && trace.isError === false);
  for (const tool of step.expectations.requiredTools) add(`tool:${tool}`, successful(tool).length > 0, traces.filter(trace => trace.name === tool));
  for (const tool of step.expectations.forbiddenTools) {
    const calls = traces.filter(trace => trace.name === tool);
    add(`forbidden:${tool}`, calls.length === 0, { tool, inspectedCallCount: traces.length, calls });
  }
  add("executions-completed", traces.every(trace => trace.end !== undefined && trace.isError === false), traces.map(({ callId, name, isError, end }) => ({ callId, name, isError, end })));
  const ordered = step.expectations.order.map(name => successful(name)[0]);
  add("tool-order", ordered.every((trace, index) => !!trace && (index === 0 || trace.start > ordered[index - 1]!.end!)), ordered.map(trace => trace && { name: trace.name, start: trace.start, end: trace.end }));
  if (route === "conversation") {
    add("knowledge-unchanged", !!storage?.before && !!storage.after && JSON.stringify(storage.before) === JSON.stringify(storage.after), { before: storage?.before, after: storage?.after });
    return checks;
  }
  const save = successful(route === "transcript" ? "finish_memory_recall" : "write_okf").at(-1);
  add("complete-original-question", save?.args.question === step.prompt, save?.args.question);
  const minimumEvidence = route === "context" ? 1 : route === "append" ? (storage?.existing?.evidence.length ?? 1) + 1 : 2;
  add("persisted-okf", !!artifact?.markdown && artifact.evidence.length >= minimumEvidence, artifact?.path ?? "No saved artifact");
  add("final-is-saved-document", !!artifact && finalAnswer === artifact.markdown, artifact?.path ?? "No saved artifact");
  if (route !== "context") {
    const inspection = successful("inspect_memory_knowledge")[0];
    add("inspect-root-first", !!inspection && (inspection.args.directory === undefined || inspection.args.directory === ""), inspection?.args);
  }
  if (route === "transcript") checkTranscript(traces, artifact, save, step, add);
  else {
    const sources = artifact ? readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[] : undefined;
    const newest = sources?.at(-1);
    const evidence = newest && artifact?.evidence.find(document => document.path === join(dirname(artifact.path), newest.resource));
    const snapshot = save?.args.context;
    add("current-context-provenance", !!sources?.length && sources.every(source => source.id.startsWith("context-")) &&
      typeof snapshot === "string" && snapshot.trim().length > 0 && !!evidence && readFrontmatter(evidence.markdown).type === "Current Context Evidence" &&
      evidence.markdown.includes(`# Current context\n\n${snapshot}`), { sources, snapshot, evidence });
    if (route === "context") add("new-meeting", !!artifact && save?.args.meeting_id == null && storage?.meetings.length === 1 && storage.meetings[0]?.meeting_id === artifact.meetingId, storage);
    else {
      const previous = storage?.existing;
      const catalogued = successful("inspect_memory_knowledge").filter(trace => save && trace.end! < save.start).flatMap(trace =>
        (trace.restoredResult?.details as { meetings?: { meeting_id: string }[] } | undefined)?.meetings ?? []);
      add("target-from-catalogue", typeof save?.args.meeting_id === "string" && catalogued.some(meeting => meeting.meeting_id === save.args.meeting_id), { requested: save?.args.meeting_id, catalogued });
      add("same-meeting-location", !!previous && !!artifact && save?.args.meeting_id === previous.meetingId && artifact.meetingId === previous.meetingId && artifact.path === previous.path &&
        !!storage?.meetings.some(meeting => meeting.meeting_id === previous.meetingId && meeting.relative_path === previous.path), { before: previous?.path, after: artifact?.path, meetingId: save?.args.meeting_id });
      add("prior-content-preserved", !!previous && !!artifact && conceptBody(artifact.markdown).startsWith(conceptBody(previous.markdown)), { before: previous?.markdown, after: artifact?.markdown });
      const oldSources = previous && readFrontmatter(previous.markdown).sources as unknown[];
      add("prior-evidence-preserved", !!previous && !!artifact && Array.isArray(oldSources) && JSON.stringify(sources?.slice(0, oldSources.length)) === JSON.stringify(oldSources) &&
        previous.evidence.every(old => artifact.evidence.some(current => current.path === old.path && current.markdown === old.markdown)), { before: previous?.evidence, after: artifact?.evidence });
      add("single-meeting", storage?.meetings.length === 1, storage?.meetings);
    }
  }
  return checks;
}

function conceptBody(markdown: string): string { readFrontmatter(markdown); return markdown.slice(markdown.indexOf("\n---\n", 4) + 5); }

function checkTranscript(traces: ToolTrace[], artifact: SavedArtifact | undefined, save: ToolTrace | undefined, step: ScenarioStep, add: (id: string, passed: boolean, evidence: unknown) => void): void {
  const recall = traces.find(trace => trace.name === "recall_memory" && trace.end !== undefined && trace.isError === false);
  add("literal-search-inputs", recall?.args.primary_entity === step.expectations.primaryEntity && Array.isArray(recall.args.entities) && recall.args.entities.includes(step.expectations.primaryEntity) && recall.args.question === step.prompt, recall?.args);
  const details = recall?.restoredResult?.details as { mode?: string; recallMode?: string; global?: { results?: { session_id: string; turn_id: string }[] }; project?: { results?: { session_id: string; turn_id: string }[] } } | undefined;
  const returned = [...(details?.global?.results ?? []), ...(details?.project?.results ?? [])];
  add("real-cross-session-retrieval", details?.mode === "transcript" && details.recallMode === "normal" && new Set(returned.map(turn => turn.session_id)).size >= 2, details);
  const lastEvidence = traces.filter(trace => ["recall_memory", "fetch_session", "review_jev_filtered"].includes(trace.name)).at(-1);
  add("save-after-last-evidence", !!save && !!lastEvidence && lastEvidence.end !== undefined && save.start > lastEvidence.end, { save: save?.start, evidenceEnd: lastEvidence?.end });
  const sources = artifact && readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[];
  const turns = new Set(returned.map(turn => turn.turn_id));
  for (const trace of traces.filter(trace => trace.end !== undefined && trace.isError === false)) {
    if (trace.name === "fetch_session") {
      const fetched = trace.restoredResult?.details as { fetchedTurnIds?: string[] } | undefined;
      for (const id of fetched?.fetchedTurnIds ?? []) turns.add(id);
    }
    if (trace.name === "review_jev_filtered") {
      const reviewed = trace.restoredResult?.details as { results?: { turn: { turn_id: string } }[] } | undefined;
      for (const item of reviewed?.results ?? []) turns.add(item.turn.turn_id);
    }
  }
  const evidenceSources = artifact?.evidence.flatMap(document => (readFrontmatter(document.markdown).sources ?? []) as { id: string }[]) ?? [];
  add("transcript-provenance", Array.isArray(sources) && sources.length >= 2 && sources.every(source => source.id.startsWith("transcript-")) && evidenceSources.length >= 2 && evidenceSources.every(source => turns.has(source.id)), { sources, evidenceSources });
}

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
