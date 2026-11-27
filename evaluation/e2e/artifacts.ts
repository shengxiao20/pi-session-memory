import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { readFrontmatter, type SavedArtifact } from "./checks.ts";

function inside(root: string, path: string): string {
  const resolved = realpathSync(path);
  const rel = relative(realpathSync(root), resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Artifact escaped sandbox: ${path}`);
  return resolved;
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
