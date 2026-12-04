import type {
  SessionEntry,
  SessionEntryBase,
} from "@earendil-works/pi-coding-agent";
import {
  formatCompactedCommand,
  formatCompactedEntry,
  formatCompactedImage,
} from "../../../prompts/tools.ts";

interface ContentBlock {
  type: string;
  text?: string;
  mimeType?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
}
type Content = string | readonly ContentBlock[];

// The append-only Pi context-edit contract also works with older SDK types.
export interface HistoryContextEdit extends SessionEntryBase {
  type: "context_edit";
  targetId: string;
  replacement: { content: Content } | null;
}
export interface CompactedHistorySession {
  getSessionId(): string;
  getBranch(): readonly (SessionEntry | HistoryContextEdit)[];
}
interface HistoryRecord {
  entry_id: string;
  role: string;
  timestamp: string;
  view: "original" | "context_edit";
  tool_call_id?: string;
  tool_name?: string;
  is_error?: boolean;
  text: string;
}
interface Archive {
  session_id: string;
  compaction_id: string | null;
  records: HistoryRecord[];
}
export interface SearchCompactedOptions {
  query: string;
  offset?: number;
  limit?: number;
}
export interface ReadCompactedOptions {
  session_id: string;
  compaction_id: string;
  entry_id: string;
  before?: number;
  after?: number;
  offset?: number;
  limit?: number;
}

export const COMPACTED_SEARCH_LIMIT = 10;
export const COMPACTED_SEARCH_MAX = 20;
export const COMPACTED_READ_LIMIT = 8000;
export const COMPACTED_READ_MAX = 12000;
export const COMPACTED_NEIGHBOR_MAX = 3;
const EXCERPT_LENGTH = 320;

/** Search only message contributions replaced by the latest branch compaction. */
export function searchCompactedHistory(
  session: CompactedHistorySession,
  options: SearchCompactedOptions,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const offset = options.offset ?? 0;
  const limit = options.limit ?? COMPACTED_SEARCH_LIMIT;
  _integer(offset, 0, Number.MAX_SAFE_INTEGER, "offset");
  _integer(limit, 1, COMPACTED_SEARCH_MAX, "limit");
  const archive = _archive(session, signal);
  const query = options.query.toLowerCase();
  const matches = [];
  let total = 0;
  for (const record of archive.records) {
    signal?.throwIfAborted();
    const hit = record.text.toLowerCase().indexOf(query);
    if (hit < 0) continue;
    if (total >= offset && matches.length < limit) {
      const { text, ...metadata } = record;
      // Start near the hit, then limit by Unicode characters, not bytes.
      const start = Math.max(0, Array.from(text.slice(0, hit)).length - 80);
      const excerpt = Array.from(text)
        .slice(start, start + EXCERPT_LENGTH)
        .join("");
      matches.push({ ...metadata, excerpt });
    }
    total++;
  }
  return {
    session_id: archive.session_id,
    compaction_id: archive.compaction_id,
    query: options.query,
    offset,
    total_matches: total,
    next_offset:
      offset + matches.length < total ? offset + matches.length : null,
    matches,
  };
}

