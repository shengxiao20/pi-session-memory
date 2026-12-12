import type {
  ExtensionAPI,
  ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { COMMAND_DESCRIPTION } from "../../prompts/tools.ts";
import { indexExternalSessionsRequest } from "../../prompts/guidance.ts";
import { backfillSummary } from "../../prompts/history-responses.ts";
import { backfillAll, type BackfillStats } from "../history/import/backfill.ts";
import {
  getMemoryDbPath,
  getSessionTurnDistribution,
} from "../history/storage/db.ts";
import { notifyMemoryToolCleanup } from "../history/memory-index-cleanup-tools.ts";
import { deleteSessionsAtOrBelowTurnCount } from "../history/storage/memory-index-cleanup.ts";
import { getWorkspaceUsage } from "../history/workspace-usage.ts";
import type { OntologyCommands } from "../ontology/ontology-tools.ts";
import {
  deleteSessionsByTurnCount,
  SESSION_DELETION_LABEL,
  showDatabaseSessionManagement,
} from "../presentation/database-session-management.ts";
import {
  showWorkspaceUsage,
  WORKSPACE_USAGE_LABEL,
} from "../presentation/workspace-usage.ts";
import { FEEDBACK_LABEL, submitFeedback } from "../presentation/feedback.ts";
import {
  openRsiSuggestionMenu,
  RSI_MENU_LABEL,
} from "../presentation/rsi-suggestion.ts";
import { editMemoryConfiguration } from "../setup/config-editor.ts";
import { SETUP_REQUEST } from "../setup/setup.ts";

const SESSION_MEMORY_ACTIONS = {
  setup: "Agentic setup",
  edit: "Edit configuration",
  rsiSuggestion: RSI_MENU_LABEL,
  database: "Database session management",
  workspaceUsage: WORKSPACE_USAGE_LABEL,
  searchOntology: "Search ontology",
  previewOntology: "Preview ontology",
  deleteSessions: SESSION_DELETION_LABEL,
  clean: "Clean indexed tool turns",
  backfill: "Import history",
  indexExternalSessions: "Index Claude Code & Codex sessions",
  feedback: FEEDBACK_LABEL,
} as const;

/** Register the user menu separately from Agent tool execution. */
export function registerMemoryCommand(
  pi: ExtensionAPI,
  ontology: OntologyCommands,
): void {
  pi.registerCommand("pi-session-memory", {
    description: COMMAND_DESCRIPTION,
    handler: async (args, ctx) => {
      if (args.trim())
        throw new Error("/pi-session-memory accepts no arguments");
      await _openSessionMemoryMenu(pi, ctx, ontology);
    },
  });
}

/** Dispatch the selected action through its existing feature entry point. */
async function _openSessionMemoryMenu(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
  ontology: OntologyCommands,
): Promise<void> {
  const selection = await ctx.ui.select(
    "pi-session-memory",
    Object.values(SESSION_MEMORY_ACTIONS),
  );
  if (!selection) return;
  if (selection === SESSION_MEMORY_ACTIONS.edit) {
    await editMemoryConfiguration(ctx);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.setup) {
    pi.sendUserMessage(SETUP_REQUEST);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.rsiSuggestion) {
    await openRsiSuggestionMenu(pi, ctx);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.database) {
    await showDatabaseSessionManagement(ctx, getSessionTurnDistribution);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.workspaceUsage) {
    await showWorkspaceUsage(ctx, getWorkspaceUsage);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.searchOntology) {
    await ontology.search("", ctx);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.previewOntology) {
    await ontology.preview("", ctx);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.deleteSessions) {
    await deleteSessionsByTurnCount(ctx, deleteSessionsAtOrBelowTurnCount);
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.backfill) {
    _notifyBackfill(ctx, backfillAll(), "imported");
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.indexExternalSessions) {
    pi.sendUserMessage(indexExternalSessionsRequest(getMemoryDbPath()));
    return;
  }
  if (selection === SESSION_MEMORY_ACTIONS.feedback) {
    await submitFeedback(ctx, (command, args, options) =>
      pi.exec(command, args, options),
    );
    return;
  }
  if (selection !== SESSION_MEMORY_ACTIONS.clean)
    throw new Error("Unknown pi-session-memory menu selection");
  notifyMemoryToolCleanup(ctx);
}

function _notifyBackfill(
  ctx: ExtensionCommandContext,
  stats: BackfillStats,
  action: string,
): void {
  ctx.ui.notify(backfillSummary(stats, action), "info");
  for (const issue of stats.issues)
    ctx.ui.notify(`[session-memory] ${issue.error}`, "error");
}
