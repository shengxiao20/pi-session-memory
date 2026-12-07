import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import {
  formatCompactedHistoryViewModel,
  formatExpandedCompactedHistory,
  type CompactedHistoryReadViewModel,
  type CompactedHistorySearchViewModel,
} from "./view-models/compacted-history.ts";

/** Keep collapsed history tools concise; expanded output shows the full JSON payload. */
export function renderCompactedHistoryResult(
  result: AgentToolResult<unknown>,
  options: ToolRenderResultOptions,
  theme: Theme,
  context: { isError: boolean },
): Text {
  const text = _contentText(result);
  const display = context.isError
    ? text
    : options.expanded
      ? formatExpandedCompactedHistory(text)
      : formatCompactedHistoryViewModel(
        result.details as CompactedHistorySearchViewModel |
          CompactedHistoryReadViewModel,
      );
  return new Text(theme.fg(context.isError ? "error" : "toolOutput", display), 0, 0);
}

function _contentText(result: AgentToolResult<unknown>): string {
  return result.content
    .filter(block => block.type === "text")
    .map(block => block.type === "text" ? block.text : "")
    .join("\n\n");
}
