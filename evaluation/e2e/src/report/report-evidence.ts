// Explain recorded verdicts from captured calls, dialogue, and file contents.
// Keep conflicting observations visible rather than replacing saved verdicts.
import assert from "node:assert/strict";
import { posix } from "node:path";
import { readFrontmatter, type KnowledgeSnapshot, type SavedArtifact } from "../assessment/checks.ts";
import { compareKnowledge, diffText, type FileDifference } from "./report-diff.ts";
import type { ReportRule, ReportStep } from "./report-data.ts";

export interface EvidenceView {
  summary: string;
  facts?: { label: string; value: string }[];
  callIds?: string[];
  callCounts?: { inspected: number; matching: number; successful: number };
  filePaths?: string[];
  fileLabels?: Record<string, string>;
  dialogue?: boolean;
  details?: { title: string; text: string }[];
  differences?: FileDifference[];
  conflict?: string;
}

function observed(row: ReportRule, passed: boolean, view: EvidenceView): EvidenceView {
  if ((row.status === "PASS") !== passed) view.conflict = `Recorded ${row.status} conflicts with the captured evidence.`;
  return view;
}
function sources(artifact: SavedArtifact): { id: string; resource: string }[] {
  return readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[];
}
function artifactSnapshot(artifact: SavedArtifact): KnowledgeSnapshot {
  return { meetings: [], files: [{ path: artifact.path, content: artifact.markdown }, ...artifact.evidence.map(file => ({ path: file.path, content: file.markdown }))] };
}
function documentBody(markdown: string): string {
  readFrontmatter(markdown);
  return markdown.slice(markdown.indexOf("\n---\n", 4) + 5);
}
function contextUnavailable(row: ReportRule, resource: string): EvidenceView {
  return { summary: `${resource} is unavailable in the retained step artifacts.`, details: row.evidence.length > 240 ? [{ title: "Recorded check data", text: row.evidence }] : undefined };
}

