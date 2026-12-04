import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { SessionEntry, ExtensionContext } from "@earendil-works/pi-coding-agent";

const home = mkdtempSync(join(tmpdir(), "pi-history-turns-"));
process.env.HOME = process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "history.db");
const { getDb, getSession, getSourceFile } = await import("../../src/history/storage/db.ts");
const { syncChangedHistory, backfillAll } = await import("../../src/history/import/backfill.ts");
const { buildPiTurns } = await import("../../src/history/import/pi-turns.ts");
const { writeTurn } = await import("../../src/history/import/writer.ts");
const timestamp = "2026-06-06T12:00:00Z";
const header = { type: "session", version: 3, id: "tree", timestamp, cwd: "/work/tree" };
const message = (id: string, parentId: string | null, role: string, text: string, extra: unknown[] = []): SessionEntry => ({
  type: "message", id, parentId, timestamp,
  message: { role, timestamp: 1, content: [...(text ? [{ type: "text", text }] : []), ...extra] },
}) as SessionEntry;
const tool = (name: string) => ({ type: "toolCall", id: name, name, arguments: {} });
const save = (path: string, records: unknown[]) => writeFileSync(path, records.map((record) => JSON.stringify(record)).join("\n") + "\n");

try {
  const piRoot = join(home, ".pi", "agent", "sessions");
  mkdirSync(piRoot, { recursive: true });
  const path = join(piRoot, "tree.jsonl");
  const entries: SessionEntry[] = [
    message("u1", null, "user", "Question A"),
    message("a1", "u1", "assistant", "Answer A", [tool("read")]),
    message("u2", "a1", "user", "Question B"),
    message("a2", "u2", "assistant", "Answer B"),
    { type: "custom", id: "metadata", parentId: "u1", timestamp, customType: "test", data: {} },
    message("a1b", "metadata", "assistant", "Alternate answer A", [tool("bash")]),
    message("u3", "a1b", "user", "Interrupted request"),
    message("u4", "u3", "user", "Next request"),
    message("a4", "u4", "assistant", "Next answer"),
    message("u5", null, "user", "Tools only"),
    message("a5", "u5", "assistant", "", [tool("write"), tool("write")]),
    message("image", "a5", "user", "", [{ type: "image", data: "test", mimeType: "image/png" }]),
    message("image-reply", "image", "assistant", "Not evidence for Tools only", [tool("image-tool")]),
    message("u6", "image-reply", "user", "Last interrupted request"),
  ];
  save(path, [header, ...entries]);
  assert.deepEqual(syncChangedHistory().issues, []);
  const stored = getSession("pi:tree");
  assert.deepEqual(stored.turns.map((turn) => [turn.user_message_id, turn.turn_index, turn.reply_text]), [
    ["u1", 0, "Answer A\nAlternate answer A"], ["u2", 1, "Answer B"],
    ["u3", 2, ""], ["u4", 3, "Next answer"], ["u5", 4, ""], ["u6", 6, ""],
  ], "branch replies belong to their closest user ancestor; incomplete turns retain their positions");
  assert.equal(stored.turns[0].tool_names, '["read","bash"]');
  assert.equal(stored.turns[4].tool_names, '["write"]', "tool-only replies survive and names are deduplicated");
  assert.deepEqual(getSession("pi:tree", 2, 3).turns.map((turn) => turn.user_message_id), ["u3", "u4"]);
  assert.equal(syncChangedHistory().skippedFiles, 1);
  assert.deepEqual(buildPiTurns("pi:tree", entries), stored.turns.map((turn) => ({ ...turn })));

  // The real-time writer must use full-history positions and refresh, not ignore, existing turns.
  let branch = entries.slice(0, 2);
  const ctx = { sessionManager: {
    getSessionId: () => "tree", getBranch: () => branch, getEntries: () => entries,
    getHeader: () => header, getCwd: () => header.cwd, getSessionFile: () => path,
  } } as unknown as ExtensionContext;
  writeTurn(ctx);
  assert.deepEqual(getSession("pi:tree"), stored, "live writing from an old branch must not erase alternate replies");
  entries.push(message("a1c", "a1b", "assistant", "Final additional answer", [tool("edit")]));
  branch = [entries[0], entries[5], entries.at(-1)!];
  writeTurn(ctx);
  const updated = getSession("pi:tree").turns[0];
  assert.equal(updated.reply_text, "Answer A\nAlternate answer A\nFinal additional answer");
  assert.equal(updated.tool_names, '["read","bash","edit"]');
  writeTurn(ctx);
  assert.deepEqual(getSession("pi:tree").turns[0], updated, "repeated settled events cannot duplicate text");
  branch = [entries[0], entries[5], entries[6], entries[7], entries[8]];
  writeTurn(ctx);
  assert.equal(getSession("pi:tree").turns[3].turn_index, 3, "active branch position is not the persisted global position");
  save(path, [header, ...entries]);
  const beforeSync = getSession("pi:tree");
  assert.deepEqual(syncChangedHistory().issues, []);
  assert.deepEqual(getSession("pi:tree"), beforeSync, "reimport preserves live incomplete turns, replies, tools, and indices");

  // Parser version changes must invalidate both metadata and content-hash skips.
  getDb().exec("UPDATE source_files SET parser_version = '' WHERE source = 'pi'; DELETE FROM turns WHERE user_message_id = 'u3'");
  assert.equal(syncChangedHistory().pi, 1);
  assert.deepEqual(getSession("pi:tree"), beforeSync);
  const sourceBeforeError = getSourceFile(path);
  save(path, [header, message("orphan", "missing-parent", "assistant", "must not overwrite")]);
  assert.ok(syncChangedHistory().issues[0].error);
  assert.deepEqual(getSession("pi:tree"), beforeSync);
  assert.deepEqual(getSourceFile(path), sourceBeforeError, "invalid tree leaves the prior index and parser metadata intact");
  assert.throws(() => buildPiTurns("pi:tree", [entries[0], entries[0]]));
  save(path, [header, ...entries]);

  assert.deepEqual(backfillAll().issues, []);
  const beforeMove = getSession("pi:tree");
  const oldSource = getSourceFile(path);
  const relocated = join(piRoot, "relocated.jsonl");
  renameSync(path, relocated);
  getDb().exec("CREATE TRIGGER fail_move BEFORE INSERT ON turns BEGIN SELECT RAISE(ABORT, 'injected move failure'); END");
  assert.match(backfillAll().issues[0]!.error, /injected move failure/);
  assert.deepEqual(getSession("pi:tree"), beforeMove, "failed migration preserves the old session and turns");
  assert.deepEqual(getSourceFile(path), oldSource, "failed migration preserves the old source metadata");
  assert.equal(getSourceFile(relocated), undefined);
  getDb().exec("DROP TRIGGER fail_move");

  assert.deepEqual(backfillAll().issues, []);
  const moved = getSession("pi:tree");
  assert.equal(moved.session.jsonl_path, relocated);
  assert.deepEqual(moved.turns, beforeMove.turns);
  assert.equal(getSourceFile(path), undefined);
  assert.ok(getSourceFile(relocated));
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  assert.equal(SessionManager.open(moved.session.jsonl_path).getSessionId(), "tree", "the recorded path can reopen the historical session");

  const duplicate = join(piRoot, "duplicate.jsonl");
  save(duplicate, [header, message("conflict", null, "user", "Conflicting history")]);
  assert.match(backfillAll().issues[0]!.error, /UNIQUE constraint failed: sessions.session_id/);
  assert.deepEqual(getSession("pi:tree"), moved, "a second existing file cannot take over the same session ID");
  assert.equal(getSourceFile(duplicate), undefined);
  rmSync(duplicate);

  const incremental = join(piRoot, "incremental.jsonl");
  renameSync(relocated, incremental);
  assert.deepEqual(syncChangedHistory().issues, []);
  assert.equal(getSession("pi:tree").session.jsonl_path, incremental);
  assert.deepEqual(getSession("pi:tree").turns, beforeMove.turns);
  assert.equal(getSourceFile(relocated), undefined);
  assert.equal(syncChangedHistory().skippedFiles, 1);
  console.log("history-turns.test.ts: branch ownership, live refresh, incomplete turns, stable indices, parser upgrade, atomic path migration and ID conflicts passed");
} finally {
  getDb().close();
  rmSync(home, { recursive: true, force: true });
}
