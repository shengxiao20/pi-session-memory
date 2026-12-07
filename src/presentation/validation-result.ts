import type {
  AgentToolResult,
  Theme,
  ToolRenderResultOptions,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import {
  formatValidationViewModel,
  type ValidationViewModel,
} from "./view-models/validation.ts";

/** Render a short validation summary by default and full diagnostics when expanded. */
export function renderValidationToolResult(
  result: AgentToolResult<ValidationViewModel>,
  options: ToolRenderResultOptions,
  theme: Theme,
  context: { isError: boolean },
): Text {
  const view = result.details as ValidationViewModel;
  const text = context.isError
    ? _contentText(result)
    : options.expanded
      ? _contentText(result)
      : formatValidationViewModel(view);
  const color = context.isError ? "error" : view.valid ? "toolOutput" : "error";
  return new Text(theme.fg(color, text), 0, 0);
}

function _contentText(result: AgentToolResult<ValidationViewModel>): string {
  return result.content
    .filter(block => block.type === "text")
    .map(block => block.type === "text" ? block.text : "")
    .join("\n\n");
}
