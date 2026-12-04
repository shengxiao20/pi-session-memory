// Shared observation types and frontmatter parsing. Assessment is scenario-wide.
import assert from "node:assert/strict";
import { parse } from "yaml";
import type { OkfValidationResult } from "../../../../src/knowledge/okf/okf-validation.ts";
export interface ToolTrace {
  stepId: string;
  callId: string;
  name: string;
  args: Record<string, unknown>;
  start: number;
  end?: number;
  isError?: boolean;
  result?: unknown;
  restoredResult?: { content: unknown; details: unknown };
}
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
export function readFrontmatter(markdown: string): Record<string, unknown> {
  assert(markdown.startsWith("---\n"), "Concept requires YAML frontmatter");
  const end = markdown.indexOf("\n---\n", 4);
  assert(end >= 0, "Concept requires closing frontmatter");
  const metadata = parse(markdown.slice(4, end)) as unknown;
  assert(metadata && typeof metadata === "object" && !Array.isArray(metadata), "Frontmatter must be a mapping");
  return metadata as Record<string, unknown>;
}
