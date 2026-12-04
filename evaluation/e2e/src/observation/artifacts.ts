// Capture executions and persisted knowledge without changing Agent results.
// Snapshots preserve earlier file contents for later checks and offline reports.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { listMeetingLocations } from "../../../../src/knowledge/catalogue/knowledge-layout.ts";
import { validateOkf } from "../../../../src/knowledge/okf/okf-validation.ts";
import { readFrontmatter, type KnowledgeSnapshot, type SavedArtifact, type ToolTrace } from "../assessment/checks.ts";

/** Keep observed executions readable even when the worker is interrupted. */
export function writeStepTraces(output: string, stepId: string, traces: readonly ToolTrace[]): void {
  writeFileSync(join(output, "steps", stepId, "traces.json"), JSON.stringify(traces.filter(trace => trace.stepId === stepId), null, 2));
}

function inside(root: string, path: string): string {
  const resolved = realpathSync(path);
  const rel = relative(realpathSync(root), resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Artifact escaped sandbox: ${path}`);
  return resolved;
}

/** Capture file bytes before later steps can change documents or directory indexes. */
export function snapshotKnowledge(root: string): KnowledgeSnapshot {
  const files: KnowledgeSnapshot["files"] = [];
  const visit = (directory: string): void => {
    for (const item of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = resolve(directory, item.name);
      if (item.isDirectory()) visit(path);
      else files.push({ path: relative(root, path), content: readFileSync(inside(root, path), "utf8") });
    }
  };
  if (existsSync(root)) visit(root);
  return { files, meetings: listMeetingLocations(root) };
}

/** Capture managed documents from native-written files and frozen snapshots. */
export function readKnowledgeArtifacts(knowledgeRoot: string, snapshot: KnowledgeSnapshot): SavedArtifact[] {
  return snapshot.meetings.map(meeting => readSavedArtifact({
    path: resolve(knowledgeRoot, meeting.relative_path),
    meeting_id: meeting.meeting_id,
    markdown: snapshot.files.find(file => file.path === meeting.relative_path)?.content,
  }, knowledgeRoot));
}

/** Classify invalid Agent documents without hiding snapshot or sandbox errors. */
export function captureKnowledgeArtifacts(knowledgeRoot: string, snapshot: KnowledgeSnapshot) {
  for (const file of snapshot.files) {
    assert.equal(readFileSync(inside(knowledgeRoot, resolve(knowledgeRoot, file.path)), "utf8"), file.content, "Saved file must match the frozen snapshot");
  }
  const validation = validateOkf(knowledgeRoot, "catalogue");
  if (validation.valid) {
    for (const meeting of snapshot.meetings) {
      const metadata = readFrontmatter(snapshot.files.find(file => file.path === meeting.relative_path)!.content);
      if (metadata.type !== "Meeting Minutes") {
        validation.valid = false;
        validation.issues.push({ severity: "error", path: meeting.relative_path, message: "Managed minutes must have type Meeting Minutes" });
      }
    }
  }
  if (snapshot.meetings.length > 1) {
    validation.valid = false;
    validation.issues.push({ severity: "error", path: "meetings", message: "Scenario requires at most one managed meeting" });
  }
  // A catalogue defect must not erase readable documents or their source links.
  const artifacts = snapshot.meetings.flatMap(meeting => {
    const document = validateOkf(knowledgeRoot, "document", meeting.relative_path);
    if (!document.valid) return [];
    return [readSavedArtifact({
      path: resolve(knowledgeRoot, meeting.relative_path),
      meeting_id: meeting.meeting_id,
      markdown: snapshot.files.find(file => file.path === meeting.relative_path)?.content,
    }, knowledgeRoot)];
  });
  return { validation, artifacts };
}

/** Read persisted files and require equality with the supplied document bytes. */
export function readSavedArtifact(result: unknown, knowledgeRoot: string): SavedArtifact {
  const details = result as { path?: string; meeting_id?: string; markdown?: string } | undefined;
  assert(typeof details?.path === "string" && typeof details.meeting_id === "string", "Saved result must include a path and meeting ID");
  const path = inside(knowledgeRoot, details.path);
  const markdown = readFileSync(path, "utf8");
  assert.equal(markdown, details.markdown, "Saved file must match the actual writer result");
  const metadata = readFrontmatter(markdown);
  assert(Array.isArray(metadata.sources), "Saved document must have sources");
  const evidence = metadata.sources.map((source: { resource: string }) => {
    assert(typeof source.resource === "string", "Evidence resource must be a path");
    const evidencePath = inside(knowledgeRoot, resolve(dirname(path), source.resource));
    return { path: relative(realpathSync(knowledgeRoot), evidencePath), markdown: readFileSync(evidencePath, "utf8") };
  });
  return { meetingId: details.meeting_id, path: relative(realpathSync(knowledgeRoot), path), markdown, evidence };
}
