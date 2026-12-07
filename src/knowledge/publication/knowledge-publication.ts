import fs from "node:fs";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { dirname, join, relative } from "node:path";
import { knowledgePath, listMeetingLocations, readKnowledgeText, validateMeetingId } from "../catalogue/knowledge-layout.ts";
import type { FileUpdate } from "../catalogue/knowledge-index.ts";

/** Publish one meeting and its navigation files. Roll back all published changes on failure. */
export function publishKnowledge(root: string, destination: string, files: Map<string, string>, updates: FileUpdate[]): void {
  const created: string[] = [];
  const changed: FileUpdate[] = [];
  const rootPath = knowledgePath(root, "");
  if (!fs.existsSync(rootPath)) { fs.mkdirSync(rootPath, { recursive: true }); created.push(rootPath); }
  const stage = fs.mkdtempSync(join(dirname(rootPath), ".pi-session-memory-pending-"));
  let published = false;
  try {
    const meeting = join(stage, "meeting");
    fs.mkdirSync(meeting);
    for (const [name, content] of files) fs.writeFileSync(join(meeting, name), content, { flag: "wx" });
    for (const [index, update] of updates.entries()) fs.writeFileSync(join(stage, `update-${index}`), update.content, { flag: "wx" });
    const parent = relative(rootPath, dirname(destination)).split(/[\\/]/);
    for (let index = 1; index <= parent.length; index++) {
      const path = knowledgePath(root, parent.slice(0, index).join("/"));
      if (!fs.existsSync(path)) { fs.mkdirSync(path); created.push(path); }
    }
    if (fs.existsSync(destination)) throw new Error(`Knowledge meeting destination already exists: ${destination}`);
    fs.renameSync(meeting, destination);
    published = true;
    for (const [index, update] of updates.entries()) {
      knowledgePath(root, relative(rootPath, update.path).split(/[\\/]/).join("/"));
      fs.renameSync(join(stage, `update-${index}`), update.path);
      changed.push(update);
    }
  } catch (error) {
    const errors: unknown[] = [error];
    _restoreChanges(stage, changed, errors);
    if (published) { try { fs.rmSync(destination, { recursive: true }); } catch (cleanupError) { errors.push(cleanupError); } }
    for (const directory of created.reverse()) { try { fs.rmdirSync(directory); } catch (cleanupError) { errors.push(cleanupError); } }
    try { fs.rmSync(stage, { recursive: true }); } catch (cleanupError) { errors.push(cleanupError); }
    if (errors.length > 1) throw new AggregateError(errors, "Knowledge publication and rollback failed");
    throw error;
  }
  fs.rmSync(stage, { recursive: true });
}

/** Serialize catalogue changes and coordinate updates with Pi's native file tools. */
export async function withKnowledgeMutation<T>(root: string, meetingId: string | undefined, operation: () => T | Promise<T>): Promise<T> {
  return withFileMutationQueue(knowledgePath(root, "log.md"), async () => {
    if (meetingId === undefined) return operation();
    validateMeetingId(meetingId);
    const location = listMeetingLocations(root).find(item => item.meeting_id === meetingId);
    if (!location) throw new Error(`Knowledge meeting is missing: ${meetingId}`);
    return withFileMutationQueue(location.path, async () => operation());
  });
}

/** Replace a meeting's changed files and navigation, retaining untouched evidence. */
export function updateKnowledge(root: string, updates: FileUpdate[], expected: Map<string, string>): void {
  const rootPath = knowledgePath(root, "");
  const paths = new Set<string>();
  for (const update of updates) {
    knowledgePath(root, relative(rootPath, update.path).split(/[\\/]/).join("/"));
    if (paths.has(update.path)) throw new Error(`Duplicate knowledge update path: ${update.path}`);
    paths.add(update.path);
  }
  const stage = fs.mkdtempSync(join(dirname(rootPath), ".pi-session-memory-pending-"));
  const changed: FileUpdate[] = [];
  let cleanupStarted = false;
  try {
    for (const [index, update] of updates.entries()) fs.writeFileSync(join(stage, `update-${index}`), update.content, { flag: "wx" });
    // Detect concurrent edits before replacing any meeting or navigation file.
    for (const [path, content] of expected) {
      knowledgePath(root, relative(rootPath, path).split(/[\\/]/).join("/"));
      if (readKnowledgeText(path) !== content) throw new Error(`Knowledge file changed during update: ${path}`);
    }
    for (const update of updates) {
      const previous = fs.existsSync(update.path) ? readKnowledgeText(update.path) : undefined;
      if (previous !== update.previous) throw new Error(`Knowledge file changed during update: ${update.path}`);
    }
    for (const [index, update] of updates.entries()) {
      fs.renameSync(join(stage, `update-${index}`), update.path);
      changed.push(update);
    }
    cleanupStarted = true;
    fs.rmSync(stage, { recursive: true });
  } catch (error) {
    const errors: unknown[] = [error];
    _restoreChanges(stage, changed, errors);
    if (!cleanupStarted) { try { fs.rmSync(stage, { recursive: true }); } catch (cleanupError) { errors.push(cleanupError); } }
    if (errors.length > 1) throw new AggregateError(errors, "Knowledge update and rollback failed");
    throw error;
  }
}

function _restoreChanges(stage: string, changed: FileUpdate[], errors: unknown[]): void {
  for (const [index, update] of [...changed].reverse().entries()) {
    try {
      if (update.previous === undefined) fs.rmSync(update.path);
      else {
        const backup = join(stage, `restore-${index}`);
        fs.writeFileSync(backup, update.previous, { flag: "wx" });
        fs.renameSync(backup, update.path);
      }
    } catch (cleanupError) { errors.push(cleanupError); }
  }
}
