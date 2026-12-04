import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyKnowledge, trajectoryFixture } from "./trajectory-fixture.ts";
const root = mkdtempSync(join(tmpdir(), "pi-scenario-history-"));
process.env.HOME = root; process.env.USERPROFILE = root;
process.env.PI_CODING_AGENT_DIR = join(root, ".pi/agent");
process.env.MEMORY_DB_PATH = join(root, "memory.db");
delete process.env.PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD;
const config = join(root, ".pi/agent/pi-session-memory/config.json"), knowledgeRoot = join(root, "knowledge");
mkdirSync(join(root, ".pi/agent/pi-session-memory"), { recursive: true });
writeFileSync(config, JSON.stringify({ recallMode: "normal", recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot }));
const { normalWorkflow, discussionWorkflow } = await import("../../evaluation/e2e/config/history-workflows.ts");
const { prepareScenario, prepareStepHistories, inspectHistoryFiles } = await import("../../evaluation/e2e/src/scenarios/fixtures.ts");
const { snapshotIndexedEvidence } = await import("../../evaluation/e2e/src/observation/indexed-evidence.ts");
const { snapshotKnowledge, captureKnowledgeArtifacts } = await import("../../evaluation/e2e/src/observation/artifacts.ts");
const { checkScenario } = await import("../../evaluation/e2e/src/assessment/scenario-checks.ts");
const { recallTurns } = await import("../../src/recall/retriever.ts");
const { getDb } = await import("../../src/history/storage/db.ts");
const { writeTranscriptMinutes, writeMeetingMinutes } = await import("../../src/knowledge/meetings/meeting-minutes.ts");
const { ConsultationObserver } = await import("../../evaluation/e2e/src/observation/consultation-observer.ts");
const { SessionManager, ModelRuntime, ModelRegistry } = await import("@earendil-works/pi-coding-agent");
const conclusion = { title: "Atlas audit retention decisions", description: "Recorded evidence", topic_path: "operations/atlas", topic_summaries: [{ title: "Operations", description: "Operations" }, { title: "Atlas", description: "Atlas" }], tags: [], findings: "Recorded discussion [transcript-1]", decisions: "Recorded decision [transcript-1]", actions: "None", unverified_inferences: "None", disagreements: "None", open_questions: "None" };
const status = (trajectory: Parameters<typeof checkScenario>[1], id: string, scenario = normalWorkflow) => checkScenario(scenario, trajectory).find(check => check.id === id)!.status;
try {
  const histories = prepareScenario(normalWorkflow, root);
  assert.equal(snapshotIndexedEvidence().length, 12);
  assert(!JSON.stringify(snapshotIndexedEvidence()).includes("10 days"));
  const recalled = recallTurns({ entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention" });
  const initial = recalled;
  const selected = [initial[0]!];
  const saved = writeTranscriptMinutes({ id: "initial", question: normalWorkflow.steps[0]!.prompt, evidence: selected, knowledgePath: knowledgeRoot }, conclusion);
  const after = snapshotKnowledge(knowledgeRoot), captured = captureKnowledgeArtifacts(knowledgeRoot, after);
  const trajectory = trajectoryFixture(normalWorkflow, after);
  trajectory.artifacts = captured.artifacts; trajectory.validation = captured.validation; trajectory.indexedTurns = snapshotIndexedEvidence();
  trajectory.turns[2]!.storage.before = after;
  trajectory.traces = [
    { stepId: "review", callId: "recall", name: "recall_memory", args: {}, start: 2, end: 3, isError: false, restoredResult: { content: [], details: { global: { results: initial }, project: { results: [] } } } },
    { stepId: "review", callId: "write", name: "write", args: { path: saved.path }, start: 5, end: 6, isError: false },
  ];
  trajectory.effects = [{ callId: "write", stepId: "review", at: 6, before: emptyKnowledge(), after, historyFiles: inspectHistoryFiles(histories) }];
  // Real indexed history and the production writer execute here. One cited
  // turn is enough; other retrieved turns need not be copied into files.
  assert.equal(status(trajectory, "evidence-provenance"), "PASS");
  const summarized = structuredClone(trajectory), evidence = summarized.artifacts[0]!.evidence[0]!;
  evidence.markdown = "---\ntype: Transcript Evidence\n---\n\nA summary without copied original evidence.";
  summarized.finalKnowledge.files.find(file => file.path === evidence.path)!.content = evidence.markdown;
  for (const effect of summarized.effects) {
    const snapshot = effect.after.files.find(file => file.path === evidence.path);
    if (snapshot) snapshot.content = evidence.markdown;
  }
  assert.equal(status(summarized, "evidence-provenance"), "FAIL");
  const future = structuredClone(trajectory); future.traces[0]!.end = 20;
  assert.equal(status(future, "evidence-provenance"), "FAIL", "Later retrieval must not justify an earlier write");
  histories.push(...prepareStepHistories(normalWorkflow, root, "update"));
  assert.equal(snapshotIndexedEvidence().length, 18);
  writeFileSync(histories[0]!.source, histories[0]!.original + "\n");
  trajectory.turns[2]!.historyFiles = inspectHistoryFiles(histories);
  assert.equal(status(trajectory, "history-integrity"), "FAIL");
  writeFileSync(histories[0]!.source, histories[0]!.original);

  // Execute real private historical sessions; mock only model transport.
  writeFileSync(config, JSON.stringify({ recallMode: "discussion", recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot, consultation: { timeoutMs: 10000 } }));
  const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
  const { createAssistantMessageEventStream } = await import(aiPath);
  let calls = 0;
  const model: any = { id: "test", name: "Test", provider: "scenario-fixture", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
  const provider: any = {
    id: model.provider, name: "Fixture", auth: { apiKey: { name: "Fixture", resolve: async () => ({ auth: { apiKey: "fixture" } }) } }, getModels: () => [model],
    streamSimple() {
      const message = { role: "assistant", content: [{ type: "text", text: `Private answer ${++calls}` }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: "stop", message }); });
      return stream;
    }, stream() { return this.streamSimple(); },
  };
  const runtime = await ModelRuntime.create({ refreshOnCreate: false }); runtime.registerNativeProvider(provider);
  const context: any = { mode: "rpc", model, modelRegistry: new ModelRegistry(runtime), sessionManager: SessionManager.inMemory(root), thinkingLevel: "off" };
  const observer = new ConsultationObserver(histories.slice(0, 2), () => {});
  try {
    const consultation = await observer.runtime.start(initial, discussionWorkflow.steps[0]!.prompt, context);
    const privateTrajectory = { ...trajectory, scenarioId: discussionWorkflow.id, consultation: observer.snapshot() };
    assert.equal(status(privateTrajectory, "participants-released", discussionWorkflow), "FAIL");
    const followUp = await observer.runtime.followUp(consultation.consultation_id!, histories[0]!.sessionId, "Was this proposal final?", context);
    const finished = await observer.runtime.finish(consultation.consultation_id!, context);
    assert.equal(observer.snapshot().agents.reduce((count, agent) => count + agent.requests.length, 0), 3);
    assert(observer.snapshot().agents.every(agent => agent.released));
    const consultationRoot = join(root, "consultation-knowledge");
    writeMeetingMinutes({ id: finished.consultation_id, owner: "main", question: finished.question, knowledgePath: consultationRoot, evidence: finished.evidence, answers: finished.answers, timeoutMs: 10000 }, { ...conclusion, findings: "Private evidence [consultation-1]", decisions: "Private evidence [consultation-2]" });
    const final = snapshotKnowledge(consultationRoot), documents = captureKnowledgeArtifacts(consultationRoot, final);
    privateTrajectory.finalKnowledge = final; privateTrajectory.artifacts = documents.artifacts; privateTrajectory.validation = documents.validation;
    privateTrajectory.consultation = observer.snapshot();
    privateTrajectory.effects = [{ callId: "private-write", stepId: "review", at: 20, before: emptyKnowledge(), after: final, historyFiles: [] }];
    privateTrajectory.traces = [
      { stepId: "review", callId: "consult", name: "recall_memory", args: {}, start: 2, end: 3, isError: false, restoredResult: { content: [], details: { consultation } } },
      { stepId: "review", callId: "private-write", name: "write", args: {}, start: 18, end: 20, isError: false },
      { stepId: "review", callId: "follow", name: "follow_up_session", args: {}, start: 4, end: 5, isError: false, restoredResult: { content: [], details: followUp } },
      { stepId: "review", callId: "finish", name: "finish_session_consultation", args: {}, start: 6, end: 7, isError: false, restoredResult: { content: [], details: finished } },
    ];
    assert.equal(status(privateTrajectory, "evidence-provenance", discussionWorkflow), "PASS");
    const leak = structuredClone(privateTrajectory);
    leak.consultation.agents[0]!.requests.push({ question: leak.consultation.agents[1]!.requests[0]!.answer!, start: Date.now() + 100 });
    assert.equal(status(leak, "participant-privacy", discussionWorkflow), "FAIL");
    const futureAnswer = structuredClone(leak);
    futureAnswer.consultation.agents[0]!.requests.at(-1)!.start = futureAnswer.consultation.agents[1]!.requests[0]!.end! - 1;
    assert.equal(status(futureAnswer, "participant-privacy", discussionWorkflow), "PASS");
    assert.equal(saved.meeting_id, trajectory.artifacts[0]!.meetingId);
  } finally { await observer.runtime.close(); }
} finally { getDb().close(); rmSync(root, { recursive: true }); }
console.log("whole-scenario history and consultation behavior passed");
