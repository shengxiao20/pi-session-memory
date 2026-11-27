import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadReportScenario } from "../evaluation/e2e/report-data.ts";
import { renderHtmlReport } from "../evaluation/e2e/report.ts";
import { checkStep, expectedCheckIds, parseJudge, scenarioVerdict, stepVerdict, type ToolTrace } from "../evaluation/e2e/checks.ts";
import { currentContextSave, historyReview } from "../evaluation/e2e/scenario.ts";

const reviewStep = historyReview.steps[0]!;

// Required: count successful real executions only. Exercises checkStep; catches
// a claimed, incomplete, or failed required tool being accepted as successful.
for (const execution of [
  { start: 1 },
  { start: 1, end: 2, isError: true },
]) {
  const trace: ToolTrace = { stepId: "review", callId: "recall", name: "recall_memory", args: {}, ...execution };
  const checks = checkStep(reviewStep, [trace], "I recalled and saved the history.");
  assert.equal(checks.find(check => check.id === "tool:recall_memory")?.passed, false);
  assert.equal(checks.find(check => check.id === "executions-completed")?.passed, false);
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
  mkdirSync(join(reportRoot, "judge/review"), { recursive: true });
  save("scenario.json", historyReview);
  save("summary.json", { status: "ERROR", agent: "test/agent", judge: "test/reviewer", error: "Review interrupted" });
  save("steps/review/input.json", { prompt: "The actual submitted question" });
  const answer = "The actual Agent answer\n";
  writeFileSync(join(reportRoot, "steps/review/answer.md"), answer);
  save("steps/review/checks.json", [
    { id: "tool:recall_memory", passed: true, evidence: "Actual successful execution" },
    { id: "final-is-saved-document", passed: false, evidence: "Saved file differs" },
  ]);
  save("judge/review/response.json", { response: { content: [{ type: "text", text: "Partial review answer" }], errorMessage: "Provider rejected the request" } });
  const report = loadReportScenario(reportRoot);
  assert.equal(report.steps[0]!.question, "The actual submitted question");
  assert.equal(report.steps[0]!.answer, answer);
  assert.equal(report.steps[0]!.checks.find(check => check.id === "tool:recall_memory")?.status, "PASS");
  assert.equal(report.steps[0]!.checks.find(check => check.id === "final-is-saved-document")?.status, "FAIL");
  assert(report.steps[0]!.reviews.every(review => review.status === "PENDING"));
  assert.equal(report.steps[0]!.reviewAnswer, "Partial review answer\nProvider rejected the request");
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
  save("scenario.json", historyReview);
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
console.log("evaluation E2E behavioral checks passed");
