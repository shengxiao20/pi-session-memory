import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { ToolTrace } from "../../evaluation/e2e/src/assessment/checks.ts";
import type { ScenarioStep } from "../../evaluation/e2e/src/scenarios/scenario.ts";
import { writeMeetingMinutes } from "../../src/knowledge/meetings/meeting-minutes.ts";

const root = mkdtempSync(join(tmpdir(), "pi-e2e-history-"));
process.env.HOME = root;
process.env.USERPROFILE = root;
process.env.PI_CODING_AGENT_DIR = join(root, ".pi/agent");
process.env.MEMORY_DB_PATH = join(root, "memory.db");
delete process.env.PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD;
const configPath = join(root, ".pi/agent/pi-session-memory/config.json");
mkdirSync(join(root, ".pi/agent/pi-session-memory"), { recursive: true });
const knowledgeRoot = join(root, "normal-knowledge");
const configure = (mode: "normal" | "discussion", knowledgePath: string) => writeFileSync(configPath, JSON.stringify({ recallMode: mode, recallLimit: 20, jevEnable: false, knowledgePath, ...(mode === "discussion" ? { consultation: { timeoutMs: 10000 } } : {}) }));
configure("normal", knowledgeRoot);
const { normalWorkflow, discussionWorkflow } = await import("../../evaluation/e2e/config/history-workflows.ts");
const { validateScenario } = await import("../../evaluation/e2e/src/scenarios/scenario.ts");
const { prepareScenario, prepareStepHistories, inspectHistoryFiles } = await import("../../evaluation/e2e/src/scenarios/fixtures.ts");
const { checkStep, readFrontmatter } = await import("../../evaluation/e2e/src/assessment/checks.ts");
const { readSavedArtifact, snapshotKnowledge } = await import("../../evaluation/e2e/src/observation/artifacts.ts");
const { buildJudgeInput } = await import("../../evaluation/e2e/src/assessment/judge.ts");
const { recallTurns } = await import("../../src/recall/retriever.ts");
const { getDb, getHistoryStats, upsertSession, upsertTurn } = await import("../../src/history/storage/db.ts");
const { snapshotIndexedEvidence } = await import("../../evaluation/e2e/src/observation/indexed-evidence.ts");
const { writeTranscriptMinutes } = await import("../../src/knowledge/meetings/meeting-minutes.ts");
const { inspectMemoryKnowledge, readMemoryKnowledge } = await import("../../src/knowledge/memory-knowledge.ts");
const { validateOkf } = await import("../../src/knowledge/okf/okf-validation.ts");
const { renderConcept } = await import("../../src/knowledge/okf/okf-frontmatter.ts");
const { ConsultationObserver } = await import("../../evaluation/e2e/src/observation/consultation-observer.ts");
const { loadReportScenario } = await import("../../evaluation/e2e/src/report/report-data.ts");
const { checkEvidence, judgeEvidence } = await import("../../evaluation/e2e/src/report/report-evidence.ts");

