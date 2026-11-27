import assert from "node:assert/strict";
import { checkStep, parseJudge, stepVerdict, type ToolTrace } from "../evaluation/e2e/checks.ts";
import { historyReview } from "../evaluation/e2e/scenario.ts";

// Required: count successful real executions only. Exercises checkStep; catches
// a claimed, incomplete, or failed required tool being accepted as successful.
for (const execution of [
  { start: 1 },
  { start: 1, end: 2, isError: true },
]) {
  const trace: ToolTrace = { stepId: "review", callId: "recall", name: "recall_memory", args: {}, ...execution };
  const checks = checkStep(historyReview, [trace], "I recalled and saved the history.");
  assert.equal(checks.find(check => check.id === "tool:recall_memory")?.passed, false);
  assert.equal(checks.find(check => check.id === "executions-completed")?.passed, false);
  assert.equal(checks.find(check => check.id === "persisted-okf")?.passed, false);
}

// Required: inspection must finish before recall starts, and recall before save.
// Exercises checkStep; catches overlapping or reversed required tool executions.
const sequence: ToolTrace[] = historyReview.steps[0].expectations.order.map((name, index) => ({
  stepId: "review", callId: name, name, args: {}, start: index * 2 + 1, end: index * 2 + 2, isError: false,
}));
assert.equal(checkStep(historyReview, sequence, "").find(check => check.id === "tool-order")?.passed, true);
sequence[1]!.start = 2;
assert.equal(checkStep(historyReview, sequence, "").find(check => check.id === "tool-order")?.passed, false);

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
console.log("evaluation E2E behavioral checks passed");
