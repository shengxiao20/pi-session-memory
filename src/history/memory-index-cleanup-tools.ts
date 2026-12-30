import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { MEMORY_ADMIN_NAMESPACE } from "../extension/tool-activation.ts";
import { cleanMemoryToolTurns, formatMemoryToolCleanup } from "./storage/memory-index-cleanup.ts";

/** Expose explicit manual cleanup without starting transcript recall. */
export function registerMemoryCleanupTools(registerTool: ExtensionAPI["registerTool"]): void {
  registerTool({
    name: TOOL_NAMES.cleanMemoryToolTurns, label: "Clean Indexed Memory Tool Turns", executionMode: "sequential",
    exposure: "deferred", namespace: MEMORY_ADMIN_NAMESPACE,
    description: TOOL_PROMPTS[TOOL_NAMES.cleanMemoryToolTurns].description,
    parameters: Type.Object({}),
    async execute() {
      const result = cleanMemoryToolTurns();
      return { content: [{ type: "text", text: formatMemoryToolCleanup(result) }], details: result };
    },
  });
}

/** Use the shared cleanup and result formatter for the menu entry. */
export function notifyMemoryToolCleanup(ctx: ExtensionCommandContext): void {
  ctx.ui.notify(formatMemoryToolCleanup(cleanMemoryToolTurns()), "info");
}
