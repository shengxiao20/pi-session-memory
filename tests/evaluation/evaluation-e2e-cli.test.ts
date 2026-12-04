import assert from "node:assert/strict";
import childProcess, { type SpawnOptions } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { mock } from "node:test";
import { trajectoryFixture } from "./trajectory-fixture.ts";
import { runEvaluation, type RunOptions } from "../../evaluation/e2e/src/execution/runner.ts";
import { getScenario } from "../../evaluation/e2e/src/scenarios/scenario.ts";
import { loadReportRun } from "../../evaluation/e2e/src/report/report-data.ts";

const root = mkdtempSync(join(tmpdir(), "pi-e2e-cli-"));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const previousExitCode = process.exitCode;
const calls: RunOptions[] = [];
let failedScenario: string | undefined;
let nonzeroScenario: string | undefined;
let missingScenario: string | undefined;
process.env.PI_CODING_AGENT_DIR = join(root, "credentials");
mkdirSync(process.env.PI_CODING_AGENT_DIR);
writeFileSync(join(process.env.PI_CODING_AGENT_DIR, "auth.json"), JSON.stringify({ test: { apiKey: "private-e2e-fixture-secret" } }));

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
    if (run.scenario === missingScenario) {
      child.stderr.write("Worker failed with private-e2e-fixture-secret");
      child.emit("close", 2);
      return;
    }
    const status = run.scenario === failedScenario ? "ERROR" : "PASS";
    writeFileSync(join(run.output, "summary.json"), JSON.stringify({ status, assessmentScope: "scenario", agent: run.agent, judge: run.judge }));
    if (status === "PASS") {
      const scenario = getScenario(run.scenario), trajectory = trajectoryFixture(scenario);
      writeFileSync(join(run.output, "trajectory.json"), JSON.stringify(trajectory));
      writeFileSync(join(run.output, "assessment.json"), JSON.stringify({ scope: "scenario", scenarioId: scenario.id, status: "PASS", checks: [{ id: "worker-check", status: "PASS", evidence: "Observed result", eventRefs: [], snapshotRefs: [] }], criteria: scenario.criteria.map(({ id }) => ({ id, status: "PASS", evidence: "Observed result", eventRefs: [], snapshotRefs: [] })) }));
      for (const step of scenario.steps) {
        const directory = join(run.output, "steps", step.id);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, "input.json"), JSON.stringify({ prompt: step.prompt }));
        writeFileSync(join(directory, "answer.md"), "Worker fixture answer");
        writeFileSync(join(directory, "traces.json"), "[]");
      }
    }
    child.emit("close", status === "PASS" && run.scenario !== nonzeroScenario ? 0 : 1);
  });
  return child;
});
syncBuiltinESMExports();
const models = ["--agent", "test/agent", "--judge", "test/judge"];
const expectedScenarios = ["normal-workflow", "discussion-workflow", "current-context-save", "okf-update"];

try {
  // Required: an omitted selector runs every scenario in isolated environments,
  // retains distinct results, and succeeds when all workers pass. Executes
  // runEvaluation; catches the old single-scenario default and shared state.
  const batchOutput = join(root, "all");
  await runEvaluation(["run", ...models, "--out", batchOutput]);
  assert.deepEqual(calls.map(run => run.scenario), expectedScenarios);
  assert.equal(new Set(calls.map(run => run.home)).size, expectedScenarios.length);
  assert.deepEqual(calls.map(run => run.output), expectedScenarios.map(id => join(batchOutput, "raw", id)));
  assert(calls.every(run => !existsSync(run.home)), "Each temporary environment must be removed");
  assert(calls.every(run => JSON.parse(readFileSync(join(run.output, "scenario.json"), "utf8")).id === run.scenario));
  assert.equal(process.exitCode, 0);
  // Required: the retained raw data rebuilds every selected scenario in order.
  // Executes the real runner and loader; catches misplaced output, lost batch
  // selection, changed answers, and regeneration that starts worker requests.
  assert.deepEqual(readdirSync(batchOutput).sort(), ["raw", "report.html"]);
  assert.deepEqual(loadReportRun(batchOutput).map(report => report.id), expectedScenarios);
  const originalHtml = readFileSync(join(batchOutput, "report.html"), "utf8");
  const rebuiltHtml = join(root, "rebuilt.html");
  await runEvaluation(["report", batchOutput, "--out", rebuiltHtml]);
  assert.equal(readFileSync(rebuiltHtml, "utf8"), originalHtml);
  assert.equal(calls.length, expectedScenarios.length);

  // Required: an explicit ID still runs only that scenario and preserves its
  // output directory. Executes runEvaluation; catches selection being ignored.
  calls.length = 0;
  const singleOutput = join(root, "single");
  await runEvaluation(["run", ...models, "--scenario", "okf-update", "--out", singleOutput]);
  assert.deepEqual(calls.map(run => run.scenario), ["okf-update"]);
  assert.equal(calls[0]!.output, join(singleOutput, "raw", "okf-update"));
  assert.deepEqual(loadReportRun(singleOutput).map(report => report.id), ["okf-update"]);
  assert.equal(process.exitCode, 0);

  // Required: a scenario error still allows the remaining scenarios to run,
  // but the batch exits with failure. Executes runEvaluation; catches early
  // termination or replacing an earlier failure with the last worker's pass.
  calls.length = 0;
  failedScenario = "normal-workflow";
  await runEvaluation(["run", ...models, "--scenario", "all", "--out", join(root, "failure")]);
  assert.deepEqual(calls.map(run => run.scenario), expectedScenarios);
  assert.equal(process.exitCode, 1);

  // Required: a nonzero worker exit fails the batch even if its summary says
  // PASS. Executes runEvaluation; catches ignoring subprocess failure.
  calls.length = 0;
  failedScenario = undefined;
  nonzeroScenario = "normal-workflow";
  await runEvaluation(["run", ...models, "--out", join(root, "nonzero")]);
  assert.equal(process.exitCode, 1);

  // Required: worker failure remains readable after the sandbox is removed,
  // while credentials stay private. Executes real failure persistence and the
  // report loader; catches discarded stderr or unredacted error artifacts.
  calls.length = 0;
  nonzeroScenario = undefined;
  missingScenario = "normal-workflow";
  const missingOutput = join(root, "missing");
  await runEvaluation(["run", ...models, "--scenario", "normal-workflow", "--out", missingOutput]);
  const missingReport = loadReportRun(missingOutput)[0]!;
  assert.equal(missingReport.status, "ERROR");
  assert(missingReport.error?.includes("Worker failed with [REDACTED]"));
  assert(!readFileSync(join(missingOutput, "report.html"), "utf8").includes("private-e2e-fixture-secret"));
  assert(calls.every(run => !existsSync(run.home)));
  assert.equal(process.exitCode, 1);

  // Required: offline reading rejects missing, duplicate, and escaping index
  // entries. Executes loadReportRun; catches silently inventing runs or reading
  // a scenario outside raw/. These are runtime path-validation checks.
  const index = join(singleOutput, "raw/index.json");
  writeFileSync(index, JSON.stringify(["../all"]));
  assert.throws(() => loadReportRun(singleOutput));
  writeFileSync(index, JSON.stringify(["okf-update", "okf-update"]));
  assert.throws(() => loadReportRun(singleOutput));
  writeFileSync(index, JSON.stringify(["missing"]));
  assert.throws(() => loadReportRun(singleOutput));
} finally {
  worker.mock.restore();
  syncBuiltinESMExports();
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  process.exitCode = previousExitCode;
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E CLI batch behavioral checks passed");
