import {
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { TOOL_NAMES } from "../../../prompts/tool-names.ts";
import { TOOL_PROMPTS } from "../../../prompts/tools.ts";
import { PARAMETER_HELP } from "../../../prompts/parameters.ts";
import { renderCompactedHistoryResult } from "../../presentation/compacted-history-result.ts";
import {
  toCompactedHistoryReadViewModel,
  toCompactedHistorySearchViewModel,
} from "../../presentation/view-models/compacted-history.ts";
import {
  COMPACTED_NEIGHBOR_MAX,
  COMPACTED_READ_LIMIT,
  COMPACTED_READ_MAX,
  COMPACTED_SEARCH_LIMIT,
  COMPACTED_SEARCH_MAX,
  readCompactedHistory,
  searchCompactedHistory,
} from "./compacted-history.ts";

const help = PARAMETER_HELP.compacted;

type CompactedToolPrompts = Pick<
  typeof TOOL_PROMPTS,
  | typeof TOOL_NAMES.searchCompactedHistory
  | typeof TOOL_NAMES.readCompactedHistory
>;

export function createCompactedHistoryTools(
  prompts: CompactedToolPrompts = TOOL_PROMPTS,
): ToolDefinition[] {
  return [
    defineTool({
      name: TOOL_NAMES.searchCompactedHistory,
      label: "Search compacted history",
      defaultActive: false,
      ...prompts[TOOL_NAMES.searchCompactedHistory],
      executionMode: "sequential",
      parameters: Type.Object({
        query: Type.String({ description: help.query }),
        offset: Type.Optional(
          Type.Integer({ minimum: 0, description: help.searchOffset }),
        ),
        limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: COMPACTED_SEARCH_MAX,
            default: COMPACTED_SEARCH_LIMIT,
            description: help.searchLimit,
          }),
        ),
      }),
      async execute(_id, params, signal, _update, ctx) {
        const result = searchCompactedHistory(
          ctx.sessionManager,
          params,
          signal,
        );
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: toCompactedHistorySearchViewModel(result),
        };
      },
      renderResult: renderCompactedHistoryResult,
    }),
    defineTool({
      name: TOOL_NAMES.readCompactedHistory,
      label: "Read compacted history",
      defaultActive: false,
      ...prompts[TOOL_NAMES.readCompactedHistory],
      executionMode: "sequential",
      parameters: Type.Object({
        session_id: Type.String({ minLength: 1, description: help.sessionId }),
        compaction_id: Type.String({
          minLength: 1,
          description: help.compactionId,
        }),
        entry_id: Type.String({ minLength: 1, description: help.entryId }),
        before: Type.Optional(
          Type.Integer({
            minimum: 0,
            maximum: COMPACTED_NEIGHBOR_MAX,
            description: help.before,
          }),
        ),
        after: Type.Optional(
          Type.Integer({
            minimum: 0,
            maximum: COMPACTED_NEIGHBOR_MAX,
            description: help.after,
          }),
        ),
        offset: Type.Optional(
          Type.Integer({ minimum: 0, description: help.readOffset }),
        ),
        limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: COMPACTED_READ_MAX,
            default: COMPACTED_READ_LIMIT,
            description: help.readLimit,
          }),
        ),
      }),
      async execute(_id, params, signal, _update, ctx) {
        const result = readCompactedHistory(ctx.sessionManager, params, signal);
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: toCompactedHistoryReadViewModel(result),
        };
      },
      renderResult: renderCompactedHistoryResult,
    }),
  ];
}

export function registerCompactedHistoryTools(
  register: ExtensionAPI["registerTool"],
): void {
  for (const tool of createCompactedHistoryTools()) register(tool);
}
