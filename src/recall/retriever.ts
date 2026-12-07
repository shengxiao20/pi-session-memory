import { getDb } from "../history/storage/db.ts";
import { getRecallLimit } from "../settings/config.ts";
import type { RecallOptions, RecallTurnResult } from "../contracts/domain/history.ts";

/** Search FTS5 candidates, then rank core-entity and literal phrase coverage. */
export function recallTurns(options: RecallOptions | string[]): RecallTurnResult[] {
  const normalized = Array.isArray(options) ? { entities: options } : options;
  const entities = [...new Set(normalized.entities.map((entity) => {
    if (!entity.trim()) throw new Error("entities must contain non-empty search phrases");
    return entity.trim().toLowerCase();
  }))];
  if (entities.length === 0) return [];
  const coreEntity = entities[0]!;
  const terms = [...new Set(entities.flatMap((entity) =>
    (entity.match(/[\p{L}\p{N}]+/gu) ?? []),
  ))];
  if (terms.length === 0) return [];
  if ((coreEntity.match(/[\p{L}\p{N}]+/gu) ?? []).length === 0) {
    throw new Error("the first entity must be a searchable core phrase");
  }
  const matchQuery = terms.map((term) => `"${term}"`).join(" OR ");
  const filters = ["turns_fts MATCH ?"];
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
  if (normalized.after !== undefined) {
    filters.push("turns.ts >= ?");
    scopedParameters.push(normalized.after);
  }
  if (normalized.before !== undefined) {
    filters.push("turns.ts <= ?");
    scopedParameters.push(normalized.before);
  }

  const transcript = "memory_lower(turns.user_text || ' ' || turns.reply_text)";
  const coreMatch = `CASE WHEN instr(${transcript}, ?) > 0 THEN 1 ELSE 0 END`;
  const entityHits = entities
    .map(() => `CASE WHEN instr(${transcript}, ?) > 0 THEN 1 ELSE 0 END`)
    .join(" + ");
  const score = `(${coreMatch} * ${entities.length + 1} + (${entityHits}))`;
  return getDb().prepare(`SELECT turns.turn_id, turns.session_id, turns.turn_index, sessions.source, sessions.cwd, turns.ts, turns.user_text, turns.reply_text, ${score} AS score FROM turns_fts JOIN turns ON turns.rowid = turns_fts.rowid JOIN sessions ON sessions.session_id = turns.session_id WHERE ${filters.join(" AND ")} ORDER BY score DESC, turns.ts DESC, turns.turn_id LIMIT ?`).all(
    coreEntity,
    ...entities,
    matchQuery,
    ...scopedParameters,
    getRecallLimit(),
  ).map((row): RecallTurnResult => ({
    turn_id: row.turn_id as string,
    session_id: row.session_id as string,
    turn_index: row.turn_index as number,
    source: row.source as "pi",
    cwd: row.cwd as string,
    ts: row.ts as number,
    user_text: row.user_text as string,
    reply_text: row.reply_text as string,
    score: row.score as number,
  }));
}

/** Render raw transcript matches without implying that they are persistent summary memories. */
export function formatRecallResults(results: RecallTurnResult[], options: RecallOptions = { entities: [] }): string {
  const header = [
    "# Recall results",
    `**Entities:** ${options.entities.map((entity) => `\`${entity}\``).join(", ")}`,
    "**Ranking:** FTS5 candidates · core entity · entity phrase coverage · recency",
    `**Results:** ${results.length}`,
  ].join("\n");
  const turns = results.length
    ? results.map((turn) => `### Session match · turn ${turn.turn_index}\n**Fetch turn ID:** \`${turn.turn_id}\` (pass this exact value to \`fetch_session.turn_id\`)\n**Session ID:** \`${turn.session_id}\`\n**You:** ${turn.user_text}\n${turn.reply_text ? `**Assistant:** ${turn.reply_text}` : ""}`).join("\n\n")
    : "No matching conversation history.";
  return `${header}\n\n## Matching raw conversation history\n${turns}`;
}
