import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { getUserHomeDirectory } from "../../settings/user-home.ts";
import { mkdirSync, statSync } from "node:fs";
import type { HistorySource } from "../../contracts/domain/history.ts";
import { installMemoryTurnExclusion, isMemoryToolTurn } from "./memory-index-policy.ts";

// This module owns the SQLite schema, migrations, and indexed-row operations.
// Import and recall modules use this boundary instead of opening write handles.
const DB_PATH = process.env.MEMORY_DB_PATH ?? join(getUserHomeDirectory(), ".pi", "agent", "memory.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY, source TEXT NOT NULL DEFAULT 'pi', cwd TEXT NOT NULL,
  started_at INTEGER NOT NULL, model_id TEXT, jsonl_path TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_time ON sessions(started_at DESC);
CREATE TABLE IF NOT EXISTS turns (
  turn_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(session_id),
  turn_index INTEGER NOT NULL, ts INTEGER NOT NULL, user_text TEXT NOT NULL, reply_text TEXT NOT NULL,
  tool_names TEXT, user_message_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_turns_session ON turns(session_id, turn_index);
CREATE INDEX IF NOT EXISTS idx_turns_ts ON turns(ts DESC);
CREATE TABLE IF NOT EXISTS source_files (
  jsonl_path TEXT PRIMARY KEY, source TEXT NOT NULL, size INTEGER NOT NULL, mtime_ms REAL NOT NULL, sha256 TEXT NOT NULL, parser_version TEXT NOT NULL DEFAULT ''
);`;

let _db: DatabaseSync | undefined;

/** Return the configured index path without opening or migrating the database. */
export function getMemoryDbPath(): string { return DB_PATH; }

/** Open the singleton local transcript index and upgrade its raw-history schema. */
export function getDb(): DatabaseSync {
  if (_db) return _db;
  mkdirSync(join(getUserHomeDirectory(), ".pi", "agent"), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  try {
    db.function("memory_lower", { deterministic: true }, value => String(value ?? "").toLowerCase());
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec(SCHEMA);
    _migrate(db);
    db.exec(SCHEMA);
    installMemoryTurnExclusion(db);
    _installRecallFts(db);
    _db = db;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Keep only raw session history when opening databases created by earlier package versions. */
function _migrate(db: DatabaseSync): void {
  const sessionColumns = db.prepare("PRAGMA table_info(sessions)").all() as Array<{ name: string }>;
  if (!sessionColumns.some((column) => column.name === "source")) db.exec("ALTER TABLE sessions ADD COLUMN source TEXT NOT NULL DEFAULT 'pi'");
  const turnColumns = db.prepare("PRAGMA table_info(turns)").all() as Array<{ name: string }>;
  if (!turnColumns.some((column) => column.name === "user_message_id")) {
    db.exec("ALTER TABLE turns ADD COLUMN user_message_id TEXT");
    db.exec("DELETE FROM turns WHERE user_message_id IS NULL");
    db.exec("DELETE FROM sessions WHERE session_id NOT IN (SELECT DISTINCT session_id FROM turns)");
  }
  const sourceColumns = db.prepare("PRAGMA table_info(source_files)").all() as Array<{ name: string }>;
  if (!sourceColumns.some(column => column.name === "parser_version")) {
    db.exec("ALTER TABLE source_files ADD COLUMN parser_version TEXT NOT NULL DEFAULT ''");
  }
  db.exec("DELETE FROM turns WHERE session_id IN (SELECT session_id FROM sessions WHERE source NOT IN ('pi', 'claude', 'codex'))");
  db.exec("DELETE FROM sessions WHERE source NOT IN ('pi', 'claude', 'codex')");
  db.exec("DELETE FROM source_files WHERE source NOT IN ('pi', 'claude', 'codex')");
  db.exec("DROP TABLE IF EXISTS memory_sources");
  db.exec("DROP TABLE IF EXISTS cache_migration_audit");
  db.exec("DROP TABLE IF EXISTS memories");
}

/** Maintain the FTS token index used to find recall candidates. */
function _installRecallFts(db: DatabaseSync): void {
  const indexExists = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'turns_fts'",
  ).get() !== undefined;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(
      user_text, reply_text, content = 'turns', content_rowid = 'rowid',
      tokenize = 'unicode61'
    )`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS turns_fts_insert AFTER INSERT ON turns BEGIN
      INSERT INTO turns_fts(rowid, user_text, reply_text)
      VALUES (new.rowid, new.user_text, new.reply_text);
    END`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS turns_fts_delete AFTER DELETE ON turns BEGIN
      INSERT INTO turns_fts(turns_fts, rowid, user_text, reply_text)
      VALUES ('delete', old.rowid, old.user_text, old.reply_text);
    END`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS turns_fts_update
      AFTER UPDATE OF user_text, reply_text ON turns BEGIN
      INSERT INTO turns_fts(turns_fts, rowid, user_text, reply_text)
      VALUES ('delete', old.rowid, old.user_text, old.reply_text);
      INSERT INTO turns_fts(rowid, user_text, reply_text)
      VALUES (new.rowid, new.user_text, new.reply_text);
    END`);
    if (!indexExists) db.exec("INSERT INTO turns_fts(turns_fts) VALUES ('rebuild')");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export interface SessionRow { session_id: string; source: HistorySource; cwd: string; started_at: number; model_id: string | null; jsonl_path: string; }
export interface TurnRow { turn_id: string; session_id: string; turn_index: number; ts: number; user_text: string; reply_text: string; tool_names: string | null; user_message_id: string; }
export interface StoredSession { session: SessionRow; turns: TurnRow[]; }
export interface SourceFileRow { jsonl_path: string; source: HistorySource; size: number; mtime_ms: number; sha256: string; parser_version?: string; }
export interface HistoryStats { sessions: number; turns: number; oldestTs: number | null; newestTs: number | null; sources: Array<{ source: HistorySource; sessions: number; turns: number }>; }
export interface SessionTurnFrequency { turn_count: number; session_count: number; }

/** Group stored sessions by turn count, including zero turns, without creating or migrating the index. */
export function getSessionTurnDistribution(): SessionTurnFrequency[] {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    return db.prepare(`
      SELECT turn_count, COUNT(*) AS session_count
      FROM (
        SELECT COUNT(turns.turn_id) AS turn_count
        FROM sessions LEFT JOIN turns ON turns.session_id = sessions.session_id
        GROUP BY sessions.session_id
      )
      GROUP BY turn_count
      ORDER BY turn_count DESC
    `).all() as unknown as SessionTurnFrequency[];
  } finally {
    db.close();
  }
}

export function getSourceFile(jsonlPath: string): SourceFileRow | undefined { return getDb().prepare("SELECT jsonl_path, source, size, mtime_ms, sha256, parser_version FROM source_files WHERE jsonl_path = ?").get(jsonlPath) as SourceFileRow | undefined; }
export function upsertSourceFile(row: SourceFileRow): void { getDb().prepare(`INSERT INTO source_files (jsonl_path, source, size, mtime_ms, sha256, parser_version) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(jsonl_path) DO UPDATE SET source = excluded.source, size = excluded.size, mtime_ms = excluded.mtime_ms, sha256 = excluded.sha256, parser_version = excluded.parser_version`).run(row.jsonl_path, row.source, row.size, row.mtime_ms, row.sha256, row.parser_version ?? ""); }
export function upsertSession(row: SessionRow): void { getDb().prepare("INSERT OR IGNORE INTO sessions (session_id, source, cwd, started_at, model_id, jsonl_path) VALUES (?, ?, ?, ?, ?, ?)").run(row.session_id, row.source, row.cwd, row.started_at, row.model_id, row.jsonl_path); }

/** Replace one JSONL file's complete indexed representation atomically after it was parsed successfully. */
export function replaceSourceFile(sourceFile: SourceFileRow, stored?: StoredSession): void {
  const db = getDb();
  db.exec("BEGIN");
  try {
    if (stored) {
      const previous = db.prepare("SELECT jsonl_path FROM sessions WHERE session_id = ?").get(stored.session.session_id) as Pick<SessionRow, "jsonl_path"> | undefined;
      if (previous && previous.jsonl_path !== sourceFile.jsonl_path && statSync(previous.jsonl_path, { throwIfNoEntry: false }) === undefined) {
        db.prepare("UPDATE sessions SET jsonl_path = ? WHERE session_id = ?").run(sourceFile.jsonl_path, stored.session.session_id);
        db.prepare("DELETE FROM source_files WHERE jsonl_path = ?").run(previous.jsonl_path);
      }
    }
    db.prepare("DELETE FROM turns WHERE session_id IN (SELECT session_id FROM sessions WHERE jsonl_path = ?)").run(sourceFile.jsonl_path);
    db.prepare("DELETE FROM sessions WHERE jsonl_path = ?").run(sourceFile.jsonl_path);
    if (stored) {
      db.prepare("INSERT INTO sessions (session_id, source, cwd, started_at, model_id, jsonl_path) VALUES (?, ?, ?, ?, ?, ?)").run(
        stored.session.session_id, stored.session.source, stored.session.cwd, stored.session.started_at, stored.session.model_id, stored.session.jsonl_path,
      );
      const insertTurn = db.prepare("INSERT INTO turns (turn_id, session_id, turn_index, ts, user_text, reply_text, tool_names, user_message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
      for (const turn of stored.turns) {
        if (!isMemoryToolTurn(turn.tool_names)) insertTurn.run(turn.turn_id, turn.session_id, turn.turn_index, turn.ts, turn.user_text, turn.reply_text, turn.tool_names, turn.user_message_id);
      }
    }
    upsertSourceFile(sourceFile);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
/** Read one persisted turn by its exact ID without interpreting its suffix. */
export function getTurn(turnId: string): TurnRow {
  const turn = getDb().prepare("SELECT turn_id, session_id, turn_index, ts, user_text, reply_text, tool_names, user_message_id FROM turns WHERE turn_id = ?").get(turnId) as TurnRow | undefined;
  if (!turn) throw new Error(`History turn not found: ${turnId}`);
  return turn;
}
export function getSession(sessionId: string, fromTurnIndex?: number, toTurnIndex?: number): StoredSession {
  const session = getDb().prepare("SELECT * FROM sessions WHERE session_id = ?").get(sessionId) as SessionRow | undefined;
  if (!session) throw new Error(`History session not found: ${sessionId}`);
  const filters = ["session_id = ?"]; const parameters: Array<string | number> = [sessionId];
  if (fromTurnIndex !== undefined) { filters.push("turn_index >= ?"); parameters.push(fromTurnIndex); }
  if (toTurnIndex !== undefined) { filters.push("turn_index <= ?"); parameters.push(toTurnIndex); }
  const turns = getDb().prepare(`SELECT turn_id, session_id, turn_index, ts, user_text, reply_text, tool_names, user_message_id FROM turns WHERE ${filters.join(" AND ")} ORDER BY turn_index`).all(...parameters).map((row): TurnRow => ({
    turn_id: row.turn_id as string, session_id: row.session_id as string,
    turn_index: row.turn_index as number, ts: row.ts as number,
    user_text: row.user_text as string, reply_text: row.reply_text as string,
    tool_names: row.tool_names as string | null, user_message_id: row.user_message_id as string,
  }));
  return { session, turns };
}
export function getHistoryStats(): HistoryStats {
  const summary = getDb().prepare("SELECT count(*) AS turns, min(ts) AS oldestTs, max(ts) AS newestTs FROM turns").get() as { turns: number; oldestTs: number | null; newestTs: number | null };
  const sessionCount = getDb().prepare("SELECT count(*) AS count FROM sessions").get() as { count: number };
  const sources = getDb().prepare("SELECT sessions.source, count(DISTINCT sessions.session_id) AS sessions, count(turns.turn_id) AS turns FROM sessions LEFT JOIN turns ON turns.session_id = sessions.session_id GROUP BY sessions.source ORDER BY sessions.source").all() as HistoryStats["sources"];
  return { sessions: sessionCount.count, turns: summary.turns, oldestTs: summary.oldestTs, newestTs: summary.newestTs, sources };
}
/** Refresh an ordinary live turn; remove it when any package tool has been called. */
export function upsertTurn(row: TurnRow): void {
  _writeTurn(row, `INSERT INTO turns (turn_id, session_id, turn_index, ts, user_text, reply_text, tool_names, user_message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(turn_id) DO UPDATE SET turn_index = excluded.turn_index, ts = excluded.ts,
      user_text = excluded.user_text, reply_text = excluded.reply_text, tool_names = excluded.tool_names`);
}

export function insertTurn(row: TurnRow): boolean {
  return _writeTurn(row, "INSERT OR IGNORE INTO turns (turn_id, session_id, turn_index, ts, user_text, reply_text, tool_names, user_message_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)") === 1;
}

/** Share the exclusion rule across incremental writes; SQLite triggers also protect direct and older writes. */
function _writeTurn(row: TurnRow, sql: string): number {
  const db = getDb();
  if (isMemoryToolTurn(row.tool_names)) {
    db.prepare("DELETE FROM turns WHERE turn_id = ?").run(row.turn_id);
    return 0;
  }
  return Number(db.prepare(sql).run(row.turn_id, row.session_id, row.turn_index, row.ts, row.user_text, row.reply_text, row.tool_names, row.user_message_id).changes);
}
