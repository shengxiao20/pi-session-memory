import assert from "node:assert/strict";
import { SubagentManager } from "../../src/subagents/subagent-manager.ts";
import type {
  SubagentJob,
  SubagentRunner,
  SubagentRunnerResult,
} from "../../src/subagents/subagent-types.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const started: string[] = [];
const gates = new Map<string, Deferred<SubagentRunnerResult>>();
const aborted: string[] = [];
const settled: SubagentJob[] = [];

const fakeRunner: SubagentRunner = ({ jobId, signal }) => {
  started.push(jobId);
  const gate = deferred<SubagentRunnerResult>();
  gates.set(jobId, gate);
  signal.addEventListener("abort", () => {
    aborted.push(jobId);
    gate.resolve({
      exitCode: 130,
      finalOutput: "",
      stderr: "aborted",
      turns: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
      aborted: true,
    });
  });
  return gate.promise;
};

const manager = new SubagentManager({
  maxConcurrency: 2,
  runner: fakeRunner,
  onJobSettled: (job) => {
    settled.push(job);
  },
});

// 1. Spawning 3 tasks returns immediately (non-blocking) with 2 running and 1 queued.
const jobs = await manager.spawn(
  [
    { task: "Task A", linkedTaskId: "T-1" },
    { task: "Task B", linkedTaskId: "T-2" },
    { task: "Task C", linkedTaskId: "T-3" },
  ],
  {
    cwd: "/tmp",
    sessionId: "sess-1",
    model: "hai-hajimi/gemini-4-neon",
    thinkingLevel: "medium",
  },
);

assert.equal(jobs.length, 3);
assert.equal(started.length, 2);
assert.equal(manager.getJob(jobs[0]!.id)?.status, "running");
assert.equal(manager.getJob(jobs[1]!.id)?.status, "running");
assert.equal(manager.getJob(jobs[2]!.id)?.status, "queued");
assert.equal(settled.length, 0);

// 2. Completing job 1 triggers onJobSettled and automatically starts queued job 3.
gates.get(jobs[0]!.id)!.resolve({
  exitCode: 0,
  finalOutput: "Result A",
  stderr: "",
  turns: 2,
  usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, cost: 0.01 },
  aborted: false,
});

await new Promise((r) => setTimeout(r, 20));
assert.equal(settled.length, 1);
assert.equal(settled[0]?.id, jobs[0]!.id);
assert.equal(settled[0]?.status, "completed");
assert.equal(settled[0]?.finalOutput, "Result A");
assert.equal(settled[0]?.linkedTaskId, "T-1");
assert.equal(started.length, 3);
assert.equal(manager.getJob(jobs[2]!.id)?.status, "running");

// 3. Canceling running job 2 aborts its signal and marks it canceled without emitting completed callback.
const canceled = await manager.cancel(jobs[1]!.id);
assert.equal(canceled.status, "canceled");
assert.ok(aborted.includes(jobs[1]!.id));

await new Promise((r) => setTimeout(r, 20));
assert.equal(settled.length, 1);

// 4. Shutdown aborts remaining job 3.
manager.shutdown();
await new Promise((r) => setTimeout(r, 20));
assert.ok(aborted.includes(jobs[2]!.id));
assert.equal(manager.getJob(jobs[2]!.id)?.status, "canceled");

console.log("subagent-manager.test.ts passed");
