import assert from "node:assert/strict";
import { checkScenario } from "../../evaluation/e2e/src/assessment/scenario-checks.ts";
import { assessmentVerdict } from "../../evaluation/e2e/src/assessment/trajectory.ts";
import { okfUpdate, currentContextSave } from "../../evaluation/e2e/config/scenarios.ts";
import { discussionWorkflow, normalWorkflow } from "../../evaluation/e2e/config/history-workflows.ts";
import { trajectoryFixture } from "./trajectory-fixture.ts";

function status(
  trajectory: ReturnType<typeof trajectoryFixture>,
  id: string,
  scenario = currentContextSave,
) {
  return checkScenario(scenario, trajectory).find((item) => item.id === id)!
    .status;
}

const complete = trajectoryFixture(currentContextSave);
assert.deepEqual(
  checkScenario(currentContextSave, complete).map((item) => item.id),
  ["tool-usage", "tool-output-health", "scenario-complete"],
);
assert.equal(assessmentVerdict(checkScenario(currentContextSave, complete)), "PASS");

// Required behavior: historical routes require recall and consultation tools.
// Executes checkScenario; catches route regressions without judging retrieved text.
const normalHistory = trajectoryFixture(normalWorkflow);
assert.equal(status(normalHistory, "tool-usage", normalWorkflow), "PASS");
normalHistory.traces = normalHistory.traces.filter(
  (trace) => !(trace.stepId === "update" && trace.name === "recall_memory"),
);
assert.equal(status(normalHistory, "tool-usage", normalWorkflow), "FAIL");
const discussion = trajectoryFixture(discussionWorkflow);
assert.equal(status(discussion, "tool-usage", discussionWorkflow), "PASS");
discussion.traces = discussion.traces.filter(
  (trace) => trace.name !== "finish_session_consultation",
);
assert.equal(status(discussion, "tool-usage", discussionWorkflow), "FAIL");

// Required behavior: the scenario passes with successful, required tool calls.
// Executes checkScenario; catches missing route, file-write, or validation calls.
const missingWrite = structuredClone(complete);
missingWrite.traces = missingWrite.traces.filter(
  (trace) => !(trace.stepId === "save" && trace.name === "write"),
);
assert.equal(status(missingWrite, "tool-usage"), "FAIL");

// Required behavior: a completed exploratory error does not fail a scenario
// when required tools succeed. Executes checkScenario; catches over-scoring
// recoverable tool responses while preserving their event references.
const exploratoryError = structuredClone(complete);
exploratoryError.traces.push({
  stepId: "save",
  callId: "exploratory-error",
  name: "edit",
  args: {},
  start: 270,
  end: 271,
  isError: true,
  result: { error: "fixture failure" },
});
assert.equal(status(exploratoryError, "tool-output-health"), "PASS");
assert.equal(status(exploratoryError, "tool-usage"), "PASS");
const errorAssessment = checkScenario(currentContextSave, exploratoryError);
assert.equal(assessmentVerdict(errorAssessment), "PASS");
assert.ok(
  errorAssessment
    .find((item) => item.id === "tool-output-health")!
    .eventRefs.includes("exploratory-error"),
);
const forbiddenHistory = structuredClone(complete);
forbiddenHistory.traces.push({
  stepId: "discuss",
  callId: "forbidden-history",
  name: "recall_memory",
  args: {},
  start: 10,
  end: 11,
  isError: false,
  result: { content: [] },
});
assert.equal(status(forbiddenHistory, "tool-usage"), "FAIL");

// Required behavior: missing result capture is blocked, while a reported
// extension error fails. Executes checkScenario; catches lost output evidence.
const missingResult = structuredClone(complete);
delete missingResult.traces[0]!.result;
assert.equal(status(missingResult, "tool-output-health"), "BLOCKED");
const unfinishedCall = structuredClone(complete);
delete unfinishedCall.traces[0]!.end;
assert.equal(status(unfinishedCall, "tool-output-health"), "BLOCKED");
const extensionError = structuredClone(complete);
extensionError.extensionErrors.push({ error: "fixture extension failure" });
assert.equal(status(extensionError, "tool-output-health"), "FAIL");

// Required behavior: all planned inputs finish in one session. Executes
// checkScenario; catches skipped, rejected, incomplete, or split exchanges.
const incomplete = structuredClone(complete);
incomplete.turns[1]!.status = "incomplete";
assert.equal(status(incomplete, "scenario-complete"), "FAIL");
const unsubmitted = structuredClone(complete);
unsubmitted.turns[0]!.submitted = false;
assert.equal(status(unsubmitted, "scenario-complete"), "FAIL");
const splitSession = structuredClone(complete);
splitSession.turns[1]!.sessionId = "another-session";
assert.equal(status(splitSession, "scenario-complete"), "FAIL");
const noAnswer = structuredClone(complete);
delete noAnswer.turns[0]!.answer;
assert.equal(status(noAnswer, "scenario-complete"), "FAIL");
const missingExchange = structuredClone(complete);
missingExchange.turns.shift();
assert.equal(status(missingExchange, "scenario-complete"), "BLOCKED");
const missingAndIncomplete = structuredClone(complete);
missingAndIncomplete.turns.shift();
missingAndIncomplete.turns[0]!.status = "incomplete";
assert.equal(status(missingAndIncomplete, "scenario-complete"), "FAIL");

// Required behavior: append workflows read before the update, across the full
// scenario. Executes checkScenario; catches step-local read checks.
const append = trajectoryFixture(okfUpdate);
const read = append.traces.find(
  (trace) => trace.stepId === "update" && trace.name === "read",
)!;
read.stepId = "confirm";
read.start = 112;
read.end = 113;
assert.equal(status(append, "tool-usage", okfUpdate), "PASS");
const unreadAppend = structuredClone(append);
unreadAppend.traces = unreadAppend.traces.filter((trace) => trace.name !== "read");
assert.equal(status(unreadAppend, "tool-usage", okfUpdate), "FAIL");

// Required behavior: content does not affect verdicts. Executes the same
// deterministic checks after answer and file text changes.
const changedContent = structuredClone(complete);
changedContent.turns.forEach((turn) => {
  turn.answer = "Different arbitrary text";
});
changedContent.finalKnowledge.files.push({ path: "minutes.md", content: "Other text" });
assert.equal(assessmentVerdict(checkScenario(currentContextSave, changedContent)), "PASS");

console.log("deterministic E2E tool and completion checks passed");
