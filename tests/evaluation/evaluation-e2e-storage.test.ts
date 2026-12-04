import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { readKnowledgeArtifacts, readSavedArtifact, snapshotKnowledge, writeStepTraces } from "../../evaluation/e2e/src/observation/artifacts.ts";
import { checkStep, type SavedArtifact, type ToolTrace } from "../../evaluation/e2e/src/assessment/checks.ts";
import { currentContextSave, okfUpdate } from "../../evaluation/e2e/config/scenarios.ts";
import { validateScenario } from "../../evaluation/e2e/src/scenarios/scenario.ts";
import { listMeetingLocations } from "../../src/knowledge/catalogue/knowledge-layout.ts";
import { writeContextMinutes } from "../../src/knowledge/meetings/meeting-minutes.ts";
import { validateOkf } from "../../src/knowledge/okf/okf-validation.ts";

// Required: an append workflow must include an earlier Agent save step.
// Executes validateScenario; catches accepting an update without that step
// or rejecting the supported create → confirm → update workflow.
assert.doesNotThrow(() => validateScenario(okfUpdate));
assert.throws(() => validateScenario({ ...okfUpdate, steps: okfUpdate.steps.slice(1) }));

const fixture = {
  question: "Save the initial Borealis rollout decision as OKF.",
  context: "Borealis rollout uses a 10% canary for 30 minutes. Priya owns the go/no-go decision. Abort above a 2% error rate.",
  conclusion: {
    title: "Borealis rollout notes", topic_path: "deployments/borealis",
    topic_summaries: [
      { title: "Deployments", description: "Deployment decisions and operating limits." },
      { title: "Borealis", description: "Borealis rollout decisions and operating limits." },
    ],
    tags: [], description: "Initial canary duration, decision owner, and abort threshold for Borealis rollout.",
    findings: "Borealis rollout starts with a 10% canary [context-1].",
    decisions: "Run the canary for 30 minutes. Abort above a 2% error rate [context-1].",
    actions: "Priya owns the go/no-go decision [context-1].",
    unverified_inferences: "None", disagreements: "None", open_questions: "None",
  },
};
const passed = (checks: ReturnType<typeof checkStep>, id: string) => {
  const check = checks.find(item => item.id === id);
  assert(check, `Missing behavioral check: ${id}`);
  return check.passed;
};

