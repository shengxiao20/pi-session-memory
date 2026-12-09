import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JevFilterResult } from "../../src/relevance/jev-filter.ts";
import type { RecallTurnResult } from "../../src/contracts/domain/history.ts";
import type { RecallWorkflowProgress } from "../../src/recall/recall-workflow.ts";

const home = mkdtempSync(join(tmpdir(), "pi-recall-workflow-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "memory.db");
const configDir = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configDir, { recursive: true });
writeFileSync(join(configDir, "config.json"), JSON.stringify({ recallLimit: 2 }));

const { getDb, getSession, insertTurn, upsertSession } = await import("../../src/history/storage/db.ts");
const { recallTurns } = await import("../../src/recall/retriever.ts");
const { recallProjectMemory } = await import("../../src/recall/project-retriever.ts");
const { recallSequentially } = await import("../../src/recall/recall-workflow.ts");
const options = { entities: ["target app", "needle"], question: "What did we decide about the target app needle?" };

function addSession(session_id: string, source: "pi", cwd: string): void {
  upsertSession({ session_id, source, cwd, started_at: 1, model_id: null, jsonl_path: join(home, `${source}.jsonl`) });
}
function addTurn(session_id: string, id: string, ts: number, text: string): string {
  const turn_id = `${session_id}:${id}`;
  insertTurn({ turn_id, session_id, turn_index: ts, ts, user_text: text, reply_text: "original answer", tool_names: null, user_message_id: id });
  return turn_id;
}
function reviewResult(candidates: RecallTurnResult[], retained = candidates, status: "disabled" | "filtered" = "disabled"): JevFilterResult {
  const retainedIds = new Set(retained.map((turn) => turn.turn_id));
  const filteredOut = candidates.filter((turn) => !retainedIds.has(turn.turn_id)).map((turn) => ({ turn, noul: 0.1 }));
  return {
    results: retained, filteredOut,
    stats: { status, model: "nimble", contextWindow: 2_050, reviewed: candidates.length, retained: retained.length, filtered: filteredOut.length, truncated: 0 },
  };
}
function ids(turns: RecallTurnResult[]): string[] { return turns.map((turn) => turn.turn_id); }
const keepAll = async (_question: string, turns: RecallTurnResult[]) => reviewResult(turns);

try {
  addSession("pi:target", "pi", "C:\\work\\target-app\\");
  addSession("pi:other", "pi", "/work/other-project");
  const otherId = addTurn("pi:other", "global", 200, "needle");
  const sharedId = addTurn("pi:target", "shared", 100, "needle identical transcript");
  const uniqueId = addTurn("pi:target", "unique", 90, "needle identical transcript");
  const belowLimitId = addTurn("pi:target", "below-limit", 80, "needle older candidate");
  const storedBefore = getSession("pi:target");
  const globalCandidates = recallTurns(options);
  const projectCandidates = recallProjectMemory(options);
  assert.deepEqual(ids(globalCandidates), [otherId, sharedId]);
  assert.deepEqual(ids(projectCandidates.results), [sharedId, uniqueId]);

  const inputs: RecallTurnResult[][] = [];
  const progress: RecallWorkflowProgress[] = [];
  const partialOverlap = await recallSequentially(options, async (question, turns, update) => {
    assert.equal(question, options.question, "both stages must receive the complete identical question");
    inputs.push(turns);
    update("reviewing candidates");
    return reviewResult(turns);
  }, (update) => progress.push(update));
  assert.deepEqual(inputs, [globalCandidates, projectCandidates.results], "each existing search must keep its exact candidate ordering and limit");
  assert.deepEqual(partialOverlap.global.results, globalCandidates);
  assert.deepEqual(ids(partialOverlap.project.results), [uniqueId], "deduplicate exact IDs, not identical text with a different ID");
  assert.equal(partialOverlap.project.duplicatesRemoved, 1);
  assert.equal(partialOverlap.project.stats.retained, 2, "Jev statistics must remain pre-deduplication statistics");
  assert.ok(!ids(partialOverlap.project.results).includes(belowLimitId), "deduplication must not refill from below the SQL limit");
  assert.deepEqual(partialOverlap.project.sessions, projectCandidates.sessions);
  assert.deepEqual(progress.map((update) => update.stage), ["global", "global", "project", "project"]);

  let reviews = 0;
  const rejectedGlobally = await recallSequentially(options, async (_question, turns) => {
    reviews++;
    return reviews === 1 ? reviewResult(turns, turns.filter((turn) => turn.turn_id !== sharedId), "filtered") : reviewResult(turns, turns, "filtered");
  }, () => {});
  assert.deepEqual(ids(rejectedGlobally.global.results), [otherId]);
  assert.deepEqual(ids(rejectedGlobally.project.results), [sharedId, uniqueId], "exclude only global final results, not global candidates or Jev rejections");
  assert.equal(rejectedGlobally.project.duplicatesRemoved, 0);
  assert.deepEqual(ids(rejectedGlobally.global.filteredOut.map((entry) => entry.turn)), [sharedId]);

  reviews = 0;
  const rejectedInProject = await recallSequentially(options, async (_question, turns) => {
    reviews++;
    return reviews === 2 ? reviewResult(turns, turns.filter((turn) => turn.turn_id !== sharedId), "filtered") : reviewResult(turns);
  }, () => {});
  assert.deepEqual(ids(rejectedInProject.project.results), [uniqueId]);
  assert.equal(rejectedInProject.project.duplicatesRemoved, 0, "deduplication must happen after project Jev filtering");
  assert.deepEqual(ids(rejectedInProject.project.filteredOut.map((entry) => entry.turn)), [sharedId], "existing Jev audit evidence must not be changed");
  assert.deepEqual(getSession("pi:target"), storedBefore, "workflow must not alter indexed originals");

  const noProject = await recallSequentially({ ...options, entities: ["missing directory", "needle"] }, keepAll, () => {});
  assert.deepEqual(ids(noProject.global.results), [otherId, sharedId], "global search must remain unconditional when no project matches");
  assert.deepEqual(noProject.project.results, []);
  assert.equal(noProject.project.duplicatesRemoved, 0);
  const emptyInputs: RecallTurnResult[][] = [];
  const empty = await recallSequentially({ ...options, entities: ["target app", "absent topic"] }, async (_question, turns) => {
    emptyInputs.push(turns);
    return reviewResult(turns);
  }, () => {});
  assert.deepEqual(emptyInputs, [[], []], "both stages run even when global candidates are empty");
  assert.deepEqual(empty.project.results, []);
  assert.deepEqual(empty.project.sessions, [], "keep the previous tool's session-output behavior when no turns survive");

  let releaseGlobal!: () => void;
  const gate = new Promise<void>((resolve) => { releaseGlobal = resolve; });
  const orderedInputs: RecallTurnResult[][] = [];
  const orderedProgress: RecallWorkflowProgress[] = [];
  const pending = recallSequentially(options, async (_question, turns) => {
    orderedInputs.push(turns);
    if (orderedInputs.length === 1) await gate;
    return reviewResult(turns);
  }, (update) => orderedProgress.push(update));
  await Promise.resolve();
  assert.equal(orderedInputs.length, 1, "project review must not start while global review is pending");
  assert.deepEqual(orderedProgress.map((update) => update.stage), ["global"]);
  const insertedAfterGlobalSearch = addTurn("pi:target", "inserted", 95, "needle identical transcript");
  releaseGlobal();
  const ordered = await pending;
  assert.deepEqual(ids(orderedInputs[1]!), [sharedId, insertedAfterGlobalSearch], "project retrieval itself must start only after global review completes");
  assert.deepEqual(ids(ordered.global.results), [otherId, sharedId]);
  assert.deepEqual(ids(ordered.project.results), [insertedAfterGlobalSearch]);

  getDb().prepare("DELETE FROM turns WHERE turn_id = ?").run(otherId);
  const allDuplicates = await recallSequentially(options, keepAll, () => {});
  assert.equal(allDuplicates.project.duplicatesRemoved, 2);
  assert.deepEqual(allDuplicates.project.results, []);
  assert.deepEqual(allDuplicates.project.sessions, [], "fully duplicate sessions must not remain in project final details");
  assert.equal(allDuplicates.project.stats.retained, 2);

  reviews = 0;
  await assert.rejects(recallSequentially(options, async () => {
    reviews++;
    throw new Error("global stage failed");
  }, () => {}));
  assert.equal(reviews, 1, "a failed global stage must not start a project stage");
  reviews = 0;
  await assert.rejects(recallSequentially(options, async (_question, turns) => {
    reviews++;
    if (reviews === 2) throw new Error("project stage failed");
    return reviewResult(turns);
  }, () => {}));
  assert.equal(reviews, 2, "project errors must propagate rather than silently return global-only success");

  // Date-window filtering across global and project stages, plus date-only recall without entities.
  const dayOneMorning = new Date(2026, 11, 7, 9, 0, 0, 0).getTime();
  const dayTwoAfternoon = new Date(2026, 11, 8, 15, 0, 0, 0).getTime();
  const dayTwoEvening = new Date(2026, 11, 8, 20, 0, 0, 0).getTime();
  const dayOneTurn = addTurn("pi:target", "day-one", dayOneMorning, "needle calendar check");
  const dayTwoProjectTurn = addTurn("pi:target", "day-two-project", dayTwoAfternoon, "needle calendar check");
  const dayTwoOtherTurn = addTurn("pi:other", "day-two-other", dayTwoEvening, "unrelated topic from day two");

  const entityDateWindow = await recallSequentially(
    {
      entities: ["target app", "calendar check"],
      from_date: "2026-12-08",
      to_date: "2026-12-08",
      question: "What calendar check ran on Dec 8?",
    },
    keepAll,
    () => {},
  );
  assert.equal(entityDateWindow.dateWindow.fromDate, "2026-12-08");
  assert.equal(entityDateWindow.dateWindow.toDate, "2026-12-08");
  assert.deepEqual(ids(entityDateWindow.global.results), [dayTwoProjectTurn]);
  assert.ok(!ids(entityDateWindow.global.results).includes(dayOneTurn));
  assert.deepEqual(ids(entityDateWindow.project.results), []);

  let dateOnlyReviews = 0;
  const dateOnly = await recallSequentially(
    {
      from_date: "2026-12-08",
      to_date: "2026-12-08",
      question: "What did we talk about on Dec 8?",
    },
    async (_question, turns) => {
      dateOnlyReviews++;
      return reviewResult(turns);
    },
    () => {},
  );
  assert.equal(dateOnlyReviews, 1, "date-only recall skips project discovery and reviews only the global stage");
  assert.deepEqual(ids(dateOnly.global.results), [dayTwoOtherTurn, dayTwoProjectTurn]);
  assert.deepEqual(dateOnly.project.results, []);
  assert.deepEqual(dateOnly.project.sessions, []);
} finally {
  getDb().close();
  rmSync(home, { recursive: true, force: true });
}
console.log("recall-workflow.test.ts: passed");
