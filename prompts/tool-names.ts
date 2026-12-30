/** Canonical Pi tool names shared across prompts and registration modules. */
export const TOOL_NAMES = {
  searchCompactedHistory: "search_compacted_history",
  readCompactedHistory: "read_compacted_history",
  recallMemory: "recall_memory",
  reviewRetrievedResults: "review_retrieved_results",
  fetchSession: "fetch_session",
  getMemoryStats: "get_memory_stats",
  backfillMemory: "backfill_memory",
  cleanMemoryToolTurns: "clean_memory_tool_turns",
} as const;
