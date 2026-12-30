import {
  COMPACTED_HISTORY_NOTICE,
  TASK_FIRST_ROUTING_NOTICE,
  HISTORY_ROUTING_NOTICE,
} from "./guidance.ts";
import { TOOL_NAMES as tools } from "./tool-names.ts";

// Schemas, handlers and rendering stay in registration modules.
export const TOOL_PROMPTS = {
  [tools.searchCompactedHistory]: {
    description:
      "Decompaction search: use when you remember something from the " +
      "active session or its summary and need details omitted by " +
      "compaction. Searches stored text and tool arguments only on the " +
      "current compacted branch through SessionManager, with current " +
      "context edits applied. When task lookup is insufficient and " +
      "cross-session records are needed, use " +
      `${tools.recallMemory}. Matching is ` +
      "literal and case-insensitive. " +
      "An empty query lists readable entries. Returns bounded excerpts, " +
      "session and compaction IDs, entry IDs and match-page continuation.",
    promptSnippet:
      "Find remembered current-session details omitted by compaction.",
    promptGuidelines: [
      TASK_FIRST_ROUTING_NOTICE,
      HISTORY_ROUTING_NOTICE,
      COMPACTED_HISTORY_NOTICE,
    ],
  },
  [tools.readCompactedHistory]: {
    description:
      "Decompaction read: recover a remembered current-session detail " +
      `from an entry found by ${tools.searchCompactedHistory}. Read a ` +
      "Unicode-character page and optional neighbors on the active " +
      "compacted branch. For an indexed hit from SQLite history search, " +
      `use ${tools.fetchSession} instead. Copy session_id, compaction_id ` +
      "and entry_id from decompaction search. Copy next_offset to " +
      "continue the same window. Text, tool arguments and results retain " +
      "their stored content, subject to current context edits. Source " +
      "entries stay intact.",
    promptSnippet:
      "Read stored messages and tool payloads for a remembered " +
      "current-session detail.",
    promptGuidelines: [
      TASK_FIRST_ROUTING_NOTICE,
      HISTORY_ROUTING_NOTICE,
      COMPACTED_HISTORY_NOTICE,
    ],
  },
  [tools.recallMemory]: {
    description:
      "Search indexed cross-session conversation turns via local SQLite " +
      "FTS5 (global turns + matching project directories) when task " +
      "lookup is insufficient. Ranks by first core entity, phrase " +
      "coverage, and recency. Pass from_date/to_date ONLY when the user " +
      "explicitly asks for a time window; omit entities only for pure " +
      "date-window queries.",
    promptSnippet:
      "Search cross-session conversation history via local SQLite FTS5.",
    promptGuidelines: [TASK_FIRST_ROUTING_NOTICE, HISTORY_ROUTING_NOTICE],
  },
  [tools.reviewRetrievedResults]: {
    description:
      "Audit possible Jev false negatives after SQLite history recall. " +
      "Reuse the original entities, from_date, to_date, and complete " +
      "question. Returns only filtered-out turns with their maximum " +
      "Jev noul relevance.",
    promptSnippet: "Audit transcript evidence omitted by Jev filtering.",
  },
  [tools.fetchSession]: {
    description:
      `Expand a ${tools.recallMemory} or ${tools.reviewRetrievedResults} ` +
      "hit with surrounding indexed turn text (not raw tool payloads). " +
      "Copy the exact Fetch turn ID and use the smallest needed " +
      "turns_before/turns_after window (0/0 reads only the target turn).",
    promptSnippet: "Expand SQLite search hits with surrounding turns.",
    promptGuidelines: [TASK_FIRST_ROUTING_NOTICE, HISTORY_ROUTING_NOTICE],
  },
  [tools.getMemoryStats]: {
    description: "Report locally indexed Pi transcript storage totals.",
    promptSnippet: "Read indexed history totals.",
  },
  [tools.backfillMemory]: {
    description:
      "Import all discovered Pi history into the local index on explicit " +
      "request. Full import can restore sessions manually deleted from " +
      "SQLite. Call once per approval; report failures. Approval to " +
      "save configuration is separate from import approval.",
    promptSnippet: "Import or rescan Pi history on explicit request.",
  },
  [tools.cleanMemoryToolTurns]: {
    description:
      "Remove indexed pi-session-memory tool turns on explicit request. " +
      "A verified SQLite backup precedes deletion of whole turns, " +
      "including user text and final replies. Returns deletion counts " +
      "and the backup path. Source JSONL, session metadata and current " +
      "model context remain unchanged.",
  },
} satisfies Record<
  string,
  { description: string; promptSnippet?: string; promptGuidelines?: string[] }
>;

export function formatCompactedEntry(
  entryId: string,
  role: string,
  timestamp: string,
  view: string,
  text: string,
): string {
  return `### Entry ${entryId} · ${role} · ${timestamp} · ${view}\n${text}`;
}

export function formatCompactedCommand(
  command: string,
  output: string,
): string {
  return `Command: ${command}\n${output}`;
}

export function formatCompactedImage(mimeType: string): string {
  return `[Image: ${mimeType}]`;
}

export const COMMAND_DESCRIPTION =
  "Open configuration editing, Sqlite index insight, " +
  "workspace usage, approved session deletion, history import, " +
  "indexed-tool-turn cleanup or GitHub feedback. " +
  "Transcript review uses Agent tools.";
