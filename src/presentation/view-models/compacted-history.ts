import type {
  readCompactedHistory,
  searchCompactedHistory,
} from "../../history/compaction/compacted-history.ts";

export type CompactedHistorySearchViewModel = {
  kind: "search";
  total_matches: number;
  returned: number;
  next_offset: number | null;
};

export type CompactedHistoryReadViewModel = {
  kind: "read";
  entry_id: string;
  entries: number;
  total_chars: number;
  next_offset: number | null;
};

export function toCompactedHistorySearchViewModel(
  result: ReturnType<typeof searchCompactedHistory>,
): CompactedHistorySearchViewModel {
  return {
    kind: "search",
    total_matches: result.total_matches,
    returned: result.matches.length,
    next_offset: result.next_offset,
  };
}

export function toCompactedHistoryReadViewModel(
  result: ReturnType<typeof readCompactedHistory>,
): CompactedHistoryReadViewModel {
  return {
    kind: "read",
    entry_id: result.entry_id,
    entries: result.entries.length,
    total_chars: result.total_chars,
    next_offset: result.next_offset,
  };
}

export function formatCompactedHistoryViewModel(
  view: CompactedHistorySearchViewModel | CompactedHistoryReadViewModel,
): string {
  if (view.kind === "search") {
    const more = view.next_offset === null
      ? ""
      : ` · more at offset ${view.next_offset}`;
    return `Compacted history search · ${view.returned} of ${view.total_matches} matches${more}`;
  }
  const more = view.next_offset === null
    ? ""
    : ` · more at offset ${view.next_offset}`;
  return `Compacted history entry ${view.entry_id} · ${view.entries} entries · ${view.total_chars} characters${more}`;
}

/** Format the agent's compact JSON DTO only when the user expands the TUI result. */
export function formatExpandedCompactedHistory(text: string): string {
  return JSON.stringify(JSON.parse(text), null, 2);
}
