// Compare captured file contents without reading today's knowledge directory.
import assert from "node:assert/strict";
import type { KnowledgeSnapshot } from "../assessment/checks.ts";

export interface DiffLine { kind: "context" | "removed" | "added"; text: string; }
export interface DiffHunk { beforeStart: number; beforeCount: number; afterStart: number; afterCount: number; lines: DiffLine[]; }
export interface FileDifference { path: string; section?: string; change: "added" | "removed" | "changed"; beforeBytes: number; afterBytes: number; hunks: DiffHunk[]; }

/** Compare exact text, including trailing newlines. Retain three context lines per hunk. */
export function diffText(before: string, after: string): DiffHunk[] {
  if (before === after) return [];
  const left = before === "" ? [] : before.split("\n");
  const right = after === "" ? [] : after.split("\n");
  const lengths = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--) {
    lengths[i]![j] = left[i] === right[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
  }
  const lines: (DiffLine & { beforeLine: number; afterLine: number })[] = [];
  let i = 0, j = 0;
  while (i < left.length || j < right.length) {
    const beforeLine = i + 1, afterLine = j + 1;
    if (i < left.length && j < right.length && left[i] === right[j]) {
      lines.push({ kind: "context", text: left[i++]!, beforeLine, afterLine });
      j++;
    } else if (i < left.length && (j === right.length || lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) {
      lines.push({ kind: "removed", text: left[i++]!, beforeLine, afterLine });
    } else {
      lines.push({ kind: "added", text: right[j++]!, beforeLine, afterLine });
    }
  }
  const ranges: { start: number; end: number }[] = [];
  lines.forEach((line, index) => {
    if (line.kind === "context") return;
    const start = Math.max(0, index - 3), end = Math.min(lines.length, index + 4);
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = end;
    else ranges.push({ start, end });
  });
  return ranges.map(({ start, end }) => {
    const selected = lines.slice(start, end);
    const beforeCount = selected.filter(line => line.kind !== "added").length;
    const afterCount = selected.filter(line => line.kind !== "removed").length;
    return { beforeStart: selected[0]!.beforeLine - (beforeCount === 0 ? 1 : 0), afterStart: selected[0]!.afterLine - (afterCount === 0 ? 1 : 0),
      beforeCount, afterCount, lines: selected.map(({ kind, text }) => ({ kind, text })) };
  });
}

export function compareKnowledge(before: KnowledgeSnapshot, after: KnowledgeSnapshot): FileDifference[] {
  const files = (snapshot: KnowledgeSnapshot) => {
    const map = new Map(snapshot.files.map(file => [file.path, file.content]));
    assert.equal(map.size, snapshot.files.length, "Duplicate captured file path");
    return map;
  };
  const left = files(before), right = files(after);
  return [...new Set([...left.keys(), ...right.keys()])].sort().flatMap(path => {
    const previous = left.get(path), current = right.get(path);
    if (previous === current) return [];
    return [{ path, change: previous === undefined ? "added" : current === undefined ? "removed" : "changed",
      beforeBytes: previous === undefined ? 0 : Buffer.byteLength(previous), afterBytes: current === undefined ? 0 : Buffer.byteLength(current),
      hunks: diffText(previous ?? "", current ?? "") } satisfies FileDifference];
  });
}
