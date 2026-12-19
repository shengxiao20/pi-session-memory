import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getUserHomeDirectory } from "../settings/user-home.ts";
import { taskSnapshotFromEntry, type SessionEntryLike } from "./task-state.ts";
import {
  TASK_SNAPSHOT_KIND,
  type Task,
  type TaskBoardState,
} from "./task-types.ts";

type Node = {
  id: string;
  parentId: string | null;
  snapshot: TaskBoardState | null;
};
type Parsed = {
  sessionId: string;
  cwd: string | null;
  nodes: Map<string, Node>;
  leaves: string[];
};
type Cached = { size: number; mtimeMs: number; parsed: Parsed | null };
export interface TaskSource {
  sourceId: string;
  sessionId: string;
  sessionFile: string;
  cwd: string | null;
  snapshotEntryId: string;
  branchLeafId?: string;
}
export interface TaskSearchHit {
  source: TaskSource;
  task: Task;
}
export interface TaskSearchResult {
  hits: TaskSearchHit[];
  total: number;
  scannedFiles: number;
  issues: { path: string; error: string }[];
}

function fingerprint(task: Task): string {
  return createHash("sha256").update(JSON.stringify(task)).digest("hex");
}
function sourceId(
  path: string,
  sessionId: string,
  entry: string,
  taskId: string,
  hash: string,
): string {
  return Buffer.from(
    JSON.stringify([path, sessionId, entry, taskId, hash]),
  ).toString("base64url");
}
function decodeSourceId(id: string): [string, string, string, string, string] {
  try {
    if (id.length > 16384) throw new Error();
    const value: unknown = JSON.parse(
      Buffer.from(id, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(value) ||
      value.length !== 5 ||
      !value.every((x) => typeof x === "string" && x.length > 0)
    )
      throw new Error();
    const [path, sessionId, entry, taskId, hash] = value as [
      string,
      string,
      string,
      string,
      string,
    ];
    if (
      !/^[0-9a-f]{64}$/.test(hash) ||
      sourceId(path, sessionId, entry, taskId, hash) !== id
    )
      throw new Error();
    return [path, sessionId, entry, taskId, hash];
  } catch {
    throw new Error("Invalid task source ID.");
  }
}

function parseSession(text: string): Parsed | null {
  if (!text.includes(TASK_SNAPSHOT_KIND)) return null;
  const records = text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const header = records[0];
  if (header?.type !== "session" || typeof header.id !== "string")
    throw new Error("Invalid session header.");
  const nodes = new Map<string, Node>();
  for (const record of records.slice(1)) {
    if (
      typeof record.id !== "string" ||
      !(record.parentId === null || typeof record.parentId === "string")
    )
      throw new Error("Invalid session tree entry.");
    if (nodes.has(record.id))
      throw new Error(`Duplicate session entry ${record.id}.`);
    const snapshot = taskSnapshotFromEntry(record as SessionEntryLike);
    const message = record.message as
      { role?: string; details?: { kind?: string } } | undefined;
    const isSnapshot =
      (record.type === "custom" && record.customType === TASK_SNAPSHOT_KIND) ||
      (record.type === "message" &&
        message?.role === "toolResult" &&
        message.details?.kind === TASK_SNAPSHOT_KIND);
    if (isSnapshot && !snapshot)
      throw new Error(`Invalid task snapshot at entry ${record.id}.`);
    nodes.set(record.id, {
      id: record.id,
      parentId: record.parentId,
      snapshot,
    });
  }
  const parents = new Set<string>();
  for (const node of nodes.values()) {
    if (node.parentId !== null) {
      if (!nodes.has(node.parentId))
        throw new Error(`Missing parent entry ${node.parentId}.`);
      parents.add(node.parentId);
    }
  }
  const leaves = [...nodes.keys()].filter((id) => !parents.has(id));
  // Cycles can otherwise silently hide branches without leaves.
  const checked = new Set<string>();
  for (const node of nodes.values()) {
    const path = new Set<string>();
    let current: Node | undefined = node;
    while (current && !checked.has(current.id)) {
      if (path.has(current.id)) throw new Error("Cycle in session tree.");
      path.add(current.id);
      current =
        current.parentId === null ? undefined : nodes.get(current.parentId);
    }
    for (const id of path) checked.add(id);
  }
  return {
    sessionId: header.id,
    cwd: typeof header.cwd === "string" ? header.cwd : null,
    nodes,
    leaves,
  };
}

/** Read-only, rebuildable in-memory cache; session files remain the sole authority. */
export class CrossSessionTaskSearch {
  private readonly cache = new Map<string, Cached>();
  constructor(private readonly roots: () => string[]) {}
  private async files(
    signal?: AbortSignal,
  ): Promise<{ files: string[]; issues: TaskSearchResult["issues"] }> {
    const found = new Set<string>(),
      issues: TaskSearchResult["issues"] = [];
    const visit = async (dir: string) => {
      signal?.throwIfAborted();
      try {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          signal?.throwIfAborted();
          const path = join(dir, entry.name);
          if (entry.isDirectory()) await visit(path);
          else if (entry.isFile() && entry.name.endsWith(".jsonl"))
            found.add(resolve(path));
        }
      } catch (error) {
        signal?.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          issues.push({ path: dir, error: String(error) });
      }
    };
    for (const root of new Set(this.roots().map((path) => resolve(path))))
      await visit(root);
    for (const path of this.cache.keys())
      if (!found.has(path)) this.cache.delete(path);
    return { files: [...found].sort(), issues };
  }
  private async load(
    path: string,
    signal?: AbortSignal,
  ): Promise<Parsed | null> {
    signal?.throwIfAborted();
    const info = await stat(path);
    const cached = this.cache.get(path);
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs)
      return cached.parsed;
    const parsed = parseSession(
      await readFile(path, { encoding: "utf8", signal }),
    );
    this.cache.set(path, { size: info.size, mtimeMs: info.mtimeMs, parsed });
    return parsed;
  }
  async search(
    keywords: string[],
    limit = 20,
    offset = 0,
    signal?: AbortSignal,
  ): Promise<TaskSearchResult> {
    const terms = keywords
      .map((x) => x.trim().toLocaleLowerCase())
      .filter(Boolean);
    if (!terms.length)
      throw new Error("Provide at least one non-empty keyword.");
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0
    )
      throw new Error("Invalid pagination.");
    const result = await this.collect(terms, signal);
    return {
      ...result,
      hits: result.hits.slice(offset, offset + limit),
    };
  }

  /** Browse all discoverable snapshots without keyword or page limits. */
  async browse(signal?: AbortSignal): Promise<TaskSearchResult> {
    return this.collect([], signal);
  }

  private async collect(
    terms: string[],
    signal?: AbortSignal,
  ): Promise<TaskSearchResult> {
    const { files, issues } = await this.files(signal);
    const hits: TaskSearchHit[] = [];
    for (const path of files) {
      signal?.throwIfAborted();
      try {
        const session = await this.load(path, signal);
        if (!session) continue;
        const seen = new Set<string>();
        for (const leaf of session.leaves) {
          let node: Node | undefined = session.nodes.get(leaf);
          while (node && !node.snapshot)
            node =
              node.parentId === null
                ? undefined
                : session.nodes.get(node.parentId);
          if (!node?.snapshot) continue;
          for (const task of node.snapshot.tasks) {
            const text = JSON.stringify([
              task.title,
              task.description,
              task.progress,
              task.facts,
              task.references,
            ]).toLocaleLowerCase();
            if (!terms.every((term) => text.includes(term))) continue;
            // Collapse only an identical snapshot reached by several leaves.
            const version = JSON.stringify([node.id, task.id]);
            if (seen.has(version)) continue;
            seen.add(version);
            hits.push({
              source: {
                sourceId: sourceId(
                  path,
                  session.sessionId,
                  node.id,
                  task.id,
                  fingerprint(task),
                ),
                sessionId: session.sessionId,
                sessionFile: path,
                cwd: session.cwd,
                snapshotEntryId: node.id,
                branchLeafId: leaf,
              },
              task,
            });
          }
        }
      } catch (error) {
        signal?.throwIfAborted();
        issues.push({ path, error: String(error) });
      }
    }
    hits.sort(
      (a, b) =>
        b.task.updatedAt.localeCompare(a.task.updatedAt) ||
        a.source.sourceId.localeCompare(b.source.sourceId),
    );
    return {
      hits,
      total: hits.length,
      scannedFiles: files.length,
      issues,
    };
  }
  async get(id: string, signal?: AbortSignal): Promise<TaskSearchHit> {
    const [path, sessionId, entry, taskId, expectedHash] = decodeSourceId(id);
    const { files, issues } = await this.files(signal);
    if (issues.length)
      throw new Error(
        `Cannot verify source against all session roots: ${JSON.stringify(issues)}`,
      );
    if (!files.includes(path))
      throw new Error(
        "Task source is not in the discoverable session directories.",
      );
    const session = await this.load(path, signal);
    const node = session?.nodes.get(entry);
    const task = node?.snapshot?.tasks.find((t) => t.id === taskId);
    if (!session || !node || !task)
      throw new Error("Task snapshot not found in source session.");
    if (session.sessionId !== sessionId || fingerprint(task) !== expectedHash)
      throw new Error("Task source changed since search; search again.");
    return {
      source: {
        sourceId: id,
        sessionId: session.sessionId,
        sessionFile: path,
        cwd: session.cwd,
        snapshotEntryId: entry,
      },
      task,
    };
  }
}

export function defaultTaskSearchRoots(sessionDir: string): string[] {
  return [join(getUserHomeDirectory(), ".pi", "agent", "sessions"), sessionDir];
}
