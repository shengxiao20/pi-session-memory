import assert from "node:assert/strict";
import childProcess, { type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { mock } from "node:test";
import { expectedCheckIds } from "../evaluation/e2e/src/checks.ts";
import { runEvaluation, type RunOptions } from "../evaluation/e2e/src/runner.ts";
import { getScenario } from "../evaluation/e2e/src/scenario.ts";

const root = mkdtempSync(join(tmpdir(), "pi-e2e-cli-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const previousExitCode = process.exitCode;
const calls: RunOptions[] = [];
let failedScenario: string | undefined;
let nonzeroScenario: string | undefined;
process.env.PI_CODING_AGENT_DIR = join(root, "credentials");
mkdirSync(process.env.PI_CODING_AGENT_DIR);

// Mock only the worker subprocess. Supply complete saved results for the real
// CLI runner and report loader; no Agent or Judge model request is made.
const worker = mock.method(childProcess, "spawn", (_command: string, args: readonly string[], options: SpawnOptions) => {
  const run = JSON.parse(readFileSync(args.at(-1)!, "utf8")) as RunOptions;
  calls.push(run);
  assert.equal(options.env?.HOME, run.home);
  assert.equal(options.env?.MEMORY_DB_PATH, join(run.home, "memory.db"));
  assert.equal(options.env?.PI_CODING_AGENT_DIR, join(run.home, ".pi/agent"));
  const child = Object.assign(new childProcess.ChildProcess(), { stdout: new PassThrough(), stderr: new PassThrough() });
  queueMicrotask(() => {
    const status = run.scenario === failedScenario ? "ERROR" : "PASS";
    writeFileSync(join(run.output, "summary.json"), JSON.stringify({ status, agent: run.agent, judge: run.judge }));
    if (status === "PASS") {
      for (const step of getScenario(run.scenario).steps) {
        const directory = join(run.output, "steps", step.id);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "input.json"), JSON.stringify({ prompt: step.prompt }));
        writeFileSync(join(directory, "answer.md"), "Worker fixture answer");
        writeFileSync(join(directory, "checks.json"), JSON.stringify(expectedCheckIds(step).map(id => ({ id, passed: true, evidence: "[]" }))));
        writeFileSync(join(directory, "judge.json"), JSON.stringify({ criteria: step.expectations.semantics.map(({ id }) => ({ id, passed: true, evidence: "Worker fixture verdict" })) }));
      }
    }
    child.emit("close", status === "PASS" && run.scenario !== nonzeroScenario ? 0 : 1);
  });
  return child;
});
syncBuiltinESMExports();
const models = ["--agent", "test/agent", "--judge", "test/judge"];
const expectedScenarios = ["history-review", "current-context-save", "okf-update"];

try {
  // Required: an omitted selector runs every scenario in isolated environments,
  // retains distinct results, and succeeds when all workers pass. Executes
  // runEvaluation; catches the old single-scenario default and shared state.
  const batchOutput = join(root, "all");
  await runEvaluation(["run", ...models, "--out", batchOutput]);
  assert.deepEqual(calls.map(run => run.scenario), expectedScenarios);
  assert.equal(new Set(calls.map(run => run.home)).size, 3);
  assert.deepEqual(calls.map(run => run.output), expectedScenarios.map(id => join(batchOutput, id)));
  assert(calls.every(run => !existsSync(run.home)), "Each temporary environment must be removed");
  assert(calls.every(run => JSON.parse(readFileSync(join(run.output, "scenario.json"), "utf8")).id === run.scenario));
  assert.equal(process.exitCode, 0);

  // Required: an explicit ID still runs only that scenario and preserves its
  // output directory. Executes runEvaluation; catches selection being ignored.
  calls.length = 0;
  const singleOutput = join(root, "single");
  await runEvaluation(["run", ...models, "--scenario", "okf-update", "--out", singleOutput]);
  assert.deepEqual(calls.map(run => run.scenario), ["okf-update"]);
  assert.equal(calls[0]!.output, singleOutput);
  assert.equal(process.exitCode, 0);

  // Required: a scenario error still allows the remaining scenarios to run,
  // but the batch exits with failure. Executes runEvaluation; catches early
  // termination or replacing an earlier failure with the last worker's pass.
  calls.length = 0;
  failedScenario = "history-review";
  await runEvaluation(["run", ...models, "--scenario", "all", "--out", join(root, "failure")]);
  assert.deepEqual(calls.map(run => run.scenario), expectedScenarios);
  assert.equal(process.exitCode, 1);

  // Required: a nonzero worker exit fails the batch even if its summary says
  // PASS. Executes runEvaluation; catches ignoring subprocess failure.
  calls.length = 0;
  failedScenario = undefined;
  nonzeroScenario = "history-review";
  await runEvaluation(["run", ...models, "--out", join(root, "nonzero")]);
  assert.equal(process.exitCode, 1);
} finally {
  worker.mock.restore();
  syncBuiltinESMExports();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  process.exitCode = previousExitCode;
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E CLI batch behavioral checks passed");
