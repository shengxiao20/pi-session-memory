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
      "Specific search phrases from the request's intent. Required " +
      "unless from_date or to_date is supplied for a date-window query. " +
      "Put the main subject first as a short standalone core entity. " +
      "Add distinctive action, component, or detail phrases after it; " +
      "add aliases, acronyms, or language variants only when they name " +
      "the same concept. SQLite FTS5 tokenizes all phrases with OR to " +
      "find candidates. Ranking favors a case-insensitive substring " +
      "match of the first phrase, then the number of entity phrases " +
      "matched, then recency. Avoid generic standalone terms because " +
      "OR search can add unrelated candidates. Project discovery " +
      "separately matches each phrase's token sequence in stored " +
      "session directory names.",
    fromDate:
      "Optional inclusive start local calendar date. Supply ONLY when " +
      "the user explicitly asks for a time-window query; otherwise " +
      "omit. Day granularity only: YYYY-MM-DD, today, yesterday, -Nd, " +
      "or -Nw (resolves to local 00:00:00.000).",
    toDate:
      "Optional inclusive end local calendar date. Supply ONLY when " +
      "the user explicitly asks for a time-window query; otherwise " +
      "omit. Day granularity only: YYYY-MM-DD, today, yesterday, -Nd, " +
      "or -Nw (resolves to local 23:59:59.999).",
    question: `${COMPLETE_REQUEST_HELP} Also used for Jev relevance filtering.`,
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
      `${COMPLETE_REQUEST_HELP} ` + `Same question as ${tools.recallMemory}.`,
    fetchTurnId:
      `Complete Fetch turn ID from ${tools.recallMemory} or ` +
      `${tools.reviewRetrievedResults}; copy it unchanged.`,
    fetchTurnsBefore: "Turn-index positions before the target; 0 for none.",
    fetchTurnsAfter: "Turn-index positions after the target; 0 for none.",
  },
  consultation: {
    id:
      `Exact consultation_id from ${tools.recallMemory}; for follow-ups, ` +
      "copy the target answer's follow_up_args.consultation_id.",
    sessionId:
      "Copy follow_up_args.session_id from the target answer unchanged.",
  },
  knowledge: {
    frontmatterMetadata:
      "Semantic OKF metadata mapping. Do not include generated; " +
      "application code supplies producer and timestamp fields.",
    directoryIndexTitle: "Title for this directory's OKF navigation index.",
    directoryIndexRoot:
      "True only for the configured knowledge root; code adds the " +
      "OKF version header.",
    directoryIndexEntries:
      "Complete immediate-child entries with target, title and description. " +
      "Use directory/ or file.md targets; preserve other entries on updates.",
    validationScope:
      "document checks one Markdown file; directory checks its index and " +
      "direct child documents; catalogue checks every indexed directory.",
    validationPath:
      "POSIX path relative to the configured knowledge root. For document " +
      "or directory scope, supply the target path; use an empty string " +
      "for the root directory. Omit for catalogue scope.",
  },
  rsi: {
    scope:
      "Scan scope: current_project (default), single_session, workspace, " +
      "or cross_project.",
    window: "Time window: today, 7d (default), 14d, 30d, or all.",
    cwd: "Workspace directory filter for workspace or current_project scope.",
    sessionId: "Specific Pi session_id for single_session scope.",
    includeClean: "Include sessions without user abort events (default false).",
    sessionIds:
      "One or more Pi session_id values from rsi_scan_sessions to review.",
  },
};
