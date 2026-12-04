import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadReportScenario } from "../../evaluation/e2e/src/report/report-data.ts";
import { renderHtmlReport } from "../../evaluation/e2e/src/report/report.ts";
import { checkEvidence, judgeEvidence } from "../../evaluation/e2e/src/report/report-evidence.ts";
import { compareKnowledge, diffText } from "../../evaluation/e2e/src/report/report-diff.ts";
import { checkStep, expectedCheckIds, parseJudge, scenarioVerdict, stepVerdict, type ToolTrace } from "../../evaluation/e2e/src/assessment/checks.ts";
import { currentContextSave } from "../../evaluation/e2e/config/scenarios.ts";
import { normalWorkflow } from "../../evaluation/e2e/config/history-workflows.ts";

const reviewStep = normalWorkflow.steps[0]!;

// Required: count successful real executions only. Exercises checkStep; catches
// a claimed, incomplete, or failed required tool being accepted as successful.
for (const execution of [
  { start: 1 },
  { start: 1, end: 2, isError: true },
]) {
  const trace: ToolTrace = { stepId: "review", callId: "recall", name: "recall_memory", args: {}, ...execution };
  const checks = checkStep(reviewStep, [trace], "I recalled and saved the history.");
  assert.equal(checks.find(check => check.id === "tool:recall_memory")?.passed, false);
  assert.equal(checks.find(check => check.id === "executions-completed")?.passed, "end" in execution);
  const strictStep = { ...reviewStep, expectations: { ...reviewStep.expectations, executionPolicy: "zero-errors" as const } };
  assert.equal(checkStep(strictStep, [trace], "").find(check => check.id === "executions-completed")?.passed, false);
  assert.equal(checks.find(check => check.id === "persisted-okf")?.passed, false);
}

// Required: inspection must finish before recall starts, and recall before save.
// Exercises checkStep; catches overlapping or reversed required tool executions.
const sequence: ToolTrace[] = reviewStep.expectations.order.map((name, index) => ({
  stepId: "review", callId: name, name, args: {}, start: index * 2 + 1, end: index * 2 + 2, isError: false,
}));
assert.equal(checkStep(reviewStep, sequence, "").find(check => check.id === "tool-order")?.passed, true);
sequence[1]!.start = 2;
assert.equal(checkStep(reviewStep, sequence, "").find(check => check.id === "tool-order")?.passed, false);

