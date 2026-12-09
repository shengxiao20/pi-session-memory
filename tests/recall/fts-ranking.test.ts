import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateRecallQuery } from "../../src/recall/recall-query.ts";

const home = mkdtempSync(join(tmpdir(), "pi-fts-ranking-"));
const databasePath = join(home, "memory.db");
process.env.HOME = process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = databasePath;
const configDirectory = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configDirectory, { recursive: true });
writeFileSync(join(configDirectory, "config.json"), JSON.stringify({ recallLimit: 50 }));

const legacy = new DatabaseSync(databasePath);
legacy.exec(`
  CREATE TABLE sessions (
    session_id TEXT PRIMARY KEY, source TEXT NOT NULL DEFAULT 'pi', cwd TEXT NOT NULL,
    started_at INTEGER NOT NULL, model_id TEXT, jsonl_path TEXT NOT NULL
  );
  CREATE TABLE turns (
    turn_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(session_id),
    turn_index INTEGER NOT NULL, ts INTEGER NOT NULL, user_text TEXT NOT NULL,
    reply_text TEXT NOT NULL, tool_names TEXT, user_message_id TEXT
  );
  CREATE TABLE source_files (
    jsonl_path TEXT PRIMARY KEY, source TEXT NOT NULL, size INTEGER NOT NULL,
    mtime_ms REAL NOT NULL, sha256 TEXT NOT NULL, parser_version TEXT NOT NULL DEFAULT ''
  );
  INSERT INTO sessions VALUES
    ('pi:legacy', 'pi', '/work/legacy', 1, NULL, '/legacy.jsonl'),
    ('claude:s1', 'claude', '/work/claude-app', 2, 'claude-sonnet', '/claude.jsonl'),
    ('codex:s1', 'codex', '/work/codex-app', 3, 'gpt-5-codex', '/codex.jsonl'),
    ('unknown:s1', 'unknown', '/work/unknown', 4, NULL, '/unknown.jsonl');
  INSERT INTO turns VALUES
    ('pi:legacy:old', 'pi:legacy', 0, 1, 'migrationtoken from before the FTS index', '', NULL, 'legacy-message'),
    ('claude:s1:0', 'claude:s1', 0, 2, 'claudemigrationtoken preserved across open', '', NULL, 'c0'),
    ('codex:s1:0', 'codex:s1', 0, 3, 'codexmigrationtoken preserved across open', '', NULL, 'x0'),
    ('unknown:s1:0', 'unknown:s1', 0, 4, 'unknownmigrationtoken purged', '', NULL, 'u0');
`);
legacy.close();

const { getDb, upsertSession, insertTurn } = await import("../../src/history/storage/db.ts");
const { recallTurns } = await import("../../src/recall/retriever.ts");
const source = "pi" as const;
const sessionId = "pi:entity-ranking";
upsertSession({
  session_id: sessionId,
  source,
  cwd: "/work/entity-ranking",
  started_at: 2,
  model_id: null,
  jsonl_path: join(home, "entity-ranking.jsonl"),
});
let turnIndex = 0;
function add(id: string, userText: string, replyText = "", ts = turnIndex + 10): void {
  insertTurn({
    turn_id: `${sessionId}:${id}`,
    session_id: sessionId,
    turn_index: turnIndex++,
    ts,
    user_text: userText,
    reply_text: replyText,
    user_message_id: id,
    tool_names: null,
  });
}
function ids(turns: ReturnType<typeof recallTurns>): string[] {
  return turns.map((turn) => turn.turn_id);
}

