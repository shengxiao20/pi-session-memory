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
  INSERT INTO sessions VALUES ('pi:legacy', 'pi', '/work/legacy', 1, NULL, '/legacy.jsonl');
  INSERT INTO turns VALUES (
    'pi:legacy:old', 'pi:legacy', 0, 1, 'migrationtoken from before the FTS index', '', NULL, 'legacy-message'
  );
`);
legacy.close();

const { getDb, upsertSession, insertTurn } = await import("../../src/history/storage/db.ts");
const { recallTurns } = await import("../../src/recall/retriever.ts");
const source = "pi" as const;
const sessionId = "pi:bm25";
upsertSession({
  session_id: sessionId,
  source,
  cwd: "/work/fts-ranking",
  started_at: 2,
  model_id: null,
  jsonl_path: join(home, "bm25.jsonl"),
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

try {
  validateRecallQuery({ entities: ["BM25"], question: "Find BM25 behavior." });
  assert.throws(() => validateRecallQuery({ entities: [], question: "Find a result." }));
  assert.throws(() => validateRecallQuery({ entities: ["  "], question: "Find a result." }));
  assert.deepEqual(
    recallTurns({ entities: ["migrationtoken"] }).map((turn) => turn.turn_id),
    ["pi:legacy:old"],
    "opening an existing database rebuilds the FTS index from stored turns",
  );

  add("tf-high", "cobalt cobalt alder alder alder alder", "", 10);
  add("tf-low", "cobalt alder alder alder alder alder", "", 20);
  add("noise-1", "birch birch birch birch birch birch");
  add("noise-2", "cedar cedar cedar cedar cedar cedar");
  add("noise-3", "maple maple maple maple maple maple");
  add("length-short", "amber", "", 30);
  add("length-long", `amber ${Array.from({ length: 60 }, () => "birch").join(" ")}`, "", 40);
  for (let index = 0; index < 5; index++) {
    add(`common-${index}`, "moss slate slate slate");
  }
  add("rare", "quartz slate slate slate");
  add("reply-only", "Question without the term.", "cerulean appears in the reply.");
  add("unicode", "CAFÉ appears in this turn.");

  const termFrequency = recallTurns(["COBALT"]);
  assert.deepEqual(
    termFrequency.map((turn) => turn.turn_id),
    [`${sessionId}:tf-high`, `${sessionId}:tf-low`],
    "higher term frequency ranks first even when the lower-frequency turn is newer",
  );
  assert.ok(termFrequency[0]!.score > termFrequency[1]!.score);

  const lengthRanked = recallTurns({ entities: ["amber"] });
  assert.deepEqual(
    lengthRanked.map((turn) => turn.turn_id),
    [`${sessionId}:length-short`, `${sessionId}:length-long`],
    "length normalization ranks the shorter equal-frequency turn first",
  );
  assert.ok(lengthRanked[0]!.score > lengthRanked[1]!.score);

  const documentFrequency = recallTurns({ entities: ["quartz", "moss"] });
  assert.equal(documentFrequency[0]!.turn_id, `${sessionId}:rare`);
  assert.ok(
    documentFrequency[0]!.score > documentFrequency[1]!.score,
    "the rare query term carries more weight than the common query term",
  );
  assert.equal(recallTurns({ entities: ["cerulean"] })[0]!.turn_id, `${sessionId}:reply-only`);
  assert.equal(recallTurns({ entities: ["café"] })[0]!.turn_id, `${sessionId}:unicode`);
  assert.deepEqual(recallTurns({ entities: ["?!"] }), [], "punctuation-only phrases have no indexed terms");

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
    () => recallTurns({ entities: ["cobalt"] }),
    "FTS query failures surface instead of falling back to literal search",
  );
  console.log("fts-ranking.test.ts: FTS migration, BM25 ranking, indexed fields, trigger sync, and error propagation passed");
} finally {
  getDb().close();
  rmSync(home, { recursive: true, force: true });
}
