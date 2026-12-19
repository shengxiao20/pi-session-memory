import {
  SETUP_NOTICE,
  OKF_OUTPUT_NOTICE,
  COMPACTED_HISTORY_NOTICE,
  TASK_FIRST_ROUTING_NOTICE,
  HISTORY_ROUTING_NOTICE,
  HISTORICAL_COMPACTED_HISTORY_NOTICE,
} from "./guidance.ts";
import { TOOL_NAMES as tools } from "./tool-names.ts";

export const HISTORICAL_COMPACTED_TOOL_PROMPTS = {
  [tools.searchCompactedHistory]: {
    description:
      "Search this loaded historical session for a specific detail " +
      "omitted by compaction. Searches stored text and tool arguments " +
      "only on its active compacted branch, with current context edits " +
      "applied. Matching is literal and case-insensitive. An empty query " +
      "lists readable entries. Returns bounded excerpts, session and " +
      "compaction IDs, entry IDs and match-page continuation.",
    promptSnippet: "Find missing evidence in the loaded historical session.",
    promptGuidelines: [
      HISTORICAL_COMPACTED_HISTORY_NOTICE,
      COMPACTED_HISTORY_NOTICE,
    ],
  },
  [tools.readCompactedHistory]: {
    description:
      "Read a missing detail from this loaded historical session, using " +
      `an entry found by ${tools.searchCompactedHistory}. Copy ` +
      "session_id, compaction_id and entry_id from search. Returns a " +
      "Unicode-character page and optional neighbors on its active " +
      "compacted branch. Copy next_offset to continue the same window. " +
      "Text, tool arguments and results retain their stored content, " +
      "subject to current context edits. Source entries stay intact.",
    promptSnippet:
      "Read messages and tool payloads from the loaded historical session.",
    promptGuidelines: [
      HISTORICAL_COMPACTED_HISTORY_NOTICE,
      COMPACTED_HISTORY_NOTICE,
    ],
  },
};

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
  [tools.followUpSession]: {
    description:
      "Privately clarify one active historical participant's answer. " +
      "Copy that answer's follow_up_args unchanged and add question. " +
      "Each reply returns its own source_id. Participants are available " +
      "within this run; questions and answers stay in memory.",
  },
  [tools.finishSessionConsultation]: {
    description:
      "Release the active participants and return their answers and " +
      "supporting evidence to the main Agent. This tool does not write " +
      "files; use native Pi file tools to save requested minutes.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
  },
  [tools.cancelSessionConsultation]: {
    description:
      "Cancel an active consultation and release its participants " +
      "when the user cancels or minutes are no longer needed.",
  },
  [tools.setupMemory]: {
    description:
      "Read setup.md, raw configuration and editable field metadata " +
      "for plugin usage or configuration setup. Missing configuration " +
      "returns null. Direct editing is available through " +
      "/pi-session-memory → Edit configuration.",
    promptSnippet: "Read plugin usage and the configuration setup guide.",
    promptGuidelines: [SETUP_NOTICE],
  },
  [tools.configureMemory]: {
    description:
      "Save explicitly approved settings to the global config.json. " +
      "Supply all supported settings to keep, including full nested " +
      "objects. Omitted optional settings are removed; unrelated " +
      "top-level keys are preserved automatically. Supply credentials " +
      "through named environment variables. Validation precedes atomic " +
      "replacement; the result contains the saved path and settings.",
    promptGuidelines: [SETUP_NOTICE],
  },
  [tools.generateOkfFrontmatter]: {
    description:
      "Generate YAML frontmatter for an OKF concept without writing a " +
      "file. Pass semantic fields in a metadata mapping. Code supplies " +
      "generated.by and generated.at, serializes the mapping, and defaults " +
      "new Meeting Minutes to status: draft when omitted. Do not include " +
      "generated in the input. Use native Pi file tools to write the " +
      "returned frontmatter and body, then validate the saved files.",
    promptSnippet: "Generate code-owned OKF frontmatter for a concept.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
  },
  [tools.generateOkfDirectoryIndex]: {
    description:
      "Generate Markdown for an OKF directory index without writing a " +
      "file. Supply the complete set of immediate-child entries. Code " +
      "sorts and escapes links, rejects duplicate or invalid targets, and " +
      "adds the okf_version header only when root is true. Preserve all " +
      "existing entries when updating an index. Use native Pi file tools " +
      "to write the result, then validate the saved files.",
    promptSnippet: "Generate code-owned OKF directory navigation.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
  },
  [tools.validateOkf]: {
    description:
      "Validate saved OKF frontmatter, evidence links and navigation " +
      "without changing files. Choose document, directory or catalogue " +
      "scope under the configured knowledge root. Returns path-specific " +
      "diagnostics for correction with native Pi file tools. This checks " +
      "local structure, not claim accuracy.",
    promptSnippet: "Check edited OKF files and indexes without changing them.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
  },
  [tools.recallMemory]: {
    description:
      "SQLite history search: after relevant task lookup, use when task " +
      "snapshots are insufficient, no relevant task is found, or recorded " +
      "cross-session evidence is needed. For a remembered detail from the " +
      "active session that needs its record, use " +
      `${tools.searchCompactedHistory} and ${tools.readCompactedHistory}. ` +
      "Searches indexed conversation turns rather than complete message " +
      "entries or tool payloads. One call searches global turns, " +
      "then sessions whose stored directory names match the supplied " +
      "entities. SQLite FTS5 finds transcript candidates. Ranking " +
      "prioritizes the first core entity, literal entity-phrase coverage, " +
      "and recency. Each stage limits results before Jev filtering; " +
      "project results are deduplicated against global " +
      "turn IDs without refilling. Scope comes from supplied entities " +
      "and optional local calendar-date bounds (from_date/to_date). " +
      "Supply from_date or to_date ONLY when the user explicitly asks " +
      "for a time-window query; omit both otherwise. Omit entities " +
      "only when searching a date window without topic keywords; " +
      "date-only queries scan turns in the window by recency and skip " +
      "project directory discovery. " +
      "normal returns transcripts; discussion automatically starts a " +
      "private Pi worker for each eligible historical session. choice " +
      "asks through a terminal menu for this call. Choosing discussion " +
      "starts eligible workers without another confirmation. Esc cancels; " +
      "non-interactive choice " +
      "raises an error. Discussion admits sessions above the configured " +
      "unique returned-turn threshold after filtering and deduplication. " +
      "Only when none qualify, this call uses normal with the same " +
      "evidence. Cancellation and errors keep their own outcomes. " +
      "Consultation uses in-memory copies; source JSONL stays unchanged.",
    promptSnippet:
      "Discover unfamiliar or cross-session conversation history " +
      "through SQLite.",
    promptGuidelines: [
      TASK_FIRST_ROUTING_NOTICE,
      HISTORY_ROUTING_NOTICE,
      OKF_OUTPUT_NOTICE,
    ],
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
      "SQLite history read: expand a hit returned by " +
      `${tools.recallMemory} or ${tools.reviewRetrievedResults} with ordered ` +
      "indexed turns when an excerpt lacks context. For a remembered " +
      "detail in the active session's compacted messages, use " +
      `${tools.searchCompactedHistory} and ${tools.readCompactedHistory} ` +
      "instead. This reads indexed turn text rather than complete " +
      "message entries or tool payloads. Copy the exact Fetch turn ID " +
      "and use the smallest useful turns_before/turns_after window. " +
      "Both zero reads the target.",
    promptSnippet: "Expand SQLite search hits with indexed turn context.",
    promptGuidelines: [
      TASK_FIRST_ROUTING_NOTICE,
      HISTORY_ROUTING_NOTICE,
      OKF_OUTPUT_NOTICE,
    ],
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
      "and the backup path. Source JSONL, saved OKF, session metadata " +
      "and current model context remain unchanged.",
  },
  [tools.rsiScanSessions]: {
    description:
      "Preflight-scan raw Pi JSONL sessions for Pi RSI review without " +
      "calling an LLM or mutating files. Filters by project, time window " +
      "and objective user-abort events (aborted turns or cancelled bash).",
    promptSnippet:
      "Preflight-scan Pi JSONL sessions for user-abort review targets.",
  },
  [tools.rsiReviewSessions]: {
    description:
      "Review one or more Pi JSONL sessions from a problem, approach, " +
      "and effectiveness perspective in an isolated read-only context. " +
      "Audits current AGENTS.md, skills, prompts and extensions, then " +
      "returns structured reviews and harness suggestions directly.",
    promptSnippet:
      "Review Pi sessions for problem, approach, outcome and RSI ideas.",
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
  "Open ontology search and preview, configuration editing or setup, " +
  "database sessions, workspace usage, approved session deletion, " +
  "history import, indexed-tool-turn cleanup or GitHub feedback. " +
  "Transcript review uses Agent tools.";
