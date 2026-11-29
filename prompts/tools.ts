import {
  SETUP_NOTICE,
  KNOWLEDGE_FIRST_NOTICE,
  OKF_OUTPUT_NOTICE,
  SAVED_OKF_FINAL_NOTICE,
  COMPACTED_HISTORY_NOTICE,
} from "./guidance.ts";
import { TOOL_NAMES as tools } from "./tool-names.ts";

// Schemas, handlers and rendering stay in registration modules.
export const TOOL_PROMPTS = {
  [tools.searchCompactedHistory]: {
    description:
      "Search text and tool arguments in the active branch's compacted " +
      "messages. Uses SessionManager directly, with current context " +
      "edits applied. Matching is literal and case-insensitive. An empty " +
      "query lists readable entries. Returns bounded excerpts, session " +
      "and compaction IDs, entry IDs and match-page continuation.",
    promptSnippet: "Find details omitted from the current compaction summary.",
    promptGuidelines: [COMPACTED_HISTORY_NOTICE],
  },
  [tools.readCompactedHistory]: {
    description:
      "Read a Unicode-character page of a compacted entry and optional " +
      "neighbors on the active branch. Copy session_id, compaction_id " +
      "and entry_id from search. Copy next_offset to continue the same " +
      "window. Text, tool arguments and results retain their stored " +
      "content, subject to current context edits. Source entries stay intact.",
    promptSnippet: "Page through compacted message text and tool payloads.",
    promptGuidelines: [COMPACTED_HISTORY_NOTICE],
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
      "Read directory summaries and immediate meeting frontmatter " +
      "for an explicit look-back request or append. Start at the " +
      "bundle root and follow returned catalogue paths. A missing " +
      "knowledge root returns an empty catalogue. Optional metadata " +
      "gaps and changed summaries are reported for review.",
    promptSnippet: "Inspect saved knowledge metadata before historical recall.",
    promptGuidelines: [KNOWLEDGE_FIRST_NOTICE],
  },
  [tools.readMemoryKnowledge]: {
    description:
      "Read a saved OKF document that clearly matches an explicit " +
      "look-back request. Copy meeting_id from " +
      `${tools.inspectMemoryKnowledge}. ${SAVED_OKF_FINAL_NOTICE}`,
  },
  [tools.recallMemory]: {
    description:
      "Retrieve new evidence for an explicit look-back request after " +
      "saved knowledge inspection. One call searches global turns, " +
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
    promptSnippet: "Retrieve historical evidence using literal topic entities.",
    promptGuidelines: [KNOWLEDGE_FIRST_NOTICE, OKF_OUTPUT_NOTICE],
  },
  [tools.reviewJevFiltered]: {
    description:
      "Audit possible Jev false negatives after recall. Reuse the " +
      "original entities, primary_entity and complete question. Returns " +
      "only filtered-out turns with their maximum Jev noul relevance.",
    promptSnippet: "Audit transcript evidence omitted by Jev filtering.",
  },
  [tools.fetchSession]: {
    description:
      "Read ordered transcript context around a returned Fetch turn ID " +
      "when an excerpt lacks context. Copy the exact ID and use the " +
      "smallest useful before/after window. Both zero reads the target.",
    promptSnippet: "Expand a recalled excerpt with surrounding turns.",
    promptGuidelines: [OKF_OUTPUT_NOTICE],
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