const conclusion = {
  title: "Atlas audit retention decisions", topic_path: "operations/atlas-audit-retention",
  topic_summaries: [{ title: "Operations", description: "Operational decisions and their supporting evidence." }, { title: "Atlas audit retention", description: "Atlas retention decisions and superseded proposals." }],
  tags: [], description: "Retention decisions supported by historical evidence.",
  findings: "The provisional proposal was 14 days [transcript-2].", decisions: "Use 7 days [transcript-1].",
  unverified_inferences: "None", disagreements: "None", open_questions: "None", actions: "None",
};
const nativeRecall = () => recallTurns({ entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention" });
const traceList = (step: ScenarioStep) => {
  const traces: ToolTrace[] = [];
  return {
    traces,
    add(name: string, args: Record<string, unknown>, details?: unknown) {
      traces.push({ stepId: step.id, callId: `${step.id}-${traces.length}`, name, args, start: traces.length * 2 + 1, end: traces.length * 2 + 2, isError: false, restoredResult: { content: [], details } });
    },
    catalogue(meetingId?: string) {
      if (meetingId) {
        const target = readMemoryKnowledge(meetingId);
        this.add("read", { path: target.path }, target);
        return target;
      }
      return inspectMemoryKnowledge();
    },
  };
};
const passed = (checks: ReturnType<typeof checkStep>, id: string) => checks.find(check => check.id === id)?.passed;

try {
  // Required: stage real indexed history at its declared boundary. Executes
  // prepareScenario/prepareStepHistories and SQLite retrieval. Detects early
  // revision leakage, missing turns, or histories that cannot pass threshold 5.
  assert.doesNotThrow(() => validateScenario(normalWorkflow));
  assert.doesNotThrow(() => validateScenario(discussionWorkflow));
  assert.throws(() => validateScenario({ ...normalWorkflow, fixtures: [], steps: [normalWorkflow.steps[1]!] }));
  assert.throws(() => validateScenario({ ...normalWorkflow, fixtures: normalWorkflow.fixtures.map(fixture => ({ ...fixture, beforeStep: "update" })), steps: [normalWorkflow.steps[2]!] }));
  assert.throws(() => validateScenario({ ...discussionWorkflow, fixtures: discussionWorkflow.fixtures.map(fixture => ({ ...fixture, turns: fixture.turns.slice(0, 5) })) }));
  const histories = prepareScenario(normalWorkflow, root);
  assert.equal(getHistoryStats().sessions, 2);
  assert.equal(getHistoryStats().turns, 12);
  const initialTurns = nativeRecall();
  assert.equal(initialTurns.length, 12);
  assert(!JSON.stringify(initialTurns).includes("10 days"));
  assert(histories.every(history => history.turnIds.length === 6));
  const review = normalWorkflow.steps[0]!;
  // Required: each Judge sees only available fixtures and frozen dialogue.
  // Executes buildJudgeInput. Detects handing the later 10-day revision to the
  // initial Judge, or retaining mutable references to the supplied dialogue.
  const dialogue = [{ stepId: review.id, question: review.prompt, answer: "A saved decision" }];
  const input = buildJudgeInput(review, { fixtures: normalWorkflow.fixtures, dialogue, executions: [], storage: { meetings: [] }, finalAnswer: dialogue[0]!.answer });
  assert.deepEqual(input.fixtures.map(fixture => fixture.id), ["proposal", "decision"]);
  dialogue[0]!.answer = "A later mutation";
  assert.equal(input.dialogue[0]!.answer, "A saved decision");

  // Required: grade the real transcript writer, exact saved-knowledge reuse,
  // then a historical append with an optional target read before fresh recall.
  // Executes publication/read APIs and checkStep. Detects rejection of that
  // read, context-only append grading, duplicate meetings, lost prior evidence,
  // or an unnecessary recall during saved-document reuse.
  const before = snapshotKnowledge(knowledgeRoot);
  const creation = traceList(review);
  creation.catalogue();
  creation.add("recall_memory", { entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention", question: review.prompt }, { mode: "transcript", recallMode: "normal", global: { results: initialTurns }, project: { results: [] } });
  const saved = writeTranscriptMinutes({ id: "native-review", question: review.prompt, evidence: initialTurns, knowledgePath: knowledgeRoot }, conclusion);
  creation.add("write", { path: saved.path, content: saved.markdown }, { path: saved.path });
  const savedValidation = validateOkf(knowledgeRoot, "document", relative(knowledgeRoot, saved.path));
  creation.add("validate_okf", { scope: "document", path: relative(knowledgeRoot, saved.path) }, savedValidation);
  const original = readSavedArtifact(saved, knowledgeRoot);
  const after = snapshotKnowledge(knowledgeRoot);
  const runtime = { historyFiles: inspectHistoryFiles(histories), consultation: { selected: [], agents: [] }, indexedTurns: snapshotIndexedEvidence() };
  assert(checkStep(review, creation.traces, `Saved ${original.path}`, original, { before, after, meetings: after.meetings }, runtime).every(check => check.passed));
  // Required: native evidence copies returned turns without writer-specific
  // headings or metadata. Executes checkStep; summaries and invented IDs fail.
  const sessionIds = [...new Set(initialTurns.map(turn => turn.session_id))];
  const nativeArtifact = { ...original, evidence: original.evidence.map((document, index) => ({ ...document,
    markdown: renderConcept({ type: "Transcript Evidence" }, initialTurns.filter(turn => turn.session_id === sessionIds[index]).map(turn => `${turn.turn_id}\n\n${turn.user_text}\n\n${turn.reply_text}`).join("\n\n")),
  })) };
  const nativeChecks = (saved: typeof nativeArtifact) => checkStep(review, creation.traces, `Saved ${saved.path}`, saved, { before, after, meetings: after.meetings }, runtime);
  assert.equal(passed(nativeChecks(nativeArtifact), "transcript-provenance"), true);
  const partialArtifact = { ...nativeArtifact, evidence: nativeArtifact.evidence.map((document, index) => {
    const turn = initialTurns.find(turn => turn.session_id === sessionIds[index])!;
    return { ...document, markdown: renderConcept({ type: "Transcript Evidence", sources: [{ id: turn.turn_id, resource: "native:history" }] }, `${turn.user_text}\n\n${turn.reply_text}`) };
  }) };
  assert.equal(passed(nativeChecks(partialArtifact), "transcript-provenance"), false);
  const repeatedRecall = creation.traces.flatMap(trace => trace.name === "recall_memory" ? [trace, { ...trace, callId: "second-recall", start: trace.end! + 1, end: trace.end! + 2, restoredResult: { content: [], details: { mode: "transcript", recallMode: "normal", global: { results: [...initialTurns].reverse() }, project: { results: [] } } } }] : [{ ...trace, start: trace.start + 2, end: trace.end! + 2 }]);
  assert.equal(passed(checkStep(review, repeatedRecall, `Saved ${nativeArtifact.path}`, nativeArtifact, { before, after, meetings: after.meetings }, runtime), "transcript-provenance"), true);
  const summary = { ...nativeArtifact, evidence: nativeArtifact.evidence.map(document => ({ ...document, markdown: renderConcept({ type: "Transcript Evidence" }, "The final period is 7 days.") })) };
  assert.equal(passed(nativeChecks(summary), "transcript-provenance"), false);
  const invented = { ...nativeArtifact, evidence: nativeArtifact.evidence.map(document => ({ ...document, markdown: `${document.markdown}\npi:invented-session:invented-turn\n` })) };
  assert.equal(passed(nativeChecks(invented), "transcript-provenance"), false);
  const reuse = normalWorkflow.steps[1]!;
  const reading = traceList(reuse);
  reading.catalogue(original.meetingId);
  const read = readMemoryKnowledge(original.meetingId);
  const reused = readSavedArtifact(read, knowledgeRoot);
  const readStorage = { existing: original, before: after, after: snapshotKnowledge(knowledgeRoot), meetings: after.meetings };
  const reuseChecks = checkStep(reuse, reading.traces, read.markdown, reused, readStorage);
  assert(reuseChecks.every(check => check.passed), JSON.stringify(reuseChecks.filter(check => !check.passed)));
  assert.equal(passed(checkStep(reuse, reading.traces, `Read ${reused.path}`, reused, readStorage), "final-is-saved-document"), false);
  assert.equal(passed(checkStep(reuse, reading.traces, `\`\`\`markdown\n${reused.markdown}\`\`\``, reused, readStorage), "final-is-saved-document"), false);
  reading.add("recall_memory", {});
  assert.equal(passed(checkStep(reuse, reading.traces, read.markdown, reused, readStorage), "forbidden:recall_memory"), false);
  assert.equal(passed(checkStep(reuse, reading.traces.slice(0, -1), read.markdown, reused, { ...readStorage, after: { ...after, files: after.files.slice(1) } }), "knowledge-unchanged"), false);

  histories.push(...prepareStepHistories(normalWorkflow, root, "update"));
  assert.equal(getHistoryStats().turns, 18);
  const revisedTurns = nativeRecall();
  const update = normalWorkflow.steps[2]!;
  const updating = traceList(update);
  updating.catalogue(original.meetingId);
  updating.add("recall_memory", { entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention", question: update.prompt }, { mode: "transcript", recallMode: "normal", global: { results: revisedTurns }, project: { results: [] } });
  const updated = writeTranscriptMinutes({ id: "new-history", question: update.prompt, evidence: revisedTurns, knowledgePath: knowledgeRoot }, { ...conclusion, findings: "The storage budget increased [transcript-1].", decisions: "The latest final period is 10 days [transcript-1]." }, original.meetingId);
  updating.add("write", { path: updated.path, content: updated.markdown }, { path: updated.path });
  const updateValidation = validateOkf(knowledgeRoot, "document", relative(knowledgeRoot, updated.path));
  updating.add("validate_okf", { scope: "document", path: relative(knowledgeRoot, updated.path) }, updateValidation);
  const revised = readSavedArtifact(updated, knowledgeRoot);
  const final = snapshotKnowledge(knowledgeRoot);
  const updateStorage = { existing: original, before: after, after: final, meetings: final.meetings };
  const updateRuntime = { ...runtime, historyFiles: inspectHistoryFiles(histories), indexedTurns: snapshotIndexedEvidence() };
  assert(checkStep(update, updating.traces, `Updated ${revised.path}`, revised, updateStorage, updateRuntime).every(check => check.passed));
  const corrupt = { ...revised, evidence: revised.evidence.map((document, index) => index === original.evidence.length ? { ...document, markdown: document.markdown.replace(revisedTurns[0]!.turn_id, "foreign-turn") } : document) };
  assert.equal(passed(checkStep(update, updating.traces, updated.markdown, corrupt, updateStorage, updateRuntime), "transcript-provenance"), false);
  // Required: actual indexed turns may come from a non-fixture session. The
  // independent fixture check still requires all prepared histories.
  const extra = { ...revisedTurns[0]!, session_id: "pi:current-evaluation", turn_id: "pi:current-evaluation:read-turn", user_text: "Read the saved document.", reply_text: "Saved document read." };
  upsertSession({ session_id: extra.session_id, source: "pi", cwd: root, started_at: extra.ts, model_id: null, jsonl_path: join(root, "current-evaluation.jsonl") });
  upsertTurn({ ...extra, tool_names: '["read"]', user_message_id: "read-turn" });
  const withReturned = (returned: typeof revisedTurns) => updating.traces.map(trace => trace.name === "recall_memory" ? { ...trace, restoredResult: { content: [], details: { mode: "transcript", recallMode: "normal", global: { results: returned }, project: { results: [] } } } } : trace);
  const indexedRuntime = { ...updateRuntime, indexedTurns: snapshotIndexedEvidence() };
  const indexChecks = (returned: typeof revisedTurns) => checkStep(update, withReturned(returned), `Updated ${revised.path}`, revised, updateStorage, indexedRuntime);
  const extraChecks = indexChecks([...revisedTurns, extra]);
  assert.equal(passed(extraChecks, "indexed-evidence"), true);
  assert.equal(passed(extraChecks, "both-fixtures-retrieved"), true);
  assert.equal(passed(indexChecks([...revisedTurns, { ...extra, turn_id: "pi:current-evaluation:missing-turn" }]), "indexed-evidence"), false);
  assert.equal(passed(indexChecks([...revisedTurns, { ...extra, session_id: histories[0]!.sessionId }]), "indexed-evidence"), false);
  assert.equal(passed(indexChecks([...revisedTurns, { ...extra, reply_text: "Invented indexed reply." }]), "indexed-evidence"), false);
  const omitted = indexChecks(revisedTurns.filter(turn => turn.session_id !== histories[0]!.sessionId));
  assert.equal(passed(omitted, "indexed-evidence"), true);
  assert.equal(passed(omitted, "both-fixtures-retrieved"), false);
  writeFileSync(histories[0]!.source, histories[0]!.original + "\n");
  assert.equal(passed(checkStep(update, updating.traces, updated.markdown, revised, updateStorage, { ...runtime, historyFiles: inspectHistoryFiles(histories) }), "historical-files-unchanged"), false);
  writeFileSync(histories[0]!.source, histories[0]!.original);

  // Required: the preset selector still executes real historical Agents and
  // releases them after saving. Executes ConsultationObserver, the production
  // runtime/factory, SDK sessions, and writer. Mock only model transport.
  const { SessionManager, ModelRuntime, ModelRegistry } = await import("@earendil-works/pi-coding-agent");
  const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
  const { createAssistantMessageEventStream } = await import(aiPath);
  let requests = 0;
  const model: any = { id: "test", name: "Test", provider: "e2e-native", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
  const provider: any = {
    id: model.provider, name: "Test", auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } }, getModels: () => [model],
    streamSimple() {
      const message = { role: "assistant", content: [{ type: "text", text: `Private historical answer ${++requests}` }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 10, totalTokens: 135, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: "stop", message }); });
      return stream;
    },
    stream() { return this.streamSimple(); },
  };
  const modelRuntime = await ModelRuntime.create({ refreshOnCreate: false });
  modelRuntime.registerNativeProvider(provider);
  const context: any = { mode: "rpc", model, modelRegistry: new ModelRegistry(modelRuntime), sessionManager: SessionManager.inMemory(root), thinkingLevel: "off" };
  const discussionRoot = join(root, "discussion-knowledge");
  configure("discussion", discussionRoot);
  const selectedHistories = histories.slice(0, 2);
  // Required: real in-memory participants and follow-ups retain step-local
  // usage without counting their copied history. Executes the production
  // factory through the e2e observer; only model transport is mocked.
  const { MetricsCollector, summarizeUsage } = await import("../../evaluation/e2e/src/observation/metrics.ts");
  const metrics = new MetricsCollector(() => {});
  metrics.beginStep("review");
  const observer = new ConsultationObserver(selectedHistories, () => {}, metrics);
  const step = discussionWorkflow.steps[0]!;
  const calls = traceList(step);
  const discussionBefore = snapshotKnowledge(discussionRoot);
  calls.catalogue();
  const consultation = await observer.runtime.start(initialTurns, step.prompt, context);
  assert.equal(consultation.status, "active");
  assert.throws(() => observer.reset());
  const frozen = observer.snapshot();
  calls.add("recall_memory", { entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention", question: step.prompt }, { mode: "consultation", recallMode: "discussion", consultation });
  const followQuestion = "Was the 14-day proposal a final decision?";
  const answer = await observer.runtime.followUp(consultation.consultation_id!, histories[0]!.sessionId, followQuestion, context);
  calls.add("follow_up_session", { consultation_id: consultation.consultation_id, session_id: histories[0]!.sessionId, question: followQuestion }, answer);
  const finished = await observer.runtime.finish(consultation.consultation_id!, context);
  calls.add("finish_session_consultation", { consultation_id: consultation.consultation_id }, finished);
  assert.deepEqual(snapshotKnowledge(discussionRoot), discussionBefore, "finishing consultation does not write files");
  const firstMinutes = writeMeetingMinutes({ id: finished.consultation_id, owner: "main", question: finished.question,
    knowledgePath: discussionRoot, evidence: finished.evidence, answers: finished.answers, timeoutMs: 10000 },
  { ...conclusion, findings: "The earlier proposal was provisional [consultation-1].", decisions: "Use the final historical decision [consultation-2]." });
  const artifact = readSavedArtifact(firstMinutes, discussionRoot);
  calls.add("write", { path: firstMinutes.path, content: firstMinutes.markdown }, { path: firstMinutes.path });
  const firstValidation = validateOkf(discussionRoot, "document", relative(discussionRoot, firstMinutes.path));
  calls.add("validate_okf", { scope: "document", path: relative(discussionRoot, firstMinutes.path) }, firstValidation);
  const discussionAfter = snapshotKnowledge(discussionRoot);
  const observed = observer.snapshot();
  const storage = { before: discussionBefore, after: discussionAfter, meetings: discussionAfter.meetings };
  const nativeState = { historyFiles: inspectHistoryFiles(histories.slice(0, 2)), consultation: observed, indexedTurns: snapshotIndexedEvidence() };
  const checks = checkStep(step, calls.traces, `Saved ${artifact.path}`, artifact, storage, nativeState);
  assert(checks.every(check => check.passed), JSON.stringify(checks.filter(check => !check.passed)));
  // Required: copied private answers retain source identity without fixed
  // headings. Executes real finish results through the provenance checker.
  const nativeConsultation = { ...artifact, evidence: artifact.evidence.map((document, index) => ({ ...document,
    markdown: renderConcept({ type: "Consultation Evidence" }, `${finished.answers[index]!.question}\n\n${finished.answers[index]!.answer}`),
  })) };
  const provenance = (saved: typeof artifact) => passed(checkStep(step, calls.traces, `Saved ${saved.path}`, saved, storage, nativeState), "consultation-provenance");
  assert.equal(provenance(nativeConsultation), true);
  const earlyAnswers = { ...nativeConsultation, evidence: nativeConsultation.evidence.map((document, index) => ({ ...document,
    markdown: renderConcept({ type: "Consultation Evidence" }, `${index < consultation.answers.length ? consultation.answers[index]!.question : finished.answers[index]!.question}\n\n${finished.answers[index]!.answer}`),
  })) };
  assert.equal(provenance(earlyAnswers), true);
  const substituted = { ...nativeConsultation, evidence: nativeConsultation.evidence.map((document, index) => index === 0 ? { ...document, markdown: renderConcept({ type: "Consultation Evidence" }, `${finished.answers[0]!.question}\n\nA summary of the answer.`) } : document) };
  assert.equal(provenance(substituted), false);
  const wrongSources = { ...nativeConsultation, markdown: artifact.markdown.replaceAll("consultation-1", "transcript-1") };
  assert.equal(provenance(wrongSources), false);
  const swappedSources = { ...nativeConsultation, markdown: artifact.markdown.replaceAll("consultation-1", "TEMP").replaceAll("consultation-2", "consultation-1").replaceAll("TEMP", "consultation-2") };
  assert.equal(provenance(swappedSources), false);
  assert.equal(frozen.agents.reduce((count, agent) => count + agent.requests.length, 0), 2);
  assert.equal(observed.agents.reduce((count, agent) => count + agent.requests.length, 0), 3);
  assert(observed.agents.every(agent => agent.released));
  metrics.completeStep();
  const measured = metrics.snapshot();
  assert.equal(measured.requests.length, 3);
  assert(measured.requests.every(request => request.role === "consultation"));
  assert.deepEqual(measured.requests.map(request => request.participantId).sort(), [histories[0]!.sessionId, histories[0]!.sessionId, histories[1]!.sessionId].sort());
  assert.equal(summarizeUsage(measured.requests).totalTokens, 405);
  const leaked = structuredClone(observed);
  leaked.agents[0]!.requests[0]!.question += leaked.agents[1]!.requests[0]!.answer;
  assert.equal(passed(checkStep(step, calls.traces, artifact.markdown, artifact, storage, { ...nativeState, consultation: leaked }), "participant-privacy"), false);
  const unreleased = structuredClone(observed);
  unreleased.agents[0]!.released = false;
  assert.equal(passed(checkStep(step, calls.traces, artifact.markdown, artifact, storage, { ...nativeState, consultation: unreleased }), "participants-released"), false);
  assert.equal(passed(checkStep(step, calls.traces.map(trace => trace.name === "follow_up_session" ? { ...trace, args: { ...trace.args, session_id: histories[1]!.sessionId } } : trace), artifact.markdown, artifact, storage, nativeState), "private-follow-up"), false);
  observer.reset();
  assert.equal(observer.snapshot().agents.length, 0);
  // Required: Discussion append preserves original evidence while grading
  // only the new private answers. Exercises the real runtime/writer and the
  // append source scope. Detects mixing old answers into new provenance.
  selectedHistories.push(histories[2]!);
  const appendStep = discussionWorkflow.steps[2]!;
  const appendCalls = traceList(appendStep);
  appendCalls.catalogue(artifact.meetingId);
  metrics.beginStep(appendStep.id);
  const next = await observer.runtime.start(revisedTurns, appendStep.prompt, context);
  appendCalls.add("recall_memory", { entities: ["Atlas audit retention"], primary_entity: "Atlas audit retention", question: appendStep.prompt }, { mode: "consultation", recallMode: "discussion", consultation: next });
  const nextQuestion = "Does the new final decision supersede the earlier final period?";
  const nextAnswer = await observer.runtime.followUp(next.consultation_id!, histories[2]!.sessionId, nextQuestion, context);
  appendCalls.add("follow_up_session", { consultation_id: next.consultation_id, session_id: histories[2]!.sessionId, question: nextQuestion }, nextAnswer);
  const appended = await observer.runtime.finish(next.consultation_id!, context);
  appendCalls.add("finish_session_consultation", { consultation_id: next.consultation_id }, appended);
  assert.deepEqual(snapshotKnowledge(discussionRoot), discussionAfter, "finishing follow-up returns evidence without writing files");
  const appendedMinutes = writeMeetingMinutes({ id: appended.consultation_id, owner: "main", question: appended.question,
    knowledgePath: discussionRoot, evidence: appended.evidence, answers: appended.answers, timeoutMs: 10000 },
  { ...conclusion, findings: "A later historical decision changed the period [consultation-1].", decisions: "Use the latest decision [consultation-1]." }, artifact.meetingId);
  const appendedArtifact = readSavedArtifact(appendedMinutes, discussionRoot);
  appendCalls.add("write", { path: appendedMinutes.path, content: appendedMinutes.markdown }, { path: appendedMinutes.path });
  const appendedValidation = validateOkf(discussionRoot, "document", relative(discussionRoot, appendedMinutes.path));
  appendCalls.add("validate_okf", { scope: "document", path: relative(discussionRoot, appendedMinutes.path) }, appendedValidation);
  const appendedSnapshot = snapshotKnowledge(discussionRoot);
  const appendChecks = checkStep(appendStep, appendCalls.traces, `Updated ${appendedArtifact.path}`, appendedArtifact, { existing: artifact, before: discussionAfter, after: appendedSnapshot, meetings: appendedSnapshot.meetings }, { historyFiles: inspectHistoryFiles(histories), consultation: observer.snapshot(), indexedTurns: snapshotIndexedEvidence() });
  assert(appendChecks.every(check => check.passed), JSON.stringify(appendChecks.filter(check => !check.passed)));
  assert.equal(artifact.evidence.length, 3);
  assert.equal(appendedArtifact.evidence.length, 7);
  metrics.completeStep();
  assert.equal(metrics.snapshot().requests.length, 4);
  assert.equal(measured.requests.length, 3);
  // Required: a registered extension stream also records each participant
  // once. This SDK path bypasses the native provider stream.
  context.modelRegistry.registerProvider(model.provider, { api: model.api, apiKey: "fixture-only", streamSimple: provider.streamSimple.bind(provider) });
  observer.reset();
  metrics.beginStep("configured-stream");
  await observer.runtime.start(revisedTurns, appendStep.prompt, context);
  await observer.runtime.close();
  metrics.completeStep();
  assert.equal(metrics.snapshot().requests.length, 3);
  assert.equal(summarizeUsage(metrics.snapshot().requests).totalTokens, 405);

  // Required: retained observations and exact consultation citations remain
  // usable offline. Executes the report loader and evidence resolver. Detects
  // dropped private executions or a citation linked to the wrong evidence file.
  const reportRoot = join(root, "report");
  const directory = join(reportRoot, "steps/review");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(reportRoot, "scenario.json"), JSON.stringify(discussionWorkflow));
  writeFileSync(join(reportRoot, "summary.json"), JSON.stringify({ status: "ERROR", agent: "test/agent", judge: "test/judge" }));
  writeFileSync(join(directory, "consultation.json"), JSON.stringify(observed));
  writeFileSync(join(directory, "checks.json"), JSON.stringify(checks));
  writeFileSync(join(directory, "traces.json"), JSON.stringify(calls.traces));
  writeFileSync(join(directory, "artifact.json"), JSON.stringify(artifact));
  const appendDirectory = join(reportRoot, "steps/update");
  mkdirSync(appendDirectory, { recursive: true });
  writeFileSync(join(appendDirectory, "checks.json"), JSON.stringify(appendChecks));
  const reportScenario = loadReportScenario(reportRoot);
  const report = reportScenario.steps[0]!;
  assert.equal(reportScenario.steps[2]!.checks.find(check => check.id === "native-read")?.status, "PASS");
  assert.deepEqual(report.consultation, observed);
  const reusedReport = { ...report, answer: "Read the saved file.", storage: { existing: artifact, meetings: discussionAfter.meetings } };
  const reuseFailure = checkEvidence({ id: "reused-saved-document", rule: "", status: "FAIL", evidence: "" }, reusedReport);
  assert.equal(reuseFailure.conflict, undefined);
  const reuseSuccess = checkEvidence({ id: "reused-saved-document", rule: "", status: "PASS", evidence: "" }, { ...reusedReport, answer: artifact.markdown });
  assert.equal(reuseSuccess.conflict, undefined);
  const evidence = checkEvidence(report.checks.find(check => check.id === "real-historical-agents")!, report);
  assert.deepEqual(JSON.parse(evidence.details![0]!.text), observed);
  const source = (readFrontmatter(artifact.markdown).sources as { id: string; resource: string }[])[2]!;
  assert.deepEqual(judgeEvidence({ id: "provenance", rule: "", status: "PASS", evidence: `[${source.id}]` }, report).filePaths, [artifact.path, join(artifact.path, "..", source.resource)]);
  assert(histories.every(history => readFileSync(history.source, "utf8") === history.original));
} finally {
  getDb().close();
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E historical workflow behavioral checks passed");
