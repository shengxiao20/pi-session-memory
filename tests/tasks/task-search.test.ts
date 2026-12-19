import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createEmptyTaskBoard,
  createTask,
  updateTask,
} from "../../src/tasks/task-state.ts";
import { CrossSessionTaskSearch } from "../../src/tasks/task-search.ts";
import { TASK_SNAPSHOT_KIND } from "../../src/tasks/task-types.ts";

const root = await mkdtemp(join(tmpdir(), "task-search-"));
const file = join(root, "first.jsonl");
const second = join(root, "nested", "second.jsonl");
const bad = join(root, "broken.jsonl");
const time = "2026-01-01T00:00:00Z";
const header = (id: string) => ({
  type: "session",
  id,
  cwd: "/work",
  version: 3,
  timestamp: time,
});
const snap = (id: string, parentId: string | null, state: unknown) => ({
  type: "custom",
  id,
  parentId,
  customType: TASK_SNAPSHOT_KIND,
  data: state,
});
const message = (id: string, parentId: string | null) => ({
  type: "message",
  id,
  parentId,
  message: { role: "user", content: "hello" },
});
const lines = (entries: unknown[]) =>
  entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
try {
  await mkdir(join(root, "nested"));
  let board = createTask(
    createEmptyTaskBoard(),
    {
      title: "Alpha",
      description: "Payroll project",
      progress: "initial",
      facts: [{ key: "owner", value: "Ada", source: "doc" }],
      references: ["plan.md"],
    },
    time,
  ).state;
  const left = updateTask(
    board,
    { taskId: "T-1", progress: "left branch" },
    "2026-01-02T00:00:00Z",
  ).state;
  const right = updateTask(
    board,
    { taskId: "T-1", progress: "right branch" },
    "2026-01-03T00:00:00Z",
  ).state;
  const data = lines([
    header("session-one"),
    snap("base", null, board),
    snap("left", "base", left),
    message("left-leaf", "left"),
    snap("right", "base", right),
    message("right-leaf", "right"),
  ]);
  await writeFile(file, data);
  const legacy = {
    nextId: 2,
    activeTaskId: "T-1",
    tasks: [
      {
        id: "T-1",
        subject: "Legacy payroll",
        description: "Historic",
        status: "paused",
        blocks: [],
        blockedBy: [],
        constraints: [],
        artifacts: ["old.md"],
        facts: [],
        progressSummary: "old progress",
        createdAt: time,
        updatedAt: time,
      },
    ],
  };
  await writeFile(
    second,
    lines([
      header("session-two"),
      {
        type: "message",
        id: "old",
        parentId: null,
        message: {
          role: "toolResult",
          details: { kind: TASK_SNAPSHOT_KIND, state: legacy },
        },
      },
    ]),
  );
  await writeFile(
    bad,
    `{"type":"session","id":"broken"}\n${TASK_SNAPSHOT_KIND}\n`,
  );
  const search = new CrossSessionTaskSearch(() => [root]);
  const result = await search.search(["payroll"], 10);
  assert.equal(result.total, 3);
  assert.equal(result.scannedFiles, 3);
  assert.equal(result.issues.length, 1);
  assert.deepEqual(
    new Set(result.hits.map((x) => x.task.progress)),
    new Set(["left branch", "right branch", "old progress"]),
  );
  assert.equal((await search.search(["Ada", "plan.md"])).total, 2);
  const legacyHit = result.hits.find(
    (x) => x.source.sessionId === "session-two",
  )!;
  assert.equal(legacyHit.task.legacyStatus?.needsReview, true);
  assert.equal(legacyHit.task.status, "pending");
  const leftHit = result.hits.find((x) => x.source.snapshotEntryId === "left")!;
  assert.equal(
    (await search.get(leftHit.source.sourceId)).task.progress,
    "left branch",
  );
  assert.equal(await readFile(file, "utf8"), data);
  // A later snapshot does not invalidate a previously returned immutable locator.
  board = updateTask(
    left,
    { taskId: "T-1", progress: "new left" },
    "2026-01-04T00:00:00Z",
  ).state;
  await writeFile(file, data + lines([snap("left-new", "left-leaf", board)]));
  assert.equal(
    (await search.get(leftHit.source.sourceId)).task.progress,
    "left branch",
  );
  assert.deepEqual(
    new Set(
      (await search.search(["payroll"])).hits.map((x) => x.task.progress),
    ),
    new Set(["new left", "right branch", "old progress"]),
  );
  assert.equal((await search.search(["payroll"], 1, 1)).hits.length, 1);
  await assert.rejects(search.get("garbage"), /Invalid task source ID/);
  await assert.rejects(search.search([" "]), /non-empty/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(search.search(["payroll"], 10, 0, controller.signal));
  const outside = join(tmpdir(), "not-discoverable.jsonl");
  const forged = Buffer.from(
    JSON.stringify([outside, "session", "x", "T-1", "0".repeat(64)]),
  ).toString("base64url");
  await assert.rejects(search.get(forged), /not in the discoverable/);
  // Rewriting the same entry with different content must not silently retarget a locator.
  await writeFile(file, data.replace("left branch", "tampered branch"));
  await assert.rejects(search.get(leftHit.source.sourceId), /source changed/);
  await writeFile(
    bad,
    lines([
      header("invalid"),
      snap("invalid-snapshot", null, { invalid: true }),
    ]),
  );
  assert.match(
    (await search.search(["payroll"])).issues[0]!.error,
    /Invalid task snapshot/,
  );
  // Browsing must not inherit the search tool's 100-result page limit.
  let large = createEmptyTaskBoard();
  for (let i = 0; i < 105; i++) {
    large = createTask(large, { title: `Bulk ${i}`, description: "bulk" }, time).state;
  }
  const bulkFile = join(root, "bulk.jsonl");
  await writeFile(bulkFile, lines([header("bulk-session"), snap("bulk", null, large)]));
  const browse = await search.browse();
  assert.equal(browse.hits.filter((hit) => hit.source.sessionId === "bulk-session").length, 105);
  assert.equal((await search.search(["bulk"], 100)).hits.length, 100);
  assert.equal((await search.search(["bulk"], 100)).total, 105);
  await assert.rejects(search.browse(controller.signal));
  console.log("Cross-session task search tests passed.");
} finally {
  await rm(root, { recursive: true, force: true });
}