// Required: accept a real current-context save and reject retrieval or a changed
// snapshot. Exercises checkStep with files from writeContextMinutes; catches
// history-review assumptions or acceptance of substituted current evidence.
const saveRoot = mkdtempSync(join(tmpdir(), "pi-e2e-context-"));
try {
  const step = currentContextSave.steps[2]!;
  assert.deepEqual(readKnowledgeArtifacts(saveRoot, snapshotKnowledge(saveRoot)), []);
  const result = writeContextMinutes({ id: "current", question: step.prompt, context: fixture.context, knowledgePath: saveRoot }, fixture.conclusion);
  const artifact = readSavedArtifact(result, saveRoot);
  const frozen = snapshotKnowledge(saveRoot);
  // Capture persisted bytes without a writer tool result. Detects loss of
  // native-written documents or passing consultation results to the reader.
  assert.deepEqual(readKnowledgeArtifacts(saveRoot, frozen), [artifact]);
  const trace: ToolTrace = {
    stepId: step.id, callId: "save", name: "write", start: 1, end: 2, isError: false,
    args: { path: result.path, content: result.markdown },
  };
  const evidenceFile = artifact.evidence.at(-1)!;
  const evidenceTrace: ToolTrace = {
    stepId: step.id, callId: "evidence", name: "write", start: 2, end: 3, isError: false,
    args: { path: join(saveRoot, evidenceFile.path), content: evidenceFile.markdown },
  };
  const validation: ToolTrace = {
    stepId: step.id, callId: "validate", name: "validate_okf", start: 4, end: 5, isError: false,
    args: { scope: "document", path: "meetings/deployments/borealis/current/minutes.md" },
    restoredResult: { content: [], details: validateOkf(saveRoot, "document", "meetings/deployments/borealis/current/minutes.md") },
  };
  const check = (traces: ToolTrace[], saved: SavedArtifact = artifact) => checkStep(step, traces, saved.markdown, saved, { meetings: listMeetingLocations(saveRoot) });
  assert(check([trace, evidenceTrace, validation]).every(item => item.passed));
  // An earlier step's write must not satisfy this step's required execution.
  const earlierWrites = [trace, evidenceTrace].map(item => ({ ...item, stepId: "discuss" }));
  assert.equal(passed(check([...earlierWrites, validation]), "tool:write"), false);
  const changed = { ...artifact, evidence: artifact.evidence.map(document => ({ ...document, markdown: document.markdown.replace(fixture.context, "A different context") })) };
  assert.equal(passed(check([trace, evidenceTrace, validation], changed), "current-context-provenance"), false);
  assert.equal(passed(check([trace, { stepId: step.id, callId: "recall", name: "recall_memory", args: {}, start: 3, end: 4, isError: false }]), "forbidden:recall_memory"), false);
  // Required: persisted bytes must match the writer result. Exercises
  // readSavedArtifact; catches accepting a claimed document over the real file.
  assert.throws(() => readSavedArtifact({ ...result, markdown: "A different saved document" }, saveRoot));
  writeFileSync(result.path, `${result.markdown}\nChanged after the snapshot.\n`);
  assert.throws(() => readKnowledgeArtifacts(saveRoot, frozen));
} finally {
  rmSync(saveRoot, { recursive: true });
}

