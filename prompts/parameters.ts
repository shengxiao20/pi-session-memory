import { TOOL_NAMES as tools } from "./tool-names.ts";

/** Tool parameter descriptions kept separate from TypeBox schema wiring. */
export const PARAMETER_HELP = {
  compacted: {
    query:
      "Literal case-insensitive text. Use an empty string to list " +
      "readable compacted entries.",
    searchLimit: "Maximum returned matches; 1 to 20, default 10.",
    searchOffset:
      "Match offset; 0 starts the search. Copy next_offset to continue.",
    sessionId: `Copy session_id from ${tools.searchCompactedHistory}.`,
    compactionId: `Copy compaction_id from ${tools.searchCompactedHistory}.`,
    entryId: `Copy an entry_id from ${tools.searchCompactedHistory}.`,
    before: "Readable compacted entries before the target; 0 to 3, default 0.",
    after: "Readable compacted entries after the target; 0 to 3, default 0.",
    readOffset:
      "Unicode-character offset in the same entry window; default 0. Copy " +
      "next_offset without changing entry_id, before or after.",
    readLimit: "Maximum returned text characters; 1 to 12000, default 8000.",
  },
  recall: {
    entities:
      "Specific search phrases (omit only for pure date-window queries). " +
      "Put the main subject first as a short core entity, followed by " +
      "distinctive terms or same-concept aliases. FTS5 matches via OR; " +
      "avoid generic standalone words.",
    fromDate:
      "Inclusive start local date; pass ONLY for explicit time-window " +
      "requests. Format: YYYY-MM-DD, today, yesterday, -Nd, or -Nw.",
    toDate:
      "Inclusive end local date; pass ONLY for explicit time-window " +
      "requests. Format: YYYY-MM-DD, today, yesterday, -Nd, or -Nw.",
    question: "Verbatim user request (also used for optional Jev filtering).",
    reviewEntities:
      `Same entities as ${tools.recallMemory}; omit when ` +
      `${tools.recallMemory} ran a date-window query without entities.`,
    reviewFromDate:
      `Same from_date as ${tools.recallMemory}; omit when ` +
      `${tools.recallMemory} did not use from_date.`,
    reviewToDate:
      `Same to_date as ${tools.recallMemory}; omit when ` +
      `${tools.recallMemory} did not use to_date.`,
    reviewQuestion:
      `Complete user request, copied verbatim. Same question as ` +
      `${tools.recallMemory}.`,
    fetchTurnId:
      `Complete Fetch turn ID from ${tools.recallMemory} or ` +
      `${tools.reviewRetrievedResults}; copy it unchanged.`,
    fetchTurnsBefore: "Turn-index positions before the target; 0 for none.",
    fetchTurnsAfter: "Turn-index positions after the target; 0 for none.",
  },
} as const;
