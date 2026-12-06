import { TOOL_NAMES as tools } from "./tool-names.ts";

// Parameter help. Types, defaults and validation remain in src/.
const COMPLETE_REQUEST_HELP =
  "Complete user request, copied verbatim with all output, save and " +
  "append instructions.";

export const PARAMETER_HELP = {
  compacted: {
    query:
      "Literal case-insensitive text. Use an empty string to list " +
      "readable compacted entries.",
    searchOffset:
      "Match offset; 0 starts the search. Copy next_offset to continue.",
    searchLimit: "Maximum returned matches; 1 to 20, default 10.",
    sessionId: `Copy session_id from ${tools.searchCompactedHistory}.`,
    compactionId: `Copy compaction_id from ${tools.searchCompactedHistory}.`,
    entryId: `Copy an entry_id from ${tools.searchCompactedHistory}.`,
    before: "Readable compacted entries before the target; 0 to 3, default 0.",
    after: "Readable compacted entries after the target; 0 to 3, default 0.",
    readOffset:
      "Unicode-character offset in the same entry window; default 0. " +
      "Copy next_offset without changing entry_id, before or after.",
    readLimit: "Maximum returned text characters; 1 to 12000, default 8000.",
  },
  meeting: {
    title: "Single-line title for the saved minutes.",
    topicPath:
      "Lowercase kebab-case path relative to meetings/, without that " +
      "prefix. Example: operations/atlas-audit-retention. Reuse relevant " +
      "existing topics; choose from evidence, not the current directory.",
    topicSummaries:
      "One single-line title and description per topic_path segment, " +
      "in path order. Reuse existing directory summaries exactly.",
    tags: "Cross-cutting labels; [] when absent.",
  },
  setup: {
    turnThreshold:
      "Exclusive unique returned-turn threshold; overridden by " +
      "PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD.",
  },
  recall: {
    entities:
      "Specific search phrases derived from the request's intent. Cover " +
      "the main subject, requested action, related components, and " +
      "distinctive details. Include likely alternate names, acronyms, or " +
      "language variants when they name the same concept. SQLite FTS5 " +
      "tokenizes these phrases and ranks matching turns with BM25; recall " +
      "does not require an exact substring. Project discovery separately " +
      "matches each phrase's token sequence in stored session directory " +
      "names. Avoid generic terms and loosely related concepts.",
    question: `${COMPLETE_REQUEST_HELP} Also used for Jev relevance filtering.`,
    reviewQuestion:
      `${COMPLETE_REQUEST_HELP} ` + `Same question as ${tools.recallMemory}.`,
    fetchTurnId:
      `Complete Fetch turn ID from ${tools.recallMemory} or ` +
      `${tools.reviewJevFiltered}; copy it unchanged.`,
    fetchBefore: "Turn-index positions before the target; 0 for none.",
    fetchAfter: "Turn-index positions after the target; 0 for none.",
  },
  consultation: {
    id:
      `Exact consultation_id from ${tools.recallMemory}; for follow-ups, ` +
      "copy the target answer's follow_up_args.consultation_id.",
    sessionId:
      "Copy follow_up_args.session_id from the target answer unchanged.",
  },
  knowledge: {
    validationScope:
      "document checks one Markdown file; directory checks its index and " +
      "direct child documents; catalogue checks every indexed directory.",
    validationPath:
      "POSIX path relative to the configured knowledge root. For document " +
      "or directory scope, supply the target path; use an empty string " +
      "for the root directory. Omit for catalogue scope.",
  },
};