// Required: Judge must return one boolean verdict and supporting evidence per
// criterion. Exercises parseJudge; catches malformed or incomplete grading.
const ids = ["decision", "reasons"];
const valid = { criteria: ids.map(id => ({ id, passed: true, evidence: "Supplied saved conclusion supports this requirement." })) };
assert.equal(parseJudge(JSON.stringify(valid), ids).every(criterion => criterion.passed), true);
assert.throws(() => parseJudge("not JSON", ids));
assert.throws(() => parseJudge(JSON.stringify({ criteria: valid.criteria.slice(0, 1) }), ids));
assert.throws(() => parseJudge(JSON.stringify({ criteria: valid.criteria.map(item => ({ ...item, passed: "true" })) }), ids));
assert.throws(() => parseJudge(JSON.stringify({ criteria: valid.criteria.map(item => ({ ...item, evidence: "" })) }), ids));
// Required: semantic approval cannot override failed deterministic checks.
// Exercises stepVerdict; catches an OR gate or acceptance of missing grading.
const hardPass = [{ id: "execution", passed: true, evidence: "Executed successfully" }];
const semanticPass = [{ id: "decision", passed: true, evidence: "Grounded decision" }];
assert.equal(stepVerdict(hardPass, semanticPass), "PASS");
assert.equal(stepVerdict([{ ...hardPass[0]!, passed: false }], semanticPass), "FAIL");
assert.equal(stepVerdict(hardPass, [{ ...semanticPass[0]!, passed: false }]), "FAIL");
assert.equal(stepVerdict(hardPass, []), "FAIL");
// Required: every planned step must pass in order. Exercises scenarioVerdict;
// catches accepting only the last step or passing an interrupted sequence.
const planned = ["first", "second"];
assert.equal(scenarioVerdict(planned, planned.map(id => ({ id, status: "PASS" }))), "PASS");
assert.equal(scenarioVerdict(planned, [{ id: "first", status: "FAIL" }, { id: "second", status: "PASS" }]), "FAIL");
assert.equal(scenarioVerdict(planned, [{ id: "second", status: "PASS" }]), "FAIL");
assert.equal(scenarioVerdict(planned, [{ id: "second", status: "PASS" }, { id: "first", status: "PASS" }]), "FAIL");
// Required: read saved Q&A, tool checks and review responses faithfully, and
// keep interrupted grading pending. Executes loadReportScenario against files;
// catches swapped answers, boolean coercion, hidden errors and invented passes.
const reportRoot = mkdtempSync(join(tmpdir(), "pi-e2e-report-"));
try {
  const save = (name: string, value: unknown) => writeFileSync(join(reportRoot, name), JSON.stringify(value));
  mkdirSync(join(reportRoot, "steps/review"), { recursive: true });
  // Retained runs keep the full-document contract saved with their scenarios.
  const retainedWorkflow = { ...normalWorkflow, steps: normalWorkflow.steps.map(step => ({ ...step, expectations: { ...step.expectations, finalOutput: undefined, executionPolicy: undefined } })) };
  save("scenario.json", retainedWorkflow);
  save("summary.json", { status: "ERROR", agent: "test/agent", judge: "test/reviewer", error: "Review interrupted" });
  save("steps/review/input.json", { prompt: "The actual submitted question" });
  const answer = "The actual Agent answer\n";
  writeFileSync(join(reportRoot, "steps/review/answer.md"), answer);
  save("steps/review/checks.json", [
    { id: "tool:recall_memory", passed: true, evidence: "Actual successful execution" },
    { id: "final-is-saved-document", passed: false, evidence: "Saved file differs" },
  ]);
  save("steps/review/judge-response.json", { response: { content: [{ type: "text", text: "Partial review answer" }], errorMessage: "Provider rejected the request" } });
  const report = loadReportScenario(reportRoot);
  assert.equal(report.steps[0]!.question, "The actual submitted question");
  assert.equal(report.steps[0]!.answer, answer);
  assert.equal(report.steps[0]!.checks.find(check => check.id === "tool:recall_memory")?.status, "PASS");
  assert.equal(report.steps[0]!.checks.find(check => check.id === "final-is-saved-document")?.status, "FAIL");
  assert(report.steps[0]!.reviews.every(review => review.status === "PENDING"));
  assert.equal(report.steps[0]!.reviewAnswer, "Partial review answer\nProvider rejected the request");
  assert.equal(report.steps[0]!.tracesRecorded, false);
  save("steps/review/traces.json", []);
  assert.equal(loadReportScenario(reportRoot).steps[0]!.tracesRecorded, true);
  // Required: expose all captured calls to forbidden tools, including failed
  // calls; isolate each step. Executes checkStep and checkEvidence; catches
  // tool-name-only evidence, successful-only filtering, and cross-step leakage.
  const discussion = currentContextSave.steps[0]!;
  const violation: ToolTrace = { stepId: discussion.id, callId: "unauthorized", name: "write_okf", args: { context: "Attempted save" }, start: 1, end: 2, isError: true, result: { rejected: true } };
  const allowed: ToolTrace = { ...violation, callId: "allowed", name: "ordinary", isError: false };
  const foreign: ToolTrace = { ...violation, stepId: "another-step", callId: "foreign" };
  const result = checkStep(discussion, [violation, allowed, foreign], "").find(check => check.id === "forbidden:write_okf")!;
  const recorded = JSON.parse(result.evidence);
  assert.equal(result.passed, false);
  assert.equal(recorded.inspectedCallCount, 2);
  assert.deepEqual(recorded.calls.map((call: ToolTrace) => ({ callId: call.callId, args: call.args, result: call.result })), [{ callId: violation.callId, args: violation.args, result: violation.result }]);
  const row = { id: result.id, rule: "", status: "FAIL" as const, evidence: result.evidence };
  const step = { ...report.steps[0]!, id: discussion.id, requiredOrder: [], tracesRecorded: true, traces: [violation, allowed] };
  const view = checkEvidence(row, step);
  assert.deepEqual(view.callCounts, { inspected: 2, matching: 1, successful: 0 });
  assert.deepEqual(view.callIds, [violation.callId]);
  assert.deepEqual(JSON.parse(view.details![0]!.text), [violation]);
  assert(checkEvidence({ ...row, status: "PASS" }, step).conflict);
  assert.equal(checkEvidence(row, { ...step, tracesRecorded: false, traces: [] }).callCounts, undefined);
  assert.deepEqual(checkEvidence({ ...row, status: "PASS" }, { ...step, traces: [] }).callCounts, { inspected: 0, matching: 0, successful: 0 });
  assert.throws(() => checkEvidence(row, { ...step, traces: [foreign] }));
  // Required: the body-preservation view compares body changes separately
  // from metadata. Executes checkEvidence with parsed OKF documents; catches
  // metadata-only noise obscuring or substituting for appended decisions.
  const original = { meetingId: "meeting", path: "minutes.md", markdown: "---\nsources: []\nat: earlier\n---\n30 minutes\n", evidence: [] };
  const updated = { ...original, markdown: "---\nsources: []\nat: later\n---\n30 minutes\n45 minutes\n" };
  const bodyView = checkEvidence({ id: "prior-content-preserved", rule: "", status: "PASS", evidence: "" }, { ...step, artifact: updated, storage: { existing: original, meetings: [] } });
  assert.deepEqual(bodyView.differences!.flatMap(file => file.hunks.flatMap(hunk => hunk.lines.filter(line => line.kind !== "context"))), [{ kind: "added", text: "45 minutes" }]);
  // Required: Judge citations link to the corresponding captured source only.
  // Executes judgeEvidence; catches wrong relative paths and partial-ID matches.
  const citedArtifact = { ...original, path: "meetings/plan/minutes.md", markdown: "---\nsources:\n  - id: context-1\n    resource: ./evidence-1.md\n  - id: context-2\n    resource: ./evidence-2.md\n---\nDecision\n" };
  const citedStep = { ...step, artifact: citedArtifact };
  const criterion = { id: "decision", rule: "", status: "PASS" as const, evidence: "The revised decision cites [context-2]." };
  assert.deepEqual(judgeEvidence(criterion, citedStep).filePaths, [citedArtifact.path, "meetings/plan/evidence-2.md"]);
  assert.deepEqual(judgeEvidence({ ...criterion, evidence: "Source context-20 is mentioned." }, citedStep).filePaths, [citedArtifact.path]);
  // Required: the same data always uses the same template. Executes the real
  // renderer twice; catches random identifiers, timestamps or layout generation.
  assert.equal(renderHtmlReport([report]), renderHtmlReport([report]));
  save("steps/review/checks.json", [{ id: "tool:recall_memory", passed: "false", evidence: "Invalid result" }]);
  assert.throws(() => loadReportScenario(reportRoot));
  writeFileSync(join(reportRoot, "steps/review/checks.json"), "Malformed JSON");
  assert.throws(() => loadReportScenario(reportRoot));
  // Required: apply the selected scenario's check rules. Exercises the loader;
  // catches discarding a context-save failure or accepting a history-only rule.
  save("scenario.json", currentContextSave);
  mkdirSync(join(reportRoot, "steps/save"), { recursive: true });
  save("steps/save/checks.json", [{ id: "new-meeting", passed: false, evidence: "Duplicate meetings were created" }]);
  assert.equal(loadReportScenario(reportRoot).steps[2]!.checks.find(check => check.id === "new-meeting")?.status, "FAIL");
  save("steps/save/checks.json", [{ id: "transcript-provenance", passed: true, evidence: "Wrong scenario result" }]);
  assert.throws(() => loadReportScenario(reportRoot));
  // Required: a completed report includes every verdict and keeps each step's
  // traces separate. Executes the loader; catches false PASS and trace leakage.
  save("scenario.json", normalWorkflow);
  save("summary.json", { status: "PASS", agent: "test/agent", judge: "test/reviewer" });
  save("steps/review/checks.json", [{ id: "tool:recall_memory", passed: true, evidence: "Incomplete grading" }]);
  save("steps/review/judge.json", { criteria: reviewStep.expectations.semantics.map(({ id }) => ({ id, passed: true, evidence: "Reviewed evidence" })) });
  assert.throws(() => loadReportScenario(reportRoot));
  save("steps/review/checks.json", expectedCheckIds(reviewStep).map(id => ({ id, passed: true, evidence: "Successful behavior" })));
  save("steps/review/traces.json", [{ stepId: "another-step", callId: "wrong", name: "write_okf", args: {}, start: 1, end: 2, isError: false }]);
  assert.throws(() => loadReportScenario(reportRoot));
} finally {
  rmSync(reportRoot, { recursive: true });
}
// Required: compare captured contents, preserve unchanged lines, detect new,
// removed, empty, and newline-only changes. Exercises diffText/compareKnowledge;
// catches path-only comparison and omission of actual changes or byte counts.
const durationDiff = diffText("Owner: Priya\nCanary: 30 minutes\nAbort: 2%", "Owner: Priya\nCanary: 45 minutes\nAbort: 2%");
assert.deepEqual(durationDiff.flatMap(hunk => hunk.lines.filter(line => line.kind !== "context")), [
  { kind: "removed", text: "Canary: 30 minutes" }, { kind: "added", text: "Canary: 45 minutes" },
]);
assert.equal(diffText("unchanged\n", "unchanged\n").length, 0);
assert(diffText("unchanged", "unchanged\n").length);
const separated = Array.from({ length: 24 }, (_, i) => `Fact ${i}`);
const revised = [...separated]; revised[1] = "Revised first fact"; revised[22] = "Revised last fact";
assert.equal(diffText(separated.join("\n"), revised.join("\n")).length, 2);
const changes = compareKnowledge(
  { meetings: [], files: [{ path: "same", content: "keep" }, { path: "removed", content: "旧" }, { path: "updated", content: "30" }] },
  { meetings: [], files: [{ path: "same", content: "keep" }, { path: "updated", content: "45" }, { path: "added", content: "new" }, { path: "empty", content: "" }] },
);
assert.deepEqual(changes.map(({ path, change }) => ({ path, change })), [
  { path: "added", change: "added" }, { path: "empty", change: "added" }, { path: "removed", change: "removed" }, { path: "updated", change: "changed" },
]);
assert.equal(changes.find(file => file.path === "removed")?.beforeBytes, 3);
assert.equal(changes.find(file => file.path === "empty")?.afterBytes, 0);
assert.deepEqual(changes.find(file => file.path === "updated")?.hunks.flatMap(hunk => hunk.lines.map(line => line.text)), ["30", "45"]);
console.log("evaluation E2E behavioral checks passed");
