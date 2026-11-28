import { TOOL_NAMES as tools } from "./tool-names.ts";

// Parameter descriptions only. Types, defaults and validation remain in src/.
const COMPLETE_REQUEST_HELP =
  "Copy the complete user request verbatim, including all output, " +
  "save and append instructions. Preserve every sentence.";

export const PARAMETER_HELP = {
  meeting: {
    title: "Single-line display title for the saved minutes.",
    topicPath:
      "Path relative to meetings/; omit the meetings/ prefix. " +
      "For example, operations/atlas-audit-retention has two segments. " +
      "Use lowercase kebab-case segments. Reuse relevant existing topics. " +
      "Never infer the path from the current working directory.",
    topicSummaries:
      "One single-line title and description for each topic_path " +
      "segment, in path order. Existing directory summaries must " +
      "match their indexes.",
    tags: "Cross-cutting labels. Use [] when no labels apply.",
  },
  setup: {
    turnThreshold:
      "Exclusive unique returned-turn threshold. The environment " +
      "variable PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD " +
      "overrides it.",
  },
  recall: {
    entities:
      "Literal topic entities used for both global transcript search " +
      "and stored session directory-name discovery, then transcript " +
      "search in those discovered sessions.",
    primaryEntity:
      "Complete core name or phrase copied verbatim from question, " +
      "not split, translated or paraphrased. Must also occur in " +
      "entities. Its case-insensitive literal match adds +10 once " +
      "per turn before ranking and LIMIT.",
    question:
      `${COMPLETE_REQUEST_HELP} The request must contain primary_entity ` +
      "verbatim. Optional Jev filtering uses it in both recall stages.",
    reviewPrimaryEntity:
      `Reuse primary_entity from ${tools.recallMemory}: a verbatim core ` +
      "phrase from question also included in entities; complete " +
      "phrase hits add +10 once per turn.",
    reviewQuestion:
      `${COMPLETE_REQUEST_HELP} Reuse the original recall question for ` +
      "Jev relevance judgment.",
    fetchTurnId:
      `Exact Fetch turn ID returned by ${tools.recallMemory} or ` +
      `${tools.reviewJevFiltered}. Copy the full value; do not parse its ` +
      "suffix.",
    fetchBefore:
      "Number of turn-index positions before the target. Use 0 for " +
      "no preceding context.",
    fetchAfter:
      "Number of turn-index positions after the target. Use 0 for no " +
      "following context.",
  },
  consultation: {
    id:
      `Exact consultation_id returned by ${tools.recallMemory}. ` +
      "For follow-ups, copy it from the target answer's follow_up_args.",
    sessionId:
      "Copy session_id from the target answer's follow_up_args. " +
      "Copy the full value; never combine IDs or infer any part.",
  },
  knowledge: {
    reviewQuestion: COMPLETE_REQUEST_HELP,
    updateMeetingId:
      "Optional existing meeting_id copied from " +
      `${tools.inspectMemoryKnowledge}. Use only when the user explicitly ` +
      "asks to append to that document. Preserve its topic_path " +
      "and topic summaries. Cite only this run's evidence IDs; " +
      "the writer renumbers new sources and keeps earlier text " +
      "and evidence. Omit to create a new document.",
    writeQuestion: COMPLETE_REQUEST_HELP,
    writeContext:
      "A faithful snapshot of the current visible context that " +
      "supports the conclusion. This is one agent-supplied evidence " +
      "snapshot per call, with local source ID context-1, including " +
      "appends. Cite [context-1] throughout the conclusion. The writer " +
      "renumbers it in the document. Never assign context-2 or later " +
      "IDs to messages or reuse stored source numbers.",
    directory:
      "Start at the bundle root for each request: omit directory or " +
      "pass an empty string. Then copy a directory from this request's " +
      "returned catalogue. Paths are bundle-relative, below meetings/, " +
      "without a trailing slash.",
  },
};
