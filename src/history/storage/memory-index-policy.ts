import type { DatabaseSync } from "node:sqlite";
import { TOOL_NAMES } from "../../../prompts/tool-names.ts";

/** Exact current and retired tool names owned by pi-session-memory. No topic or text matching. */
export const SESSION_MEMORY_TOOL_NAMES = [
  ...Object.values(TOOL_NAMES),
  // Retired OKF, ontology, consultation, and migration tool names kept so legacy JSONL turns remain excluded.
  "generate_okf_frontmatter",
  "generate_okf_directory_index",
  "validate_okf",
  "inspect_memory_knowledge",
  "read_memory_knowledge",
  "finish_memory_recall",
  "write_okf",
  "follow_up_session",
  "finish_session_consultation",
  "cancel_session_consultation",
  "validate_ontology",
  "search_ontology_catalogue",
  "search_ontology_find",
  "search_ontology_describe",
  "search_ontology_relations",
  "search_ontology",
  "migrate_project_sessions",
  "recall_project_memory",
  "export_recall_to_obsidian",
  "migrate_claude_project_sessions",
  "migrate_codex_project_sessions",
] as const;

/** Exclude an entire indexed turn if its recorded calls include any package tool. Invalid metadata throws. */
export function isMemoryToolTurn(toolNames: string | null): boolean {
  if (toolNames === null) return false;
  const names: unknown = JSON.parse(toolNames);
  if (!Array.isArray(names) || !names.every(name => typeof name === "string")) throw new Error("tool_names must be a JSON array of strings");
  return names.some(name => (SESSION_MEMORY_TOOL_NAMES as readonly string[]).includes(name));
}

/** Counts refer to the same locked cleanup transaction, not the earlier backup snapshot. */
export interface MemoryTurnCleanupCounts { before_turns: number; removed_turns: number; after_turns: number; }

/** Purge existing package-tool turns and enforce exclusion for all SQLite connections, including older writers. */
export function installMemoryTurnExclusion(db: DatabaseSync): MemoryTurnCleanupCounts {
  db.exec("BEGIN IMMEDIATE");
  try {
    const before = Number(db.prepare("SELECT count(*) AS count FROM turns").get()!.count);
    for (const row of db.prepare("SELECT tool_names FROM turns").iterate()) isMemoryToolTurn(row.tool_names as string | null);
    db.exec(`
      DROP TRIGGER IF EXISTS pi_session_memory_exclude_insert;
      DROP TRIGGER IF EXISTS pi_session_memory_exclude_update;
      CREATE TRIGGER pi_session_memory_exclude_insert BEFORE INSERT ON turns
      WHEN ${_toolMatch("NEW.tool_names")}
      BEGIN
        DELETE FROM turns WHERE turn_id = NEW.turn_id;
        SELECT RAISE(IGNORE);
      END;
      CREATE TRIGGER pi_session_memory_exclude_update BEFORE UPDATE ON turns
      WHEN ${_toolMatch("NEW.tool_names")}
      BEGIN
        DELETE FROM turns WHERE turn_id = OLD.turn_id;
        SELECT RAISE(IGNORE);
      END;
      DELETE FROM turns WHERE ${_toolMatch("turns.tool_names")};
    `);
    const after = Number(db.prepare("SELECT count(*) AS count FROM turns").get()!.count);
    db.exec("COMMIT");
    return { before_turns: before, removed_turns: before - after, after_turns: after };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function _toolMatch(column: string): string {
  return `EXISTS (SELECT 1 FROM json_each(${column}) AS tool WHERE tool.value IN (${SESSION_MEMORY_TOOL_NAMES.map(name => `'${name}'`).join(", ")}))`;
}
