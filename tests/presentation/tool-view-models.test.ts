import assert from "node:assert/strict";
import { toAgentConsultationAnswer, toAgentConsultationFinish, toAgentConsultationStart } from "../../src/contracts/agent/consultation.ts";
import type { RecallTurnResult } from "../../src/contracts/domain/history.ts";
import type { OkfValidationResult } from "../../src/knowledge/okf/okf-validation.ts";
import type { OntologyFilesReport } from "../../src/ontology/ontology-file-validation.ts";
import {
  toCompactedHistoryReadViewModel,
  toCompactedHistorySearchViewModel,
} from "../../src/presentation/view-models/compacted-history.ts";
import {
  toOkfValidationViewModel,
  toOntologyValidationViewModel,
} from "../../src/presentation/view-models/validation.ts";

const okfResult: OkfValidationResult = {
  scope: "catalogue",
  checked: 4,
  valid: false,
  issues: [
    { severity: "error", path: "a.md", message: "missing field" },
    { severity: "warning", path: "b.md", message: "short description" },
    { severity: "error", path: "c.md", message: "invalid link" },
    { severity: "warning", path: "d.md", message: "unused tag" },
  ],
  truncated: false,
};
const okfView = toOkfValidationViewModel(okfResult);
assert.equal(okfView.checked, 4);
assert.equal(okfView.errors, 2);
assert.equal(okfView.warnings, 2);
assert.equal(okfView.issues.length, 3);
assert.equal(okfView.previewTruncated, true, "collapsed details signal omitted issue previews");
assert.equal(okfView.sourceTruncated, false);

const term = (value: string) => ({ type: "NamedNode", value });
const ontologyResult: OntologyFilesReport = {
  checked: 1,
  valid: false,
  results: [{
    path: "people.ttl",
    valid: false,
    validation: {
      conforms: false,
      targeted_nodes: 2,
      truncated: false,
      results: [
        {
          focus: term("https://example.test/Alice"),
          shape: term("https://example.test/PersonShape"),
          constraint: term("https://example.test/MinCount"),
          severity: term("http://www.w3.org/ns/shacl#Violation"),
          messages: ["Name is required"],
        },
        {
          focus: term("https://example.test/Bob"),
          shape: term("https://example.test/PersonShape"),
          constraint: term("https://example.test/Warning"),
          severity: term("http://www.w3.org/ns/shacl#Warning"),
          messages: ["Review the optional label"],
        },
      ],
    },
  }],
};
const ontologyView = toOntologyValidationViewModel(ontologyResult);
assert.equal(ontologyView.errors, 1);
assert.equal(ontologyView.warnings, 1);
assert.equal(ontologyView.issues[0].path, "people.ttl");

const searchView = toCompactedHistorySearchViewModel({
  session_id: "session-1",
  compaction_id: "compaction-1",
  query: "needle",
  offset: 0,
  total_matches: 3,
  next_offset: 2,
  matches: [
    { entry_id: "entry-1", role: "user", timestamp: "2026-01-01", view: "original", excerpt: "needle" },
    { entry_id: "entry-2", role: "assistant", timestamp: "2026-01-02", view: "original", excerpt: "needle" },
  ],
});
assert.deepEqual(searchView, {
  kind: "search",
  total_matches: 3,
  returned: 2,
  next_offset: 2,
});
const readView = toCompactedHistoryReadViewModel({
  session_id: "session-1",
  compaction_id: "compaction-1",
  entry_id: "entry-1",
  before: 0,
  after: 0,
  offset: 0,
  total_chars: 9000,
  next_offset: 8000,
  entries: [{ entry_id: "entry-1", role: "user", timestamp: "2026-01-01", view: "original" }],
  text: "large retrieved history text",
});
assert.equal(readView.total_chars, 9000);
assert.equal(readView.next_offset, 8000);
assert.equal("text" in readView, false, "tool details do not duplicate retrieved history text");

const answer = {
  sessionId: "pi:session-1",
  question: "Why?",
  answer: "Because.",
  messageIds: ["opaque-pi-message"],
  source_id: "consultation-1",
  follow_up_args: { consultation_id: "consultation", session_id: "pi:session-1" },
};
const answerDto = toAgentConsultationAnswer(answer);
assert.equal("messageIds" in answerDto, false);
assert.equal(answerDto.source_id, "consultation-1");
assert.deepEqual(answerDto.follow_up_args, answer.follow_up_args);
assert.equal("status" in toAgentConsultationStart({ consultation_id: "consultation", answers: [answer] }), false);
const turn: RecallTurnResult = {
  turn_id: "turn-1",
  session_id: "pi:session-1",
  turn_index: 3,
  source: "pi",
  cwd: "/project",
  ts: 1,
  user_text: "Question",
  reply_text: "Answer",
  score: 12,
};
const finishDto = toAgentConsultationFinish({
  status: "finished",
  consultation_id: "consultation",
  question: "Why?",
  answers: [answer],
  evidence: [turn],
});
assert.equal("messageIds" in finishDto.answers[0], false);
assert.equal("score" in finishDto.evidence[0], false, "retrieval ranking does not accompany transcript evidence");
console.log("tool-view-models.test.ts: compact details and model-facing projections passed");
