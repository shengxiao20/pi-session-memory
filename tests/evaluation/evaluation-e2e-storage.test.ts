import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeContextMinutes } from "../../src/knowledge/meetings/meeting-minutes.ts";
import {
  captureKnowledgeArtifacts,
  snapshotKnowledge,
} from "../../evaluation/e2e/src/observation/artifacts.ts";

const root = mkdtempSync(join(tmpdir(), "pi-e2e-artifacts-"));
const conclusion = {
  title: "Borealis rollout notes",
  description: "Recorded plan",
  topic_path: "deployments/borealis",
  topic_summaries: [
    { title: "Deployments", description: "Deployment records" },
    { title: "Borealis", description: "Borealis records" },
  ],
  tags: [],
  findings: "Current context was supplied.",
  decisions: "The rollout plan was saved.",
  actions: "None",
  unverified_inferences: "None",
  disagreements: "None",
  open_questions: "None",
};
try {
  writeContextMinutes(
    {
      id: "fixture-save",
      question: "Save the supplied context.",
      context: "A fixture context for artifact capture.",
      knowledgePath: root,
    },
    conclusion,
  );
  const snapshot = snapshotKnowledge(root);
  const captured = captureKnowledgeArtifacts(root, snapshot);
  assert.equal(captured.validation.valid, true);
  assert.equal(captured.artifacts.length, 1);

  // Required behavior: retain readable artifacts when an unrelated catalogue
  // index is invalid. Executes the real capture path; catches lost raw output.
  const indexPath = join(root, "index.md");
  rmSync(indexPath);
  const invalid = captureKnowledgeArtifacts(root, snapshotKnowledge(root));
  assert.equal(invalid.validation.valid, false);
  assert.equal(invalid.artifacts.length, 1);
  assert.equal(invalid.artifacts[0]!.meetingId, captured.artifacts[0]!.meetingId);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log("E2E artifact capture behavior passed");
