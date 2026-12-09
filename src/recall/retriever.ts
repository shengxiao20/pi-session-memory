import { getDb } from "../history/storage/db.ts";
import { getRecallLimit } from "../settings/config.ts";
import { formatDateWindow, type RecallDateWindow } from "./recall-query.ts";
import type { HistorySource, RecallOptions, RecallTurnResult } from "../contracts/domain/history.ts";

/** Search FTS5 candidates, or scan a bounded timestamp window when entities are omitted. */
export function recallTurns(options: RecallOptions | string[]): RecallTurnResult[] {
  const normalized = Array.isArray(options) ? { entities: options } : options;
  const entities = [...new Set((normalized.entities ?? []).map((entity) => {
    if (!entity.trim()) throw new Error("entities must contain non-empty search phrases");
    return entity.trim().toLowerCase();
  }))];
  const filters: string[] = [];
  const scopedParameters: Array<string | number> = [];
  if (normalized.sources?.length) {
    filters.push(`sessions.source IN (${normalized.sources.map(() => "?").join(", ")})`);
    scopedParameters.push(...normalized.sources);
  }
  if (normalized.cwd !== undefined) {
    filters.push("sessions.cwd = ?");
    scopedParameters.push(normalized.cwd);
  }
  if (normalized.sessionIds !== undefined) {
    if (normalized.sessionIds.length === 0) return [];
    filters.push(`turns.session_id IN (${normalized.sessionIds.map(() => "?").join(", ")})`);
    scopedParameters.push(...normalized.sessionIds);
  }
  if (normalized.fromTs !== undefined) {
    filters.push("turns.ts >= ?");
    scopedParameters.push(normalized.fromTs);
  }
  if (normalized.toTs !== undefined) {
    filters.push("turns.ts <= ?");
    scopedParameters.push(normalized.toTs);
  }

  if (entities.length === 0) {
    if (normalized.fromTs === undefined && normalized.toTs === undefined) return [];
    return getDb().prepare(`SELECT turns.turn_id, turns.session_id, turns.turn_index, sessions.source, sessions.cwd, turns.ts, turns.user_text, turns.reply_text, 0 AS score FROM turns JOIN sessions ON sessions.session_id = turns.session_id WHERE ${filters.join(" AND ")} ORDER BY turns.ts DESC, turns.turn_id LIMIT ?`).all(
      ...scopedParameters,
      getRecallLimit(),
    ).map(_toRecallTurnResult);
  }

  const coreEntity = entities[0]!;
  const terms = [...new Set(entities.flatMap((entity) =>
    (entity.match(/[\p{L}\p{N}]+/gu) ?? []),
  ))];
  if (terms.length === 0) return [];
  if ((coreEntity.match(/[\p{L}\p{N}]+/gu) ?? []).length === 0) {
    throw new Error("the first entity must be a searchable core phrase");
  }
  const matchQuery = terms.map((term) => `"${term}"`).join(" OR ");
  const ftsFilters = ["turns_fts MATCH ?", ...filters];

  const transcript = "memory_lower(turns.user_text || ' ' || turns.reply_text)";
  const coreMatch = `CASE WHEN instr(${transcript}, ?) > 0 THEN 1 ELSE 0 END`;
  const entityHits = entities
    .map(() => `CASE WHEN instr(${transcript}, ?) > 0 THEN 1 ELSE 0 END`)
    .join(" + ");
  const score = `(${coreMatch} * ${entities.length + 1} + (${entityHits}))`;
  return getDb().prepare(`SELECT turns.turn_id, turns.session_id, turns.turn_index, sessions.source, sessions.cwd, turns.ts, turns.user_text, turns.reply_text, ${score} AS score FROM turns_fts JOIN turns ON turns.rowid = turns_fts.rowid JOIN sessions ON sessions.session_id = turns.session_id WHERE ${ftsFilters.join(" AND ")} ORDER BY score DESC, turns.ts DESC, turns.turn_id LIMIT ?`).all(
    coreEntity,
    ...entities,
    matchQuery,
    ...scopedParameters,
    getRecallLimit(),
  ).map(_toRecallTurnResult);
}

function _toRecallTurnResult(row: Record<string, unknown>): RecallTurnResult {
  return {
    turn_id: row.turn_id as string,
    session_id: row.session_id as string,
    turn_index: row.turn_index as number,
    source: row.source as HistorySource,
    cwd: row.cwd as string,
    ts: row.ts as number,
    user_text: row.user_text as string,
    reply_text: row.reply_text as string,
    score: row.score as number,
  };
}

/** Render raw transcript matches without implying that they are persistent summary memories. */
export function formatRecallResults(
  results: RecallTurnResult[],
  options: RecallOptions & RecallDateWindow = {},
): string {
  const entities = options.entities ?? [];
  const dateWindow = formatDateWindow(options);
  const header = [
    "# Recall results",
    `**Entities:** ${entities.length ? entities.map((entity) => `\`${entity}\``).join(", ") : "none (date-window query)"}`,
    ...(dateWindow ? [`**Date window:** ${dateWindow}`] : []),
    `**Ranking:** ${entities.length ? "FTS5 candidates · core entity · entity phrase coverage · recency" : "recency within date window"}`,
    `**Results:** ${results.length}`,
  ].join("\n");
  const turns = results.length
    ? results.map((turn) => `### Session match · turn ${turn.turn_index} · ${new Date(turn.ts).toLocaleString()}\n**Fetch turn ID:** \`${turn.turn_id}\` (pass this exact value to \`fetch_session.turn_id\`)\n**Session ID:** \`${turn.session_id}\`\n**You:** ${turn.user_text}\n${turn.reply_text ? `**Assistant:** ${turn.reply_text}` : ""}`).join("\n\n")
    : "No matching conversation history.";
  return `${header}\n\n## Matching raw conversation history\n${turns}`;
}
