import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { getSessionMemoryConfig, type SessionMemoryConfig } from "./config.ts";

export const RUNTIME_CONTEXT_PREFIX = "Runtime state · ";

const DISCUSSION_CONTEXT_TOOLS = new Set<string>([
  TOOL_NAMES.recallMemory,
  TOOL_NAMES.followUpSession,
  TOOL_NAMES.finishSessionConsultation,
  TOOL_NAMES.cancelSessionConsultation,
]);

/** Tell the main agent which consultation mode and timeout this invocation uses. */
export function formatDiscussionContext(
  config: SessionMemoryConfig,
  activeMode: string = config.recallMode,
): string {
  return `${RUNTIME_CONTEXT_PREFIX}configuredMode=${config.recallMode} · activeMode=${activeMode} · ${_consultationContext(config)}`;
}

export function formatRecallContext(
  config: SessionMemoryConfig,
  activeMode: string,
): string {
  const jev = config.jevEnable ? `enabled (${config.model})` : "disabled";
  return `${RUNTIME_CONTEXT_PREFIX}configuredMode=${config.recallMode} · activeMode=${activeMode} · jev=${jev} · resultLimit=${config.recallLimit} · ${_consultationContext(config)}`;
}

function _consultationContext(config: SessionMemoryConfig): string {
  const state = config.recallMode === "normal"
    ? "disabled by recallMode"
    : config.consultation === undefined
      ? "not configured"
      : config.recallMode === "choice"
        ? "available after per-call choice"
        : "enabled";
  return `consultation=${state} · timeoutMs=${config.consultation?.timeoutMs ?? "not configured"}`;
}

/** Validate global settings and add discussion state only to consultation results. */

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
      if (!DISCUSSION_CONTEXT_TOOLS.has(tool.name)) return result;
      return {
        ...result,
        content: [
          ...result.content,
          {
            type: "text",
            text: tool.name === TOOL_NAMES.recallMemory
              ? formatRecallContext(config, _activeMode(tool.name, result, config))
              : formatDiscussionContext(config, _activeMode(tool.name, result, config)),
          },
        ],
      };
    },
  };
}

function _activeMode(
  toolName: string,
  result: { details?: unknown },
  config: SessionMemoryConfig,
): string {
  if (toolName !== TOOL_NAMES.recallMemory) return "discussion";
  const details = result.details as { mode?: string; recallMode?: string } | undefined;
  if (details?.mode === "consultation") return "discussion";
  if (details?.mode === "transcript") return "normal";
  if (details?.mode === "cancelled") return "cancelled";
  return config.recallMode;
}
