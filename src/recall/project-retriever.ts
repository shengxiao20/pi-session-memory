import { getDb } from "../history/storage/db.ts";
import { getRecallLimit } from "../settings/config.ts";
import { formatDateWindow, type RecallDateWindow } from "./recall-query.ts";
import { recallTurns } from "./retriever.ts";
import type { HistorySource, RecallTurnResult } from "../contracts/domain/history.ts";

export interface ProjectRecallOptions extends RecallDateWindow {
  /** Core-first entity phrases for directory discovery and FTS candidate search. */
  entities?: string[];
}

export interface ProjectSessionCandidate {
  session_id: string;
  source: HistorySource;
  cwd: string;
  started_at: number;
  turn_count: number;
  first_user_text: string;
}

export interface ProjectRecallResult {
  sessions: ProjectSessionCandidate[];
  results: RecallTurnResult[];
}

/** Discover sessions when any entity's normalized token sequence occurs in the final CWD directory name, then search those sessions' turns. */
export function recallProjectMemory(options: ProjectRecallOptions): ProjectRecallResult {
  const entities = options.entities ?? [];
  if (entities.length === 0) return { sessions: [], results: [] };
  const projectSessions = findProjectSessions({ ...options, entities });
  const results = projectSessions.length
    ? recallTurns({
        entities,
        sessionIds: projectSessions.map((session) => session.session_id),
        fromTs: options.fromTs,
        toTs: options.toTs,
      })
    : [];
  const resultSessionIds = new Set(results.map((result) => result.session_id));
  const sessions = results.length
    ? projectSessions.filter((session) => resultSessionIds.has(session.session_id))
    : projectSessions.slice(0, getRecallLimit());
  return { sessions, results };
}

/** Find stored sessions whose final CWD directory name matches at least one supplied entity. */
export function findProjectSessions(options: ProjectRecallOptions): ProjectSessionCandidate[] {
  const entities = options.entities ?? [];
  if (entities.length === 0) return [];
  const rows = getDb().prepare(`SELECT sessions.session_id, sessions.source, sessions.cwd, sessions.started_at, count(turns.turn_id) AS turn_count,
    (SELECT first_turn.user_text FROM turns AS first_turn WHERE first_turn.session_id = sessions.session_id ORDER BY first_turn.turn_index LIMIT 1) AS first_user_text
    FROM sessions JOIN turns ON turns.session_id = sessions.session_id
    GROUP BY sessions.session_id ORDER BY sessions.started_at DESC, sessions.session_id`).all().map((row): ProjectSessionCandidate => ({
      session_id: row.session_id as string, source: row.source as HistorySource, cwd: row.cwd as string,
      started_at: row.started_at as number, turn_count: row.turn_count as number, first_user_text: row.first_user_text as string,
    }));
  const entityTokenSequences = entities.map(_projectTokens).filter((tokens) => tokens.length > 0);
  return rows.filter((session) => {
    const directoryTokens = _projectTokens(_cwdProjectName(session.cwd));
    return entityTokenSequences.some((entityTokens) => _containsTokenSequence(directoryTokens, entityTokens));
  });
}

/** Render entity-to-session-name discovery separately from matched-session turn search. */
export function formatProjectRecallResults(result: ProjectRecallResult, options: ProjectRecallOptions): string {
  const entities = options.entities ?? [];
  const dateWindow = formatDateWindow(options);
  const header = [
    "# Project recall results",
    `**Session-name entities:** ${entities.map((entity) => `\`${entity}\``).join(", ")}`,
    ...(dateWindow ? [`**Date window:** ${dateWindow}`] : []),
    "**Session-name match:** any entity's normalized token sequence in the final directory name of stored session CWDs",
    "**Transcript ranking:** core entity, literal phrase coverage, then recency",
    `**Matched sessions:** ${result.sessions.length}`,
    `**Transcript results:** ${result.results.length}`,
  ].join("\n");
  if (result.results.length) {
    const turns = result.results.map((turn) => `### Matched project session · turn ${turn.turn_index} · ${new Date(turn.ts).toLocaleString()}\n**Fetch turn ID:** \`${turn.turn_id}\` (pass this exact value to \`fetch_session.turn_id\`)\n**Session ID:** \`${turn.session_id}\`\n**You:** ${turn.user_text}\n${turn.reply_text ? `**Assistant:** ${turn.reply_text}` : ""}`).join("\n\n");
    return `${header}\n\n## Entity matches within discovered project sessions\n${turns}`;
  }
  const candidates = result.sessions.length
    ? result.sessions.map((session) => `### Matched project session candidate\n**Session ID:** \`${session.session_id}\` (metadata only; no matching turn to fetch)\n**Source:** ${session.source} · **CWD:** \`${session.cwd}\` · **Turns:** ${session.turn_count}\n**First user message:** ${session.first_user_text}`).join("\n\n")
    : "No stored session CWD final-directory name matches any supplied entity.";
  return `${header}\n\n## Project session candidates\n${candidates}`;
}

function _projectTokens(value: string): string[] { return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []; }
function _containsTokenSequence(tokens: string[], sequence: string[]): boolean {
  return tokens.some((_, index) => sequence.every((token, offset) => tokens[index + offset] === token));
}
function _cwdProjectName(cwd: string): string { return cwd.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? ""; }
