import {
  SETUP_NOTICE,
  KNOWLEDGE_FIRST_NOTICE,
  OKF_OUTPUT_NOTICE,
  SAVED_OKF_READ_NOTICE,
  COMPACTED_HISTORY_NOTICE,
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
      "context edits applied. For unfamiliar historical information or " +
      `cross-session discovery, use ${tools.recallMemory}. Matching is ` +
      "literal and case-insensitive. " +
      "An empty query lists readable entries. Returns bounded excerpts, " +
      "session and compaction IDs, entry IDs and match-page continuation.",
    promptSnippet:
      "Find remembered current-session details omitted by compaction.",
    promptGuidelines: [HISTORY_ROUTING_NOTICE, COMPACTED_HISTORY_NOTICE],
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
    promptGuidelines: [HISTORY_ROUTING_NOTICE, COMPACTED_HISTORY_NOTICE],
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
      "Save the compared private answers as draft OKF minutes with " +
      "portable evidence, then release the active participants. " +
      "Cite returned consultation-N IDs.",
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
  [tools.inspectMemoryKnowledge]: {
    description:
      "Browse saved knowledge directories or inspect a target for an " +
      "explicit append. Read directory summaries and immediate meeting " +
      "frontmatter. Start at the bundle root and follow returned " +
      "catalogue paths. A missing knowledge root returns an empty " +
      "catalogue. Optional metadata gaps and changed summaries are " +
      "reported for review.",
    promptSnippet:
      "Browse saved knowledge directories and inspect explicit append targets.",
    promptGuidelines: [KNOWLEDGE_FIRST_NOTICE],
  },
  [tools.readMemoryKnowledge]: {
    description:
      "Read a saved OKF document that clearly matches an explicit " +
      "look-back request. Use meeting_id from the injected OKF " +
      `catalogue. ${SAVED_OKF_READ_NOTICE}`,
  },
  [tools.validateOkf]: {
    description:
      "Validate saved OKF frontmatter, evidence links and navigation " +
      "without changing files. Choose document, directory or catalogue " +
      "scope. This checks local structure, not claim accuracy.",
    promptSnippet: "Check edited OKF files and indexes without changing them.",
  },
  [tools.recallMemory]: {
    description:
      "SQLite history search: use for unfamiliar historical information, " +
      "when you have no current-session recollection, or for any " +
      "cross-session request. For something you remember from the " +
      "active session but need to inspect in detail, use " +
      `${tools.searchCompactedHistory} and ${tools.readCompactedHistory}. ` +
      "Searches indexed conversation turns rather than complete message " +
      "entries or tool payloads. One call searches global turns, " +
      "then sessions whose stored directory names match the supplied " +
      "entities. Each stage ranks and limits results before Jev " +
      "filtering; project results are deduplicated against global " +
      "turn IDs without refilling. Scope comes from supplied entities. " +
      "normal returns transcripts; discussion returns private answers " +
      "from user-confirmed historical sessions. choice asks through a " +
      "terminal menu for this call. Esc cancels; non-interactive choice " +
      "raises an error. Discussion admits sessions above the configured " +
      "unique returned-turn threshold after filtering and deduplication. " +
      "Only when none qualify, this call uses normal with the same " +
      "evidence. Cancellation and errors keep their own outcomes. " +
      "Consultation uses in-memory copies; source JSONL stays unchanged.",
    promptSnippet:
      "Discover unfamiliar or cross-session conversation history " +
      "through SQLite.",
    promptGuidelines: [HISTORY_ROUTING_NOTICE, OKF_OUTPUT_NOTICE],
  },
  [tools.reviewJevFiltered]: {
    description:
      "Audit possible Jev false negatives after SQLite history recall. " +
      "Reuse the original entities, primary_entity and complete question. " +
      "Returns only filtered-out turns with their maximum Jev noul relevance.",
    promptSnippet: "Audit transcript evidence omitted by Jev filtering.",
  },
  [tools.fetchSession]: {
    description:
      "SQLite history read: expand a hit returned by " +
      `${tools.recallMemory} or ${tools.reviewJevFiltered} with ordered ` +
      "indexed turns when an excerpt lacks context. For a remembered " +
      "detail in the active session's compacted messages, use " +
      `${tools.searchCompactedHistory} and ${tools.readCompactedHistory} ` +
      "instead. This reads indexed turn text rather than complete " +
      "message entries or tool payloads. Copy the exact Fetch turn ID " +
      "and use the smallest useful before/after window. Both zero reads " +
      "the target.",
    promptSnippet: "Expand SQLite search hits with indexed turn context.",
    promptGuidelines: [HISTORY_ROUTING_NOTICE, OKF_OUTPUT_NOTICE],
  },
  [tools.finishMemoryRecall]: {
    description:
      "Save a compared transcript conclusion as draft OKF with portable " +
      "evidence from this run. Cite returned transcript-N IDs. Active " +
      `Discussion uses ${tools.finishSessionConsultation} instead.`,
    promptGuidelines: [OKF_OUTPUT_NOTICE],
  },
  [tools.writeOkf]: {
    description:
      "Save an explicitly requested current-context conclusion as " +
      "draft OKF. Supply the complete request, one faithful visible " +
      "context snapshot and all conclusion fields. Cite [context-1] " +
      "for the whole snapshot, including appends. Historical reviews " +
      "use their evidence route's finish tool.",
    promptSnippet: "Save current visible context as OKF on explicit request.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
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
  "history import or indexed-tool-turn cleanup. Transcript review " +
  "uses Agent tools.";
