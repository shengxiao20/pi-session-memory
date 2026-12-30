import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { getSessionMemoryConfig, type SessionMemoryConfig } from "./config.ts";

export const RUNTIME_CONTEXT_PREFIX = "Runtime state · ";

/** Tell the main agent which recall limit and Jev filtering state this invocation uses. */
export function formatRecallContext(config: SessionMemoryConfig): string {
  const jev = config.jevEnable ? `enabled (${config.model})` : "disabled";
  return `${RUNTIME_CONTEXT_PREFIX}jev=${jev} · resultLimit=${config.recallLimit}`;
}

/** Validate global settings and add runtime recall state to recall_memory results. */
export function withConfigContext<
  TParams extends TSchema,
  TDetails,
  TState,
>(
  tool: ToolDefinition<TParams, TDetails, TState>,
): ToolDefinition<TParams, TDetails, TState> {
  return {
    ...tool,
    async execute(id, params, signal, onUpdate, context) {
      const config = getSessionMemoryConfig();
      const result = await tool.execute(id, params, signal, onUpdate, context);
      if (tool.name !== TOOL_NAMES.recallMemory) return result;
      return {
        ...result,
        content: [
          ...result.content,
          {
            type: "text",
            text: formatRecallContext(config),
          },
        ],
      };
    },
  };
}