/** Page a small archived message window without modifying the session. */
export function readCompactedHistory(
  session: CompactedHistorySession,
  options: ReadCompactedOptions,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const before = options.before ?? 0;
  const after = options.after ?? 0;
  const offset = options.offset ?? 0;
  const limit = options.limit ?? COMPACTED_READ_LIMIT;
  _integer(before, 0, COMPACTED_NEIGHBOR_MAX, "before");
  _integer(after, 0, COMPACTED_NEIGHBOR_MAX, "after");
  _integer(offset, 0, Number.MAX_SAFE_INTEGER, "offset");
  _integer(limit, 1, COMPACTED_READ_MAX, "limit");
  const archive = _archive(session, signal);
  if (options.session_id !== archive.session_id) {
    throw new Error("The requested history belongs to another session.");
  }
  if (
    !archive.compaction_id ||
    options.compaction_id !== archive.compaction_id
  ) {
    throw new Error(
      "The compaction boundary changed. Search the current branch again.",
    );
  }
  const target = archive.records.findIndex(
    (record) => record.entry_id === options.entry_id,
  );
  if (target < 0)
    throw new Error("The entry is outside readable compacted history.");
  const records = archive.records.slice(
    Math.max(0, target - before),
    target + after + 1,
  );
  const text = records
    .map((record) =>
      formatCompactedEntry(
        record.entry_id,
        record.role,
        record.timestamp,
        record.view,
        record.text,
      ),
    )
    .join("\n\n");
  const characters = Array.from(text);
  if (offset > characters.length)
    throw new Error("The offset exceeds the history window.");
  const end = Math.min(offset + limit, characters.length);
  return {
    session_id: archive.session_id,
    compaction_id: archive.compaction_id,
    entry_id: options.entry_id,
    before,
    after,
    offset,
    total_chars: characters.length,
    next_offset: end < characters.length ? end : null,
    entries: records.map(({ text: _text, ...metadata }) => metadata),
    text: characters.slice(offset, end).join(""),
  };
}

function _archive(
  session: CompactedHistorySession,
  signal?: AbortSignal,
): Archive {
  const branch = session.getBranch();
  const archive: Archive = {
    session_id: session.getSessionId(),
    compaction_id: null,
    records: [],
  };
  let compactionIndex = -1;
  const edits = new Map<string, HistoryContextEdit["replacement"]>();
  for (let i = 0; i < branch.length; i++) {
    signal?.throwIfAborted();
    const entry = branch[i];
    if (entry.type === "compaction") compactionIndex = i;
    if (entry.type === "context_edit")
      edits.set(entry.targetId, entry.replacement);
  }
  if (compactionIndex < 0) return archive;
  const compaction = branch[compactionIndex];
  if (compaction.type !== "compaction")
    throw new Error("Invalid compaction entry.");
  const boundary = branch.findIndex(
    (entry) => entry.id === compaction.firstKeptEntryId,
  );
  if (boundary < 0 || boundary > compactionIndex) {
    throw new Error(
      "The compaction boundary is outside its current branch prefix.",
    );
  }
  archive.compaction_id = compaction.id;
  for (const entry of branch.slice(0, boundary)) {
    signal?.throwIfAborted();
    if (edits.has(entry.id) && edits.get(entry.id) === null) continue;
    const edit = edits.get(entry.id);
    let role: string;
    let content: Content;
    const tool: Pick<HistoryRecord, "tool_call_id" | "tool_name" | "is_error"> =
      {};
    if (entry.type === "custom_message") {
      role = `custom:${entry.customType}`;
      content = entry.content;
    } else if (entry.type === "message") {
      const message = entry.message;
      if (message.role === "bashExecution") {
        if (message.excludeFromContext) continue;
        role = message.role;
        content = formatCompactedCommand(message.command, message.output);
      } else if (
        message.role === "user" ||
        message.role === "assistant" ||
        message.role === "toolResult" ||
        message.role === "custom"
      ) {
        role =
          message.role === "toolResult"
            ? `toolResult:${message.toolName}`
            : message.role;
        content = message.content;
        if (message.role === "toolResult") {
          tool.tool_call_id = message.toolCallId;
          tool.tool_name = message.toolName;
          tool.is_error = message.isError;
        }
      } else continue;
    } else continue;
    archive.records.push({
      entry_id: entry.id,
      role,
      timestamp: entry.timestamp,
      view: edit ? "context_edit" : "original",
      ...tool,
      text: _contentText(edit ? edit.content : content),
    });
  }
  return archive;
}

function _contentText(content: Content): string {
  if (typeof content === "string") return content;
  return content
    .flatMap((block) => {
      if (block.type === "text") return [block.text!];
      if (block.type === "toolCall")
        return [
          JSON.stringify({
            tool_call_id: block.id,
            tool_name: block.name,
            arguments: block.arguments,
          }),
        ];
      if (block.type === "image")
        return [formatCompactedImage(block.mimeType!)];
      // Thinking and signatures remain outside the recalled text.
      return [];
    })
    .join("\n");
}

function _integer(value: number, min: number, max: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
}
