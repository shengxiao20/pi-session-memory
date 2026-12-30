import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  backfillSummary,
  historyStatsSummary,
} from "../../prompts/history-responses.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { MEMORY_ADMIN_NAMESPACE } from "../extension/tool-activation.ts";
import { backfillAll } from "./import/backfill.ts";
import { getHistoryStats } from "./storage/db.ts";
import { registerMemoryCleanupTools } from "./memory-index-cleanup-tools.ts";

/** Register index statistics, explicit imports, and approved cleanup actions. */
export function registerHistoryTools(
  registerTool: ExtensionAPI["registerTool"],
): void {
  registerTool({
    name: TOOL_NAMES.getMemoryStats,
    label: "Get History Storage Statistics",
    exposure: "deferred",
    namespace: MEMORY_ADMIN_NAMESPACE,
    description: TOOL_PROMPTS[TOOL_NAMES.getMemoryStats].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.getMemoryStats].promptSnippet,
    parameters: Type.Object({}),
    async execute() {
      const stats = getHistoryStats();
      return {
        content: [{ type: "text" as const, text: historyStatsSummary(stats) }],
        details: stats,
      };
    },
  });
  registerTool({
    name: TOOL_NAMES.backfillMemory,
    label: "Import Historical Sessions",
    exposure: "deferred",
    namespace: MEMORY_ADMIN_NAMESPACE,
    description: TOOL_PROMPTS[TOOL_NAMES.backfillMemory].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.backfillMemory].promptSnippet,
    parameters: Type.Object({}),
    async execute() {
      const stats = backfillAll();
      return {
        content: [
          { type: "text" as const, text: backfillSummary(stats, "imported") },
        ],
        details: stats,
      };
    },
  });
  registerMemoryCleanupTools(registerTool);
}
