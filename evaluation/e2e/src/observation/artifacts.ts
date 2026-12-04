// Capture executions and persisted knowledge without changing Agent results.
// Snapshots preserve earlier file contents for later checks and offline reports.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { listMeetingLocations } from "../../../../src/knowledge/catalogue/knowledge-layout.ts";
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

/** Read real persisted files and require equality with the actual writer result. */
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
