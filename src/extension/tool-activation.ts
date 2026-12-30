import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { getSessionMemoryConfig } from "../settings/config.ts";

/** Pi 1.12+ tool exposure options; augmented so typecheck stays compatible with older peer types. */
declare module "@earendil-works/pi-coding-agent" {
  interface ToolDefinition {
    defaultActive?: boolean;
    exposure?: "direct" | "model-only" | "codemode" | "deferred" | "hidden";
    namespace?: {
      name: string;
      description: string;
      aliases?: readonly string[];
      instructions?: string;
    };
  }
}

/** Single low-frequency namespace exposed in codemode / tool_search for SQLite admin tools. */
export const MEMORY_ADMIN_NAMESPACE = {
  name: "memory_admin",
  description: "SQLite history stats, backfill, and tool-turn cleanup.",
} as const;

export const COMPACTED_HISTORY_TOOLS = [
  TOOL_NAMES.searchCompactedHistory,
  TOOL_NAMES.readCompactedHistory,
] as const;

export const JEV_REVIEW_TOOLS = [
  TOOL_NAMES.reviewRetrievedResults,
] as const;

export const EXTERNAL_INDEX_MENU_TOOLS = [
  TOOL_NAMES.getMemoryStats,
] as const;

const RECLAIMABLE_MENU_TOOLS = [
  ...EXTERNAL_INDEX_MENU_TOOLS,
] as const;

function _supportsActiveTools(pi: ExtensionAPI): boolean {
  return (
    typeof pi.getActiveTools === "function" &&
    typeof pi.setActiveTools === "function"
  );
}

/** Idempotently add tool names to the active set; skips setActiveTools when unchanged. */
export function activateTools(pi: ExtensionAPI, names: readonly string[]): void {
  if (!_supportsActiveTools(pi) || !names.length) return;
  const current = pi.getActiveTools();
  const next = new Set(current);
  let changed = false;
  for (const name of names) {
    if (!next.has(name)) {
      next.add(name);
      changed = true;
    }
  }
  if (changed) pi.setActiveTools([...next]);
}

/** Idempotently remove tool names from the active set; skips setActiveTools when unchanged. */
export function deactivateTools(pi: ExtensionAPI, names: readonly string[]): void {
  if (!_supportsActiveTools(pi) || !names.length) return;
  const remove = new Set(names);
  const current = pi.getActiveTools();
  const next = current.filter((name) => !remove.has(name));
  if (next.length !== current.length) pi.setActiveTools(next);
}

/** Apply desired active/inactive state for multiple tool groups in a single setActiveTools call. */
function _applyToolStates(
  pi: ExtensionAPI,
  states: Array<{ names: readonly string[]; enabled: boolean }>,
): void {
  if (!_supportsActiveTools(pi)) return;
  const current = pi.getActiveTools();
  const next = new Set(current);
  let changed = false;
  for (const { names, enabled } of states) {
    for (const name of names) {
      if (enabled && !next.has(name)) {
        next.add(name);
        changed = true;
      } else if (!enabled && next.has(name)) {
        next.delete(name);
        changed = true;
      }
    }
  }
  if (changed) pi.setActiveTools([...next]);
}

function _branchHasCompaction(ctx: ExtensionContext): boolean {
  try {
    const branch = ctx.sessionManager?.getBranch?.();
    return Array.isArray(branch) && branch.some((entry) => entry?.type === "compaction");
  } catch {
    return false;
  }
}

function _isJevEnabled(): boolean {
  try {
    return getSessionMemoryConfig().jevEnable;
  } catch {
    return false;
  }
}

/** Sync compacted-history and Jev review tools against current branch and configuration. */
export function syncDynamicTools(pi: ExtensionAPI, ctx: ExtensionContext): void {
  _applyToolStates(pi, [
    { names: COMPACTED_HISTORY_TOOLS, enabled: _branchHasCompaction(ctx) },
    { names: JEV_REVIEW_TOOLS, enabled: _isJevEnabled() },
  ]);
}

/** Sync only Jev review tool after configuration changes without requiring a session context. */
export function syncJevReviewTool(pi: ExtensionAPI): void {
  _applyToolStates(pi, [
    { names: JEV_REVIEW_TOOLS, enabled: _isJevEnabled() },
  ]);
}

/** Reclaim deferred tools temporarily activated via /pi-session-memory menu actions. */
export function reclaimMenuTools(pi: ExtensionAPI): void {
  deactivateTools(pi, RECLAIMABLE_MENU_TOOLS);
}
