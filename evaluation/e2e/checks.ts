import assert from "node:assert/strict";
import { parse } from "yaml";
import type { Scenario } from "./scenario.ts";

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
export interface SavedArtifact { path: string; markdown: string; evidence: { path: string; markdown: string }[]; }

export function checkStep(scenario: Scenario, traces: ToolTrace[], finalAnswer: string, artifact?: SavedArtifact): Check[] {
  const step = scenario.steps[0];
  const checks: Check[] = [];
  const add = (id: string, passed: boolean, evidence: string) => checks.push({ id, passed, evidence });
  const successful = (name: string) => traces.filter(trace => trace.name === name && trace.end !== undefined && trace.isError === false);
  for (const tool of step.expectations.requiredTools) add(`tool:${tool}`, successful(tool).length > 0, JSON.stringify(traces.filter(trace => trace.name === tool)));
  for (const tool of step.expectations.forbiddenTools) add(`forbidden:${tool}`, !traces.some(trace => trace.name === tool), tool);
  add("executions-completed", traces.every(trace => trace.end !== undefined && trace.isError === false), JSON.stringify(traces.map(({ callId, name, isError, end }) => ({ callId, name, isError, end }))));
  const ordered = step.expectations.order.map(name => successful(name)[0]);
  add("tool-order", ordered.every((trace, index) => !!trace && (index === 0 || trace.start > ordered[index - 1]!.end!)), JSON.stringify(ordered.map(trace => trace && { name: trace.name, start: trace.start, end: trace.end })));
  const inspection = successful("inspect_memory_knowledge")[0];
  add("inspect-root-first", !!inspection && (inspection.args.directory === undefined || inspection.args.directory === ""), JSON.stringify(inspection?.args));
  const recall = successful("recall_memory")[0];
  add("literal-search-inputs", recall?.args.primary_entity === step.expectations.primaryEntity && Array.isArray(recall.args.entities) && recall.args.entities.includes(step.expectations.primaryEntity) && recall.args.question === step.prompt, JSON.stringify(recall?.args));
  const details = recall?.restoredResult?.details as { mode?: string; recallMode?: string; global?: { results?: { session_id: string; turn_id: string }[] }; project?: { results?: { session_id: string; turn_id: string }[] } } | undefined;
  const sessions = new Set([...(details?.global?.results ?? []), ...(details?.project?.results ?? [])].map(turn => turn.session_id));
  add("real-cross-session-retrieval", details?.mode === "transcript" && details.recallMode === "normal" && sessions.size >= 2, JSON.stringify(details));
  const finish = successful("finish_memory_recall").at(-1);
  const lastEvidence = traces.filter(trace => ["recall_memory", "fetch_session", "review_jev_filtered"].includes(trace.name)).at(-1);
  add("save-after-last-evidence", !!finish && !!lastEvidence && lastEvidence.end !== undefined && finish.start > lastEvidence.end, JSON.stringify({ save: finish?.start, evidenceEnd: lastEvidence?.end }));
  add("complete-original-question", finish?.args.question === step.prompt, JSON.stringify(finish?.args.question));
  add("persisted-okf", !!artifact?.markdown && artifact.evidence.length >= 2, artifact?.path ?? "No saved artifact");
  add("final-is-saved-document", !!artifact && finalAnswer === artifact.markdown, artifact?.path ?? "No saved artifact");
  if (artifact) {
    const metadata = readFrontmatter(artifact.markdown);
    const sources = metadata.sources as { id: string; resource: string }[] | undefined;
    const turns = new Set([...(details?.global?.results ?? []), ...(details?.project?.results ?? [])].map(turn => turn.turn_id));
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
    const evidenceSources = artifact.evidence.flatMap(document => (readFrontmatter(document.markdown).sources ?? []) as { id: string }[]);
    add("transcript-provenance", Array.isArray(sources) && sources.length >= 2 && sources.every(source => source.id.startsWith("transcript-")) && evidenceSources.length >= 2 && evidenceSources.every(source => turns.has(source.id)), JSON.stringify({ sources, evidenceSources }));
  }
  return checks;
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
