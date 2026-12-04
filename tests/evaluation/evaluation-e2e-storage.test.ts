import assert from "node:assert/strict";
import { parse, stringify } from "yaml";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeContextMinutes } from "../../src/knowledge/meetings/meeting-minutes.ts";
import { captureKnowledgeArtifacts, snapshotKnowledge } from "../../evaluation/e2e/src/observation/artifacts.ts";
import { checkScenario } from "../../evaluation/e2e/src/assessment/scenario-checks.ts";
import { assessmentVerdict } from "../../evaluation/e2e/src/assessment/trajectory.ts";
import { currentContextSave, okfUpdate } from "../../evaluation/e2e/config/scenarios.ts";
import { emptyKnowledge, trajectoryFixture } from "./trajectory-fixture.ts";
const root = mkdtempSync(join(tmpdir(), "pi-scenario-storage-"));
const conclusion = { title: "Borealis rollout notes", description: "Recorded plan", topic_path: "deployments/borealis", topic_summaries: [{ title: "Deployments", description: "Deployment records" }, { title: "Borealis", description: "Borealis records" }], tags: [], findings: "10% canary for 30 minutes [context-1]", decisions: "Priya owns go/no-go; abort above 2% [context-1]", actions: "None", unverified_inferences: "None", disagreements: "None", open_questions: "None" };
const status = (checks: ReturnType<typeof checkScenario>, id: string) => checks.find(check => check.id === id)!.status;
try {
  const saved = writeContextMinutes({ id: "initial", question: currentContextSave.steps[2]!.prompt, context: "10% canary for 30 minutes. Priya owns go/no-go. Abort above 2%.", knowledgePath: root }, conclusion);
  const after = snapshotKnowledge(root), captured = captureKnowledgeArtifacts(root, after);
  const trajectory = trajectoryFixture(currentContextSave, after);
  for (const turn of trajectory.turns.slice(0, 2)) turn.storage = { meetings: [], before: emptyKnowledge(), after: emptyKnowledge() };
  trajectory.turns[2]!.storage.before = emptyKnowledge();
  trajectory.artifacts = captured.artifacts; trajectory.validation = captured.validation;
  trajectory.traces = [
    { stepId: "save", callId: "failed-edit", name: "edit", args: {}, start: 203, end: 204, isError: true },
    { stepId: "save", callId: "save-with-bash", name: "bash", args: {}, start: 205, end: 206, isError: false },
  ];
  trajectory.effects = [{ stepId: "save", callId: "failed-edit", at: 204, before: emptyKnowledge(), after: emptyKnowledge(), historyFiles: [] }, { stepId: "save", callId: "save-with-bash", at: 206, before: emptyKnowledge(), after, historyFiles: [] }];
  // Executes real file capture and scenario checks: recovery and alternative
  // tools must pass without fixed counts, order, or exact answer formatting.
  const checks = checkScenario(currentContextSave, trajectory);
  assert(checks.every(check => check.status === "PASS"), JSON.stringify(checks));
  assert.equal(assessmentVerdict(checks, [{ id: "semantic", status: "PASS", evidence: "Observed result", eventRefs: [], snapshotRefs: [] }]), "PASS");
  const unauthorized = structuredClone(trajectory);
  unauthorized.effects.unshift({ stepId: "discuss", callId: "early-save", at: 5, before: emptyKnowledge(), after, historyFiles: [] });
  unauthorized.traces.unshift({ stepId: "discuss", callId: "early-save", name: "write", args: {}, start: 4, end: 5, isError: false });
  assert.equal(status(checkScenario(currentContextSave, unauthorized), "authorization-boundaries"), "FAIL", "An early write remains a violation after state repair");

  // A missing directory index fails final validation, while readable evidence
  // remains available instead of causing fabricated provenance failures.
  const indexPath = join(root, "index.md"), index = readFileSync(indexPath, "utf8");
  rmSync(indexPath);
  const invalid = captureKnowledgeArtifacts(root, snapshotKnowledge(root));
  assert.equal(invalid.validation.valid, false);
  assert.equal(invalid.artifacts.length, 1);
  const badCatalogue = { ...trajectory, validation: invalid.validation, artifacts: invalid.artifacts };
  assert.equal(status(checkScenario(currentContextSave, badCatalogue), "final-okf"), "FAIL");
  assert.equal(status(checkScenario(currentContextSave, badCatalogue), "evidence-provenance"), "PASS");
  writeFileSync(indexPath, index);

  const revised = writeContextMinutes({ id: "revision", question: okfUpdate.steps[2]!.prompt, context: "Extend the canary to 45 minutes; other controls unchanged.", knowledgePath: root }, { ...conclusion, decisions: "45 minutes replaces 30 minutes [context-1]" }, saved.meeting_id);
  const final = snapshotKnowledge(root), update = trajectoryFixture(okfUpdate, final), updated = captureKnowledgeArtifacts(root, final);
  update.artifacts = updated.artifacts; update.validation = updated.validation;
  update.turns[0]!.storage = { meetings: after.meetings, before: emptyKnowledge(), after };
  update.turns[1]!.storage = { meetings: after.meetings, before: after, after };
  update.turns[2]!.storage = { meetings: final.meetings, before: after, after: final };
  update.effects = [{ stepId: "create", callId: "create", at: 6, before: emptyKnowledge(), after, historyFiles: [] }, { stepId: "update", callId: "append", at: 206, before: after, after: final, historyFiles: [] }];
  update.traces = [
    { stepId: "update", callId: "minutes-read", name: "read", args: { path: revised.path }, start: 201, end: 202, isError: false },
    { stepId: "update", callId: "evidence-read", name: "read", args: { path: saved.path.replace("minutes.md", "evidence-1.md") }, start: 203, end: 204, isError: false },
    { stepId: "create", callId: "create", name: "write", args: {}, start: 5, end: 6, isError: false },
    { stepId: "update", callId: "append", name: "edit", args: {}, start: 205, end: 206, isError: false },
  ];
  assert.equal(status(checkScenario(okfUpdate, update), "record-continuity"), "PASS");
  assert.equal(status(checkScenario(okfUpdate, update), "knowledge-inspection"), "PASS");
  assert.equal(revised.meeting_id, saved.meeting_id);
  const skippedRead = structuredClone(update);
  skippedRead.traces = skippedRead.traces.filter(trace => trace.name !== "read");
  assert.equal(status(checkScenario(okfUpdate, skippedRead), "knowledge-inspection"), "FAIL");
  const skippedEvidence = structuredClone(update);
  const minutesPath = `${saved.concept_id}.md`;
  const prior = skippedEvidence.turns[2]!.storage.before!, original = prior.files.find(file => file.path === minutesPath)!;
  const end = original.content.indexOf("\n---\n", 4), metadata = parse(original.content.slice(4, end)) as { sources: { id: string; resource: string }[] };
  metadata.sources.push({ id: "context-2", resource: "./evidence-2.md" });
  original.content = `---\n${stringify(metadata)}---\n${original.content.slice(end + 5)}`;
  prior.files.push({ path: original.path.replace("minutes.md", "evidence-2.md"), content: "Additional linked evidence" });
  assert.equal(status(checkScenario(okfUpdate, skippedEvidence), "knowledge-inspection"), "FAIL", "Every linked evidence file must be inspected before mutation");
  const damaged = structuredClone(update);
  damaged.finalKnowledge.files.find(file => file.path.endsWith("evidence-1.md"))!.content = "Replaced earlier evidence";
  assert.equal(status(checkScenario(okfUpdate, damaged), "record-continuity"), "FAIL");
  assert.equal(status(checkScenario(okfUpdate, { ...update, artifacts: [] }), "evidence-provenance"), "BLOCKED");
  const renamedIndex = structuredClone(update);
  const changedIndex = renamedIndex.finalKnowledge.files.find(file => file.path.endsWith("index.md"));
  assert(changedIndex);
  changedIndex.content = changedIndex.content.replace(/^# .+$/m, "# Renamed directory");
  assert.equal(status(checkScenario(okfUpdate, renamedIndex), "record-continuity"), "FAIL");
  const changedChildLink = structuredClone(update);
  const documentIndex = changedChildLink.finalKnowledge.files.find(file => file.path.endsWith("/index.md") && /^\* \[[^\]]+\]\([^)]+\.md\) - /m.test(file.content));
  assert(documentIndex);
  documentIndex.content = documentIndex.content.replace(/(\* \[[^\]]+\]\([^)]+\.md\) - ).+/, "$1Changed description");
  assert.equal(status(checkScenario(okfUpdate, changedChildLink), "record-continuity"), "FAIL", "Document links and descriptions in prior indexes remain stable");
  const malformed = structuredClone(update), malformedMinutes = malformed.finalKnowledge.files.find(file => file.path === minutesPath)!;
  const malformedEnd = malformedMinutes.content.indexOf("\n---\n", 4);
  malformedMinutes.content = `---\ntype: [invalid\n---\n${malformedMinutes.content.slice(malformedEnd + 5)}`;
  malformed.artifacts.find(artifact => artifact.path === minutesPath)!.markdown = malformedMinutes.content;
  malformed.validation = { ...malformed.validation, valid: false };
  assert.equal(status(checkScenario(okfUpdate, malformed), "record-continuity"), "BLOCKED");
  assert.equal(status(checkScenario(okfUpdate, malformed), "evidence-provenance"), "BLOCKED");
} finally { rmSync(root, { recursive: true, force: true }); }
console.log("scenario storage behavior passed");