/** Show recorded verdicts separately from observations. Use only this step's captured evidence. */
export function checkEvidence(row: ReportRule, step: ReportStep): EvidenceView {
  assert(step.traces.every(trace => trace.stepId === step.id), "Evidence traces must belong to this step");
  if (row.status === "PENDING") return { summary: "This check has no recorded verdict yet." };
  const traces = step.traces;
  if (row.id.startsWith("forbidden:") || row.id.startsWith("tool:") || row.id === "executions-completed" || row.id === "tool-order") {
    if (!step.tracesRecorded) return contextUnavailable(row, "Execution trace");
    if (row.id.startsWith("forbidden:") || row.id.startsWith("tool:")) {
      const forbidden = row.id.startsWith("forbidden:");
      const name = row.id.slice(forbidden ? 10 : 5);
      const calls = traces.filter(trace => trace.name === name);
      const successful = calls.filter(trace => trace.end !== undefined && trace.isError === false).length;
      const view: EvidenceView = { summary: forbidden ? `Calls to this tool: ${calls.length}. Step calls inspected: ${traces.length}.` : `Captured calls: ${calls.length}. Successful executions: ${successful}.`, callIds: calls.map(trace => trace.callId), callCounts: { inspected: traces.length, matching: calls.length, successful } };
      if (forbidden && calls.length) view.details = [{ title: `Inspect violating calls · ${calls.length}`, text: JSON.stringify(calls, null, 2) }];
      return observed(row, forbidden ? calls.length === 0 : successful > 0, view);
    }
    if (row.id === "executions-completed") {
      const incomplete = traces.filter(trace => trace.end === undefined);
      const errors = traces.filter(trace => trace.end !== undefined && trace.isError !== false);
      const completed = traces.every(trace => trace.end !== undefined && typeof trace.isError === "boolean");
      return observed(row, step.executionPolicy === "completed" ? completed : incomplete.length === 0 && errors.length === 0, { summary: `${traces.length} captured calls; ${incomplete.length} incomplete; ${errors.length} unsuccessful.`, callIds: [...incomplete, ...errors].map(trace => trace.callId) });
    }
    const ordered = step.requiredOrder.map(name => traces.find(trace => trace.name === name && trace.end !== undefined && trace.isError === false));
    return observed(row, ordered.every((trace, index) => !!trace && (index === 0 || trace.start > ordered[index - 1]!.end!)), {
      summary: ordered.length ? "Observed execution boundaries (event sequence numbers):" : "This step requires no tool sequence.",
      facts: ordered.map((trace, index) => ({ label: step.requiredOrder[index]!, value: trace ? `Start ${trace.start} → end ${trace.end}` : "Successful execution unavailable" })), callIds: ordered.flatMap(trace => trace ? [trace.callId] : []),
    });
  }
  if (row.id === "extension-errors") {
    const errors: unknown = JSON.parse(row.evidence);
    assert(Array.isArray(errors), "Expected recorded extension error list");
    return observed(row, errors.length === 0, { summary: `${errors.length} recorded extension errors.`, details: errors.length ? [{ title: "Inspect extension errors", text: JSON.stringify(errors, null, 2) }] : [] });
  }
  if (row.id === "conversation-continuity") return { summary: `${step.dialogue?.length ?? 0} captured exchanges through this step.`, facts: [{ label: "Pi session", value: step.sessionId ?? "Unavailable" }], dialogue: !!step.dialogue };
  if (row.id === "knowledge-unchanged") {
    const before = step.storage?.before, after = step.storage?.after;
    if (!before || !after) return contextUnavailable(row, "Before/after knowledge snapshots");
    const differences = compareKnowledge(before, after);
    return observed(row, JSON.stringify(before) === JSON.stringify(after), { summary: `Before: ${before.files.length} files. After: ${after.files.length} files. Changed: ${differences.length}.`, differences,
      filePaths: after.files.map(file => file.path), details: differences.length === 0 && after.files.length === 0 ? undefined : [{ title: "Inspected file inventory", text: JSON.stringify({ before: before.files.map(file => file.path), after: after.files.map(file => file.path), meetingsBefore: before.meetings, meetingsAfter: after.meetings }, null, 2) }] });
  }
  if (row.id === "complete-original-question") {
    const same = row.evidence === step.question;
    return observed(row, same, { summary: same ? `Save question matches the submitted question (${Buffer.byteLength(step.question)} bytes).` : "Save question differs from the submitted question.", callIds: traces.filter(trace => ["recall_memory", "write", "edit", "bash"].includes(trace.name)).map(trace => trace.callId), details: [{ title: "Submitted save question", text: row.evidence }], dialogue: !!step.dialogue });
  }
  const recordedChecks: Record<string, { summary: string; tools: string[] }> = {
    "inspect-root-first": { summary: "First knowledge inspection arguments:", tools: ["inspect_memory_knowledge"] },
    "literal-search-inputs": { summary: "Submitted recall arguments:", tools: ["recall_memory"] },
    "real-cross-session-retrieval": { summary: "Captured retrieval results and historical session IDs:", tools: ["recall_memory"] },
    "save-after-last-evidence": { summary: "Save start and last evidence completion (event sequence numbers):", tools: ["recall_memory", "fetch_session", "review_jev_filtered", "follow_up_session", "finish_session_consultation", "finish_memory_recall"] },
    "both-fixtures-retrieved": { summary: "Prepared historical sessions checked against the retrieval result:", tools: ["recall_memory"] },
    "target-from-catalogue": { summary: "Submitted target and catalogue meeting IDs:", tools: ["inspect_memory_knowledge", "write_okf", "read_memory_knowledge", "finish_memory_recall", "finish_session_consultation"] },
  };
  const recorded = recordedChecks[row.id];
  if (recorded) {
    const data: unknown = JSON.parse(row.evidence);
    if (data === null) return contextUnavailable(row, "Recorded check data");
    return { summary: recorded.summary, details: [{ title: "Inspect captured check data", text: JSON.stringify(data, null, 2) }], callIds: traces.filter(trace => recorded.tools.includes(trace.name)).map(trace => trace.callId) };
  }
  const artifact = step.artifact, previous = step.storage?.existing;
  if (row.id === "persisted-okf" && step.storage?.artifactValidation?.valid === false) {
    return { summary: "Saved files failed OKF validation.", details: [{ title: "Artifact validation", text: JSON.stringify(step.storage.artifactValidation, null, 2) }], filePaths: step.storage.after?.files.map(file => file.path) };
  }
  if (row.id === "saved-path-reported") {
    if (!artifact || step.answer === undefined) return contextUnavailable(row, "Captured answer and saved document");
    return observed(row, step.answer.includes(artifact.path), { summary: "Saved path checked against the final answer.", filePaths: [artifact.path], dialogue: !!step.dialogue });
  }
  if (row.id === "final-is-saved-document") {
    if (!artifact || step.answer === undefined) return contextUnavailable(row, "Captured answer and saved document");
    const same = artifact.markdown === step.answer;
    return observed(row, same, { summary: same ? `Answer and saved OKF are identical (${Buffer.byteLength(artifact.markdown)} bytes).` : "Answer differs from the saved OKF.", filePaths: [artifact.path], differences: same ? [] : [{ path: `${artifact.path} ↔ Agent answer`, change: "changed", beforeBytes: Buffer.byteLength(artifact.markdown), afterBytes: Buffer.byteLength(step.answer), hunks: diffText(artifact.markdown, step.answer) }] });
  }
  if (row.id === "prior-content-preserved") {
    if (!previous || !artifact) return contextUnavailable(row, "Original and updated documents");
    return { summary: `Original: ${Buffer.byteLength(previous.markdown)} bytes. Updated: ${Buffer.byteLength(artifact.markdown)} bytes.`, differences: compareKnowledge({ files: [{ path: previous.path, content: documentBody(previous.markdown) }], meetings: [] }, { files: [{ path: artifact.path, content: documentBody(artifact.markdown) }], meetings: [] }).map(file => ({ ...file, section: "Document body" })), filePaths: [artifact.path], details: [{ title: "Inspect complete original document", text: previous.markdown }] };
  }
  if (row.id === "prior-evidence-preserved") {
    if (!previous || !artifact) return contextUnavailable(row, "Original and updated evidence documents");
    const oldPaths = new Set(previous.evidence.map(file => file.path));
    const differences = compareKnowledge({ files: artifactSnapshot(previous).files.slice(1), meetings: [] }, { files: artifactSnapshot(artifact).files.slice(1).filter(file => oldPaths.has(file.path)), meetings: [] });
    const oldSources = sources(previous), currentSources = sources(artifact);
    return observed(row, differences.length === 0 && JSON.stringify(oldSources) === JSON.stringify(currentSources.slice(0, oldSources.length)), {
      summary: `Original evidence files: ${previous.evidence.length}. Changed or removed: ${differences.length}.`, facts: [{ label: "Original sources", value: oldSources.map(source => source.id).join(", ") }, { label: "Updated sources", value: currentSources.map(source => source.id).join(", ") }], differences, filePaths: artifact.evidence.map(file => file.path),
    });
  }
  if (row.id === "same-meeting-location") {
    if (!previous || !artifact) return contextUnavailable(row, "Original and updated meeting locations");
    return { summary: "Captured meeting IDs and file paths:", facts: [{ label: "Original ID", value: previous.meetingId }, { label: "Updated ID", value: artifact.meetingId }, { label: "Original path", value: previous.path }, { label: "Updated path", value: artifact.path }], filePaths: [artifact.path] };
  }
  if (row.id === "reused-saved-document") {
    if (!artifact || !previous) return contextUnavailable(row, "Original and reused documents");
    const unchanged = JSON.stringify(artifact) === JSON.stringify(previous);
    const exactAnswer = step.answer === artifact.markdown;
    return observed(row, unchanged && exactAnswer, { summary: unchanged ? (exactAnswer ? "The original document is unchanged and reproduced exactly in the final answer." : "The original document is unchanged; the final answer differs from the saved text.") : "The reused document differs from the original.", filePaths: [artifact.path, ...artifact.evidence.map(file => file.path)], differences: compareKnowledge(artifactSnapshot(previous), artifactSnapshot(artifact)), callIds: traces.filter(trace => ["read", "read_memory_knowledge"].includes(trace.name)).map(trace => trace.callId), dialogue: !!step.dialogue });
  }
  if (["real-historical-agents", "participants-released", "participant-privacy"].includes(row.id)) {
    if (!step.consultation) return contextUnavailable(row, "Historical Agent observations");
    const agents = step.consultation.agents;
    return { summary: `${agents.length} real historical Agents; ${agents.reduce((sum, agent) => sum + agent.requests.length, 0)} private exchanges; ${agents.filter(agent => agent.released).length} released.`, facts: agents.map(agent => ({ label: agent.sessionId, value: `${agent.model} · ${agent.turnIds.length} indexed turns · ${agent.requests.length} private exchanges · ${agent.released ? "Released" : "Release pending"}` })), details: [{ title: "Inspect private historical-Agent executions", text: JSON.stringify(step.consultation, null, 2) }] };
  }
  if (["persisted-okf", "current-context-provenance", "transcript-provenance", "consultation-provenance", "new-meeting", "single-meeting"].includes(row.id)) {
    if (!artifact) return contextUnavailable(row, "Saved artifact");
    const ids = sources(artifact).map(source => source.id);
    return { summary: `Captured evidence documents: ${artifact.evidence.length}. Meetings: ${step.storage?.meetings.length ?? "unavailable"}.`, facts: [{ label: "OKF path", value: artifact.path }, { label: "Meeting ID", value: artifact.meetingId }, { label: "Sources", value: ids.join(", ") }], filePaths: [artifact.path, ...artifact.evidence.map(file => file.path)],
      callIds: row.id === "transcript-provenance" ? traces.filter(trace => ["recall_memory", "fetch_session", "review_jev_filtered"].includes(trace.name)).map(trace => trace.callId) : undefined,
      details: row.id === "current-context-provenance" ? traces.filter(trace => trace.name === "write_okf" && typeof trace.args.context === "string").map(trace => ({ title: "Submitted context snapshot", text: trace.args.context as string })) : undefined };
  }
  return row.evidence.length > 240 ? { summary: "Recorded check data:", details: [{ title: "Inspect recorded arguments and results", text: row.evidence }] } : { summary: row.evidence };
}

export function judgeEvidence(row: ReportRule, step: ReportStep): EvidenceView {
  if (row.status === "PENDING") return { summary: "The Judge has no recorded verdict yet." };
  const paths: string[] = [];
  const labels: Record<string, string> = {};
  if (step.artifact) {
    paths.push(step.artifact.path);
    labels[step.artifact.path] = "Saved OKF";
    const cited = new Set(row.evidence.match(/\b(?:context|transcript|consultation)-\d+\b/g));
    for (const source of sources(step.artifact)) {
      if (cited.has(source.id)) {
        const path = posix.join(posix.dirname(step.artifact.path), source.resource);
        paths.push(path);
        labels[path] = `Source ${source.id}`;
      }
    }
  }
  return { summary: row.evidence, dialogue: !!step.dialogue, filePaths: paths, fileLabels: labels };
}