try {
  const fixedNow = new Date(2026, 11, 9, 15, 30, 0, 0);
  const yesterdayQuery = validateRecallQuery(
    { from_date: "yesterday", to_date: "yesterday", question: "What did we discuss yesterday?" },
    fixedNow,
  );
  assert.deepEqual(yesterdayQuery.entities, []);
  assert.equal(yesterdayQuery.fromDate, "2026-12-08");
  assert.equal(yesterdayQuery.toDate, "2026-12-08");
  assert.equal(yesterdayQuery.fromTs, new Date(2026, 11, 8, 0, 0, 0, 0).getTime());
  assert.equal(yesterdayQuery.toTs, new Date(2026, 11, 8, 23, 59, 59, 999).getTime());

  const relativeDays = validateRecallQuery(
    { entities: ["LangGraph"], from_date: "-7d", to_date: "today", question: "Recent LangGraph work" },
    fixedNow,
  );
  assert.equal(relativeDays.fromDate, "2026-12-02");
  assert.equal(relativeDays.toDate, "2026-12-09");
  assert.equal(
    validateRecallQuery({ from_date: "-2w", question: "Two weeks" }, fixedNow).fromDate,
    "2026-11-25",
  );
  assert.equal(
    validateRecallQuery({ from_date: "2026-12-01", to_date: "2026-12-08", question: "Range" }, fixedNow).fromTs,
    new Date(2026, 11, 1, 0, 0, 0, 0).getTime(),
  );

  assert.throws(() => validateRecallQuery({ question: "Missing scope" }, fixedNow));
  assert.throws(() => validateRecallQuery({ entities: [], question: "Empty entities without date" }, fixedNow));
  assert.throws(() => validateRecallQuery({ from_date: "2026-12-09", to_date: "2026-12-08", question: "Inverted range" }, fixedNow));
  for (const invalidDate of ["2026-02-30", "2026-12-08T14:00", "2026-12-08T00:00:00Z", "-24h", "-0d", "1796688000000", "last week"]) {
    assert.throws(
      () => validateRecallQuery({ from_date: invalidDate, question: "Invalid date" }, fixedNow),
      `must reject invalid date input: ${invalidDate}`,
    );
  }

  validateRecallQuery({ entities: ["LangGraph", "Payroll rule"], question: "Find the LangGraph rule flow." });
  assert.throws(() => validateRecallQuery({ entities: [], question: "Find a result." }));
  assert.throws(() => validateRecallQuery({ entities: ["  "], question: "Find a result." }));
  assert.throws(
    () => validateRecallQuery({ entities: ["?!", "LangGraph"], question: "Find a result." }),
    /core phrase/,
  );
  assert.deepEqual(
    ids(recallTurns({ entities: ["migrationtoken"] })),
    ["pi:legacy:old"],
    "opening an existing database rebuilds the FTS index from stored turns",
  );
  assert.deepEqual(
    ids(recallTurns({ entities: ["claudemigrationtoken"] })),
    ["claude:s1:0"],
    "claude sessions survive database migration and are searchable via FTS",
  );
  assert.deepEqual(
    ids(recallTurns({ entities: ["codexmigrationtoken"] })),
    ["codex:s1:0"],
    "codex sessions survive database migration and are searchable via FTS",
  );
  assert.deepEqual(
    ids(recallTurns({ entities: ["unknownmigrationtoken"] })),
    [],
    "unsupported session sources remain excluded by migration",
  );

  add("coverage-full", "LangGraph payroll rule parallel branches", "", 10);
  add("coverage-partial-newer", "LangGraph payroll rule", "", 100);
  add("coverage-reply", "Question without the subject.", "LangGraph payroll rule", 80);
  add("core-only-newer", "LangGraph", "", 200);
  add("core-only-older", "LangGraph", "", 190);
  add("secondary-full-newest", "Payroll rule parallel branches", "", 300);
  add("secondary-partial", "Payroll rule detail", "", 400);
  add("token-only-newest", "Payroll setup with a branch detail", "", 500);

  const ranked = recallTurns({ entities: ["LangGraph", "payroll rule", "parallel branches"] });
  assert.deepEqual(
    ids(ranked),
    [
      `${sessionId}:coverage-full`,
      `${sessionId}:coverage-partial-newer`,
      `${sessionId}:coverage-reply`,
      `${sessionId}:core-only-newer`,
      `${sessionId}:core-only-older`,
      `${sessionId}:secondary-full-newest`,
      `${sessionId}:secondary-partial`,
      `${sessionId}:token-only-newest`,
    ],
    "the first entity ranks above secondary-only matches, phrase coverage ranks within core matches, and recency breaks ties",
  );
  assert.deepEqual(
    ranked.map((turn) => turn.score),
    [7, 6, 6, 5, 5, 2, 1, 0],
  );
  assert.deepEqual(
    ids(recallTurns({ entities: ["LangGraph"], fromTs: 100, toTs: 190 })),
    [`${sessionId}:core-only-older`, `${sessionId}:coverage-partial-newer`],
    "fromTs and toTs apply inclusive timestamp bounds to candidate turns",
  );
  const dateOnlyTurns = recallTurns({ fromTs: 100, toTs: 300 });
  assert.deepEqual(
    ids(dateOnlyTurns),
    [
      `${sessionId}:secondary-full-newest`,
      `${sessionId}:core-only-newer`,
      `${sessionId}:core-only-older`,
      `${sessionId}:coverage-partial-newer`,
    ],
    "date-only recall returns all turns in the inclusive window ordered by recency",
  );
  assert.deepEqual(dateOnlyTurns.map((turn) => turn.score), [0, 0, 0, 0]);
  assert.deepEqual(recallTurns({}), [], "omitting both entities and timestamps returns no turns");

  add("unicode", "CAFÉ and LangGraph", "", 600);
  assert.equal(
    recallTurns({ entities: ["café"] })[0]!.turn_id,
    `${sessionId}:unicode`,
    "literal phrase scoring is case-insensitive for Unicode text",
  );
  assert.deepEqual(recallTurns({ entities: ["?!"] }), [], "punctuation-only phrases have no indexed terms");
  assert.throws(
    () => recallTurns({ entities: ["?!", "LangGraph"] }),
    /core phrase/,
  );

  add("sync", "beforeupdate");
  assert.equal(recallTurns({ entities: ["beforeupdate"] }).length, 1);
  getDb().prepare("UPDATE turns SET user_text = ?, reply_text = ? WHERE turn_id = ?")
    .run("afterupdate", "replyupdate", `${sessionId}:sync`);
  assert.deepEqual(recallTurns({ entities: ["beforeupdate"] }), []);
  assert.equal(recallTurns({ entities: ["afterupdate"] })[0]!.turn_id, `${sessionId}:sync`);
  assert.equal(recallTurns({ entities: ["replyupdate"] })[0]!.turn_id, `${sessionId}:sync`);
  getDb().prepare("DELETE FROM turns WHERE turn_id = ?").run(`${sessionId}:sync`);
  assert.deepEqual(recallTurns({ entities: ["afterupdate"] }), []);
  assert.deepEqual(recallTurns({ entities: ["replyupdate"] }), []);

  getDb().exec("DROP TABLE turns_fts");
  assert.throws(
    () => recallTurns({ entities: ["LangGraph"] }),
    "FTS query failures surface instead of falling back to another search method",
  );
  console.log("fts-ranking.test.ts: FTS candidate retrieval, core/entity ranking, index sync, and error propagation passed");
} finally {
  getDb().close();
  rmSync(home, { recursive: true, force: true });
}