// Required: discover the existing ID and append at the same location, retaining
// the original body and evidence. Exercises checkStep and readSavedArtifact on
// real writer files; catches guessed targets, replacement, lost evidence, and
// accidental creation of a second meeting instead of updating the first.
const updateRoot = mkdtempSync(join(tmpdir(), "pi-e2e-update-"));
try {
  const initial = writeContextMinutes({ id: "existing", question: fixture.question, context: fixture.context, knowledgePath: updateRoot }, fixture.conclusion);
  const before = readSavedArtifact(initial, updateRoot);
  const snapshot = snapshotKnowledge(updateRoot);
  const confirm = okfUpdate.steps[1]!;
  // Required: earlier writes must not count as current-step calls, and knowledge
  // must stay unchanged before authorization. Exercises scoped checks and real
  // snapshots; catches cross-step leakage and unauthorized file/index changes.
  const earlierWrite: ToolTrace = { stepId: "create", callId: "initial", name: "write", args: {}, start: 1, end: 2, isError: false };
  const confirmationChecks = (after: ReturnType<typeof snapshotKnowledge>, traces: ToolTrace[]) => checkStep(confirm, traces, "Awaiting authorization.", undefined, { meetings: after.meetings, before: snapshot, after });
  assert(confirmationChecks(snapshotKnowledge(updateRoot), [earlierWrite]).every(item => item.passed));
  assert.equal(passed(confirmationChecks(snapshot, [{ ...earlierWrite, stepId: "confirm" }]), "forbidden:write"), false);
  const step = okfUpdate.steps[2]!;
  const context = "Extend the 10% canary from 30 minutes to 45 minutes. Priya remains the go/no-go owner. Abort above a 2% error rate.";
  const conclusion = { ...fixture.conclusion, decisions: "Extend the 10% canary to 45 minutes, replacing the 30-minute duration [context-1]." };
  const updated = writeContextMinutes({ id: "update", question: step.prompt, context, knowledgePath: updateRoot }, conclusion, initial.meeting_id);
  const artifact = readSavedArtifact(updated, updateRoot);
  assert.deepEqual(readKnowledgeArtifacts(updateRoot, snapshotKnowledge(updateRoot)), [artifact]);
  const newEvidence = artifact.evidence.at(-1)!;
  assert.equal(passed(confirmationChecks(snapshotKnowledge(updateRoot), []), "knowledge-unchanged"), false);
  assert.equal(snapshot.files.find(file => file.path === before.path)?.content, before.markdown);
  assert.equal(snapshot.files.some(file => file.content.includes("45 minutes")), false);
  const traces: ToolTrace[] = [
    { stepId: step.id, callId: "read", name: "read", args: { path: before.path }, start: 1, end: 2, isError: false },
    { stepId: step.id, callId: "write", name: "write", args: { path: updated.path, content: updated.markdown }, start: 3, end: 4, isError: false },
    { stepId: step.id, callId: "write-evidence", name: "write", args: { path: join(updateRoot, newEvidence.path), content: newEvidence.markdown }, start: 4, end: 5, isError: false },
    { stepId: step.id, callId: "validate", name: "validate_okf", args: { scope: "document", path: relative(updateRoot, updated.path) }, start: 6, end: 7, isError: false,
      restoredResult: { content: [], details: validateOkf(updateRoot, "document", relative(updateRoot, updated.path)) } },
  ];
  const check = (saved: SavedArtifact = artifact, executions = traces) => checkStep(step, executions, saved.markdown, saved, { existing: before, meetings: listMeetingLocations(updateRoot) });
  const updatedChecks = check();
  assert(updatedChecks.every(item => item.passed), JSON.stringify(updatedChecks.filter(item => !item.passed)));
  const undiscovered = traces.map(trace => trace.name === "read" ? { ...trace, args: { ...trace.args, path: join(updateRoot, "different.md") } } : trace);
  assert.equal(passed(check(artifact, undiscovered), "target-from-catalogue"), false);
  const replaced = { ...artifact, markdown: artifact.markdown.replace("Run the canary for 30 minutes.", "The earlier decision was removed.") };
  assert.equal(passed(check(replaced), "prior-content-preserved"), false);
  writeFileSync(join(updateRoot, before.evidence[0]!.path), before.evidence[0]!.markdown.replace(fixture.context, "The original evidence was changed."));
  assert.equal(passed(check(readSavedArtifact(updated, updateRoot)), "prior-evidence-preserved"), false);
  const duplicate = writeContextMinutes({ id: "duplicate", question: step.prompt, context, knowledgePath: updateRoot }, conclusion);
  const misplaced = check(readSavedArtifact(duplicate, updateRoot));
  assert.equal(passed(misplaced, "same-meeting-location"), false);
  assert.equal(passed(misplaced, "single-meeting"), false);
} finally {
  rmSync(updateRoot, { recursive: true });
}
// Required: interrupted steps retain observed calls before grading completes.
// Executes writeStepTraces against real files; catches lost incomplete calls,
// discarded restored results, or earlier executions leaking into another step.
const traceRoot = mkdtempSync(join(tmpdir(), "pi-e2e-live-traces-"));
try {
  mkdirSync(join(traceRoot, "steps/save"), { recursive: true });
  const call: ToolTrace = { stepId: "save", callId: "observed", name: "write", args: { content: fixture.context }, start: 1 };
  const unrelated: ToolTrace = { ...call, stepId: "discuss", callId: "earlier" };
  const read = () => JSON.parse(readFileSync(join(traceRoot, "steps/save/traces.json"), "utf8")) as ToolTrace[];
  writeStepTraces(traceRoot, "save", [unrelated, call]);
  assert.deepEqual(read(), [call]);
  Object.assign(call, { end: 2, isError: false, result: { content: [] }, restoredResult: { content: [{ type: "text", text: "Actual saved result" }], details: { meeting_id: "observed-meeting" } } });
  writeStepTraces(traceRoot, "save", [unrelated, call]);
  assert.equal(read()[0]!.end, 2);
  assert.deepEqual(read()[0]!.restoredResult, call.restoredResult);
} finally {
  rmSync(traceRoot, { recursive: true });
}
console.log("evaluation E2E storage behavioral checks passed");
