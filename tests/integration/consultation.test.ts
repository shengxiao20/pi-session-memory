import assert from "node:assert/strict";
import { Value } from "typebox/value";
import { registerContextHandler, requestContextTool } from "../helpers/request-context-tool.ts";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "pi-consultation-"));
process.env.HOME = root; process.env.USERPROFILE = root;
process.env.MEMORY_DB_PATH = join(root, "memory.db");
const configDirectory = join(root, ".pi", "agent", "pi-session-memory");
mkdirSync(configDirectory, { recursive: true });
const configPath = join(configDirectory, "config.json");
const knowledgePath = join(root, "knowledge");
function configure(consultation?: unknown) { writeFileSync(configPath, JSON.stringify({ recallLimit: 20, knowledgePath, ...(consultation === undefined ? {} : { recallMode: "discussion", consultation }) })); }
const enabled = { timeoutMs: 2000 };
configure();
const { getDiscussionConfiguration, getSessionMemoryConfig, getDiscussionTurnThreshold, DISCUSSION_TURN_THRESHOLD_ENV } = await import("../../src/settings/config.ts");
delete process.env[DISCUSSION_TURN_THRESHOLD_ENV];
assert.equal(getDiscussionTurnThreshold(), 5);
assert.equal(getDiscussionConfiguration(), undefined);
assert.equal(getSessionMemoryConfig().recallMode, "choice");
configure(enabled);
assert.deepEqual(getDiscussionConfiguration(), enabled);
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, consultation: enabled }));
assert.deepEqual(getDiscussionConfiguration(), enabled, "default choice can consult after user selection");
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: "normal", consultation: enabled }));
assert.equal(getDiscussionConfiguration(), undefined);
for (const value of ["true", true, 1, null, "Discussion", " choice "] ) {
  writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: value, consultation: enabled }));
  assert.throws(() => getSessionMemoryConfig());
}
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: "discussion" }));
assert.throws(() => getSessionMemoryConfig());
for (const value of [{ ...enabled, enableEnv: "TEST_CONSULTATION" }, { ...enabled, knowledgePath: "relative" }, { ...enabled, timeoutMs: 0 }]) {
  configure(value); assert.throws(() => getSessionMemoryConfig());
}
configure(enabled);
const { SessionManager, ModelRuntime, ModelRegistry, createAgentSession, createExtensionRuntime, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const { createAssistantMessageEventStream } = await import(aiPath);
const { upsertSession, upsertTurn } = await import("../../src/history/storage/db.ts");
const { ConsultationRuntime, selectConsultationSessions } = await import("../../src/consultation/consultation-runtime.ts");
const { createHistoricalAgent } = await import("../../src/consultation/consultation-agent.ts");
const model: any = { id: "test", name: "Test", provider: "consult-test", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
const assistant = (text: string) => ({ role: "assistant" as const, content: [{ type: "text" as const, text }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop" as const, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() });
const managers: any[] = [];
const turns: any[] = [];
for (let index = 0; index < 4; index++) {
  const manager = SessionManager.create(root, join(root, "sessions"));
  const userId = manager.appendMessage({ role: "user", content: `historical-${index}`, timestamp: Date.now() });
  manager.appendMessage(assistant(`old answer ${index}`));
  managers.push(manager);
  const sessionId = `pi:${manager.getSessionId()}`;
  upsertSession({ session_id: sessionId, source: "pi", cwd: root, started_at: index, model_id: "test", jsonl_path: manager.getSessionFile()! });
  const turn = { turn_id: `${sessionId}:${userId}`, session_id: sessionId, turn_index: 0, ts: index, user_text: `historical-${index}`, reply_text: `old answer ${index}`, tool_names: null, user_message_id: userId };
  upsertTurn(turn);
  turns.push({ ...turn, source: "pi", cwd: root, score: index + 1 });
}
const main = SessionManager.create(root, join(root, "main"));
const probePath = join(root, "main-tool-probe.txt");
writeFileSync(probePath, "main tools remain usable");
const calls: any[] = [];
const historyProbe: { reference?: any; pages: string[] } = { pages: [] };
const assertConsultantTools = (context: any) => {
  assert.deepEqual(context.tools.map((tool: any) => tool.name).sort(),
    ["read_compacted_history", "search_compacted_history"],
    "historical consultants must have only the two read-only history tools");
};
const toolCall = (name: string, arguments_: any) => ({
  ...assistant(""), content: [{ type: "toolCall" as const,
    id: `probe-${calls.length}`, name, arguments: arguments_ }],
  stopReason: "toolUse" as const,
});
const provider: any = {
  id: model.provider, name: "Test", auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } },
  getModels: () => [model],
  streamSimple(_model: any, context: any) {
    calls.push(JSON.parse(JSON.stringify(context)));
    const stream = createAssistantMessageEventStream();
    const last = context.messages.at(-1);
    let message: any = assistant(`private answer ${calls.length}`);
    if (last?.role === "user" && JSON.stringify(last.content).includes("main tool probe")) {
      message = toolCall("read", { path: probePath });
    } else if (last?.role === "user" && JSON.stringify(last.content).includes("historical decompaction probe")) {
      historyProbe.pages = [];
      message = toolCall("search_compacted_history", { query: "batch size", limit: 1 });
    } else if (last?.role === "toolResult" && last.toolName === "search_compacted_history") {
      assert.equal(last.isError, false);
      const found = JSON.parse(last.content[0].text);
      assert.equal(found.total_matches, 1);
      historyProbe.reference = { session_id: found.session_id,
        compaction_id: found.compaction_id, entry_id: found.matches[0].entry_id };
      message = toolCall("read_compacted_history", { ...historyProbe.reference, limit: 200 });
    } else if (last?.role === "toolResult" && last.toolName === "read_compacted_history") {
      assert.equal(last.isError, false);
      const page = JSON.parse(last.content[0].text);
      assert.ok(Array.from(page.text).length <= 200);
      historyProbe.pages.push(page.text);
      message = page.next_offset === null
        ? assistant(`Recovered batch size 17 [${page.entry_id}]`)
        : toolCall("read_compacted_history", { ...historyProbe.reference,
          offset: page.next_offset, limit: 200 });
    }
    queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: message.stopReason, message }); });
    return stream;
  },
  stream(...args: any[]) { return this.streamSimple(...args); },
};
const modelRuntime = await ModelRuntime.create({ refreshOnCreate: false }); modelRuntime.registerNativeProvider(provider);
const ctx: any = { model, modelRegistry: new ModelRegistry(modelRuntime), sessionManager: main, thinkingLevel: "off" };
// Synthetic returned-turn fixtures test policy only; no source session is changed.
const hits = (sessionId: string, count: number) => Array.from({ length: count }, (_, index) => ({
  ...turns[0], session_id: sessionId, turn_id: `${sessionId}:hit-${index}`, turn_index: index, score: count, ts: index,
}));
const policyGroups = [5, 6, 7, 8, 9, 10].map((count, index) => hits(index < 4 ? turns[index].session_id : `pi:policy-${index}`, count));
const mainSessionId = `pi:${main.getSessionId()}`;
const policyTurns = [...policyGroups.flat(), ...policyGroups[0], ...policyGroups[1], ...hits(mainSessionId, 12),
  ...hits("other:excluded", 15).map(turn => ({ ...turn, source: "other" as any }))];
configure({ ...enabled, turnThreshold: 6 });
assert.equal(getDiscussionTurnThreshold(), 6);
assert.deepEqual(selectConsultationSessions(policyTurns, mainSessionId).map(group => group.length), [10, 9, 8, 7], "saved threshold governs eligibility when the environment is unset");
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "5";
assert.deepEqual(selectConsultationSessions(policyTurns, mainSessionId).map(group => group.length), [10, 9, 8, 7, 6], "explicit environment threshold overrides the saved value");
delete process.env[DISCUSSION_TURN_THRESHOLD_ENV];
configure(enabled);
const eligibleGroups = selectConsultationSessions(policyTurns, mainSessionId);
assert.deepEqual(eligibleGroups.map(group => group.length), [10, 9, 8, 7, 6], "default 5 excludes equal counts, deduplicates turns, and has no three-session cap");
assert.deepEqual(eligibleGroups.map(group => group[0].session_id), policyGroups.slice(1).reverse().map(group => group[0].session_id));
assert.deepEqual(selectConsultationSessions(turns, mainSessionId), [], "one returned turn is below the default threshold");
const scoreOrdered = [hits("pi:rank-a", 6).map(turn => ({ ...turn, score: 20, ts: 1 })),
  hits("pi:rank-b", 7).map(turn => ({ ...turn, score: 1, ts: 999 })),
  hits("pi:rank-c", 8).map(turn => ({ ...turn, score: 20, ts: 2 }))];
assert.deepEqual(selectConsultationSessions(scoreOrdered.flat(), mainSessionId).map(group => group[0].session_id),
  ["pi:rank-c", "pi:rank-a", "pi:rank-b"], "threshold does not replace the existing score/time ordering");
for (const raw of ["", " ", " 5", "5 ", "5\n", "5\r", "5\t", "5\r\n", "\n5", "5\u00a0", "-1", "+5", "1.5", "5.0", "5e0", "05", "NaN", "Infinity", "bad", "9007199254740992"]) {
  process.env[DISCUSSION_TURN_THRESHOLD_ENV] = raw;
  assert.throws(() => getDiscussionTurnThreshold());
  assert.throws(() => selectConsultationSessions(policyTurns, mainSessionId));
}
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "9007199254740991";
assert.equal(getDiscussionTurnThreshold(), Number.MAX_SAFE_INTEGER);
assert.deepEqual(selectConsultationSessions(policyTurns, mainSessionId), []);
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "6";
assert.deepEqual(selectConsultationSessions(policyTurns, mainSessionId).map(group => group.length), [10, 9, 8, 7]);
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "0";
assert.equal(selectConsultationSessions(turns, mainSessionId).length, 4, "environment changes are read on each selection");
assert.deepEqual(selectConsultationSessions([...turns, turns[3], { ...turns[0], source: "pi" }], turns[2].session_id).map(group => group[0].session_id), [turns[3].session_id, turns[1].session_id, turns[0].session_id]);
const tied = ["pi:b", "pi:a", "pi:c"].map(sessionId => ({ ...hits(sessionId, 1)[0], score: 1, ts: sessionId === "pi:c" ? 2 : 1 }));
assert.deepEqual(selectConsultationSessions(tied, mainSessionId).map(group => group[0].session_id), ["pi:c", "pi:a", "pi:b"]);

// Real SDK restoration in memory, with an in-process deterministic provider. No remote request.
const originalBytes = readFileSync(managers[0].getSessionFile(), "utf8");
const realAgent = await createHistoricalAgent([turns[0]], ctx);
const answer = await realAgent.ask("private test");
assert.equal(answer.answer, "private answer 1");
assert.ok(answer.messageIds.length >= 2);
assert.ok(calls[0].messages.some((message: any) => message.role === "user" && JSON.stringify(message.content).includes("historical-0")));
assertConsultantTools(calls[0]);
assert.equal(readFileSync(managers[0].getSessionFile(), "utf8"), originalBytes, "consultation must not append to the original session");
await realAgent.abort(); realAgent.dispose();
const branchManager = managers[1];
const oldUserId = turns[1].user_message_id;
branchManager.branch(oldUserId);
branchManager.appendMessage({ ...assistant(""), stopReason: "toolUse",
  content: [{ type: "toolCall", id: "archived-call", name: "bash",
    arguments: { command: "historical batch inspection" } }] });
const archivedPayload = `batch size: 17\n${"工具🙂".repeat(200)}\nEND_PAYLOAD`;
const archivedResultId = branchManager.appendMessage({ role: "toolResult",
  toolCallId: "archived-call", toolName: "bash", isError: false,
  content: [{ type: "text", text: archivedPayload }], timestamp: Date.now() });
const activeUserId = branchManager.appendMessage({ role: "user", content: "active-branch-evidence", timestamp: Date.now() });
branchManager.appendMessage(assistant("active branch reply"));
const branchCompactionId = branchManager.appendCompaction("retained-compaction-evidence", activeUserId, 100);
const branchBytes = readFileSync(branchManager.getSessionFile(), "utf8");
const mainEntriesBefore = structuredClone(main.getEntries());
const branchAgent = await createHistoricalAgent([turns[1]], ctx);
await branchAgent.ask("Check restored branch");
const restored = JSON.stringify(calls[1].messages);
assert.match(restored, /active-branch-evidence/);
assert.match(restored, /retained-compaction-evidence/);
assert.doesNotMatch(restored, /old answer 1/);
assert.doesNotMatch(restored, /batch size: 17/);

// Real SDK tools read the consultant's branch, page Unicode, and retain evidence for follow-up.
const historyCallsBefore = calls.length;
const recovered = await branchAgent.ask("historical decompaction probe");
assert.deepEqual(historyProbe.reference, { session_id: branchManager.getSessionId(),
  compaction_id: branchCompactionId, entry_id: archivedResultId });
assert.ok(historyProbe.pages.length > 1);
assert.ok(historyProbe.pages.join("").endsWith(archivedPayload), "all source text must survive paging without missing or repeated characters");
assert.equal(recovered.answer, `Recovered batch size 17 [${archivedResultId}]`);
assert.ok(calls.slice(historyCallsBefore).every(call => {
  assertConsultantTools(call);
  return !JSON.stringify(call.messages).includes("old answer 1");
}), "decompaction must stay on the loaded historical branch");
const followUpCall = calls.length;
await branchAgent.ask("Check the recovered value again");
assert.ok(calls[followUpCall].messages.some((message: any) => message.role === "toolResult"
  && message.toolName === "read_compacted_history"
  && JSON.stringify(message.content).includes("batch size: 17")), "follow-up must retain decompaction evidence in the consultant's memory");

// A requested file tool remains unavailable to the consultant, even when the main agent has it.
const deniedCall = calls.length;
await branchAgent.ask("main tool probe from historical consultant");
const deniedResult = calls[deniedCall + 1].messages.at(-1);
assert.equal(deniedResult.role, "toolResult");
assert.equal(deniedResult.toolName, "read");
assert.equal(deniedResult.isError, true);
assert.ok(!JSON.stringify(calls[deniedCall + 1].messages).includes("main tools remain usable"));
assert.equal(readFileSync(probePath, "utf8"), "main tools remain usable");
assert.equal(readFileSync(branchManager.getSessionFile(), "utf8"), branchBytes, "search, read and follow-up must leave the original historical file intact");
assert.deepEqual(main.getEntries(), mainEntriesBefore, "consultant tools must leave the main session unchanged");
await branchAgent.abort(); branchAgent.dispose();
// Legacy-format migration happens only in memory. Malformed JSON must throw without changing source bytes.
const legacyBytes = originalBytes.replace('"version":3', '"version":2');
assert.notEqual(legacyBytes, originalBytes);
writeFileSync(managers[0].getSessionFile(), legacyBytes);
const legacyAgent = await createHistoricalAgent([turns[0]], ctx);
await legacyAgent.ask("Check legacy history without rewriting it");
assert.equal(readFileSync(managers[0].getSessionFile(), "utf8"), legacyBytes);
await legacyAgent.abort(); legacyAgent.dispose();
const malformedBytes = `${legacyBytes}{malformed\n`;
writeFileSync(managers[0].getSessionFile(), malformedBytes);
await assert.rejects(() => createHistoricalAgent([turns[0]], ctx), SyntaxError);
assert.equal(readFileSync(managers[0].getSessionFile(), "utf8"), malformedBytes);
writeFileSync(managers[0].getSessionFile(), originalBytes);
await assert.rejects(() => createHistoricalAgent([turns[0]], { ...ctx, model: undefined }));
await assert.rejects(() => createHistoricalAgent([turns[0]], { ...ctx, sessionManager: managers[0] }));

const asked: Array<{ session: string; question: string }> = [];
let active = 0; let peak = 0; let disposed = 0;
const factory: any = async (group: any[]) => ({
  async ask(question: string, signal?: AbortSignal) {
    active++; peak = Math.max(peak, active);
    try { signal?.throwIfAborted(); await new Promise(resolve => setTimeout(resolve, 2)); signal?.throwIfAborted();
      asked.push({ session: group[0].session_id, question });
      return { sessionId: group[0].session_id, question, answer: `answer-${group[0].session_id}`, messageIds: ["native-answer"] };
    } finally { active--; }
  }, async abort() {}, dispose() { disposed++; },
});
// Discussion starts all eligible historical agents without a participant picker.
let selectionFactoryCalls = 0;
const automaticRuntime = new ConsultationRuntime(async (...args: any[]) => {
  selectionFactoryCalls++;
  return factory(...args);
});
const automaticMeeting = await automaticRuntime.start(turns, "start eligible agents", ctx);
assert.equal(automaticMeeting.answers.length, 4);
assert.equal(selectionFactoryCalls, 4);
await automaticRuntime.cancel(automaticMeeting.consultation_id!, ctx);
asked.length = 0; disposed = 0;
delete process.env[DISCUSSION_TURN_THRESHOLD_ENV];
const eligibleRuntime = new ConsultationRuntime(factory);
const eligibleMeeting = await eligibleRuntime.start(policyTurns, "all eligible sessions", ctx);
assert.equal(eligibleMeeting.status, "active");
assert.equal(eligibleMeeting.answers.length, 5);
assert.deepEqual(asked.map(call => call.session), eligibleGroups.map(group => group[0].session_id));
assert.equal(peak, 1, "all five eligible agents run sequentially");
await eligibleRuntime.cancel(eligibleMeeting.consultation_id!, ctx);
assert.equal(disposed, 5);
const belowThreshold = new ConsultationRuntime(factory);
const emptyMeeting = await belowThreshold.start(turns, "below threshold", ctx);
assert.equal(emptyMeeting.status, "no_eligible_sessions");
assert.equal(emptyMeeting.consultation_id, null);
assert.deepEqual(emptyMeeting.answers, []);
assert.equal(asked.length, 5, "below-threshold sessions never activate agents");
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "invalid";
await assert.rejects(() => belowThreshold.start(turns, "invalid threshold", ctx));
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "0";
asked.length = 0; disposed = 0;
const runtime = new ConsultationRuntime(factory);
const first = await runtime.start(turns, "current question", ctx);
assert.equal(first.answers.length, 4); assert.equal(peak, 1);
assert.deepEqual(first.answers.map(answer => answer.source_id), ["consultation-1", "consultation-2", "consultation-3", "consultation-4"]);
assert.deepEqual(first.answers[0].follow_up_args, { consultation_id: first.consultation_id, session_id: turns[3].session_id });
assert.ok(first.answers.every(answer => answer.question === "current question"), "return only the user question, not prompts containing raw indexed evidence");
assert.equal(asked.length, 4);
assert.ok(asked.every(call => !call.question.includes("answer-pi:")), "consultants must not see other answers");
await assert.rejects(() => runtime.start(turns, "duplicate", ctx));
await assert.rejects(() => runtime.followUp(first.consultation_id!, "pi:not-selected", "not selected", ctx));
await assert.rejects(() => runtime.followUp(first.consultation_id!, turns[3].session_id, "wrong owner", { ...ctx, sessionManager: managers[0] }));
const followUpArgs = first.answers[0].follow_up_args;
const clarification = await runtime.followUp(followUpArgs.consultation_id, followUpArgs.session_id, "clarify privately", ctx);
assert.equal(clarification.source_id, "consultation-5");
assert.deepEqual(clarification.follow_up_args, followUpArgs);
assert.equal(asked.length, 5); assert.equal(asked[4].session, turns[3].session_id);
const finishedRecord = await runtime.finish(first.consultation_id!, ctx);
assert.equal(finishedRecord.status, "finished"); assert.equal(disposed, 4);
assert.equal(finishedRecord.answers.length, 5);
assert.deepEqual(finishedRecord.answers.map(answer => answer.source_id), [...first.answers, clarification].map(answer => answer.source_id));
assert.ok(finishedRecord.evidence.length > 0, "the main Agent receives source evidence for native file writing");
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
await assert.rejects(() => runtime.followUp(first.consultation_id!, turns[3].session_id, "closed", ctx));
const failureCause = new Error("explicit failure");
const failure = new ConsultationRuntime(async () => { throw failureCause; });
await assert.rejects(() => failure.start(turns, "fail", ctx), error => error === failureCause);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
const controller = new AbortController(); controller.abort();
await assert.rejects(() => runtime.start(turns, "cancelled", ctx, controller.signal));
const noCandidates = await runtime.start(turns.filter(turn => turn.source !== "pi"), "no candidates", ctx);
assert.equal(noCandidates.status, "no_eligible_sessions");
assert.equal(noCandidates.consultation_id, null);
configure(enabled);
const next = await runtime.start(turns, "cancel", ctx); await runtime.cancel(next.consultation_id!, ctx);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
// Timeout and external cancellation must release in-memory participants before another consultation starts.
configure({ ...enabled, timeoutMs: 15 });
const waitingFactory: any = async () => ({
  ask(_question: string, signal: AbortSignal) {
    return new Promise((_resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }, async abort() {}, dispose() {},
});
const timeoutRuntime = new ConsultationRuntime(waitingFactory);
await assert.rejects(() => timeoutRuntime.start(turns, "timeout", ctx));
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
configure(enabled);
const cancellation = timeoutRuntime.start(turns, "cancel while running", ctx);
await new Promise(resolve => setTimeout(resolve, 5));
await timeoutRuntime.close();
await assert.rejects(() => cancellation);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));

// Independent in-memory consultants can read the same historical files without competing writers.
const firstReader = await runtime.start(turns, "first reader", ctx);
const competitor = new ConsultationRuntime(factory);
const secondReader = await competitor.start(turns, "second reader", ctx);
assert.equal(secondReader.answers.length, 4);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
await runtime.cancel(firstReader.consultation_id!, ctx);
await competitor.cancel(secondReader.consultation_id!, ctx);

// Cancellation during asynchronous SDK creation must await cleanup and leave no orphan participant.
let releaseFactory!: () => void;
let factoryStarted!: () => void;
const started = new Promise<void>(resolve => { factoryStarted = resolve; });
let startupDisposed = 0;
const startup = new ConsultationRuntime(async () => {
  factoryStarted();
  await new Promise<void>(resolve => { releaseFactory = resolve; });
  return { async ask() { throw new Error("must not ask"); }, async abort() {}, dispose() { startupDisposed++; } };
});
const startupResult = startup.start(turns, "cancel startup", ctx);
await started;
const shutdown = startup.close();
releaseFactory();
await shutdown;
await assert.rejects(() => startupResult);
assert.equal(startupDisposed, 1);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));

const { registerConsultationTools } = await import("../../src/consultation/consultation-tools.ts");
const registered: any[] = [];
const { ConsultationPresentation, cleanDisplayText } = await import("../../src/presentation/consultation-presentation.ts");
assert.equal(cleanDisplayText("\u001b[31m安全文本\u001b[0m\u0007"), "安全文本");
const presentation = new ConsultationPresentation();
const { MemoryOutput } = await import("../../src/presentation/memory-output.ts");
registerConsultationTools(
  (tool: any) => { registered.push(tool); },
  runtime,
  presentation,
  new MemoryOutput(),
);
const finishedConsultation = await runtime.start(turns, "Return evidence to the main Agent", ctx);
const knowledgeBeforeFinish = existsSync(knowledgePath) ? readdirSync(knowledgePath) : [];
const followUpTool = registered.find(tool => tool.name === "follow_up_session");
const agentFollowUpResult = await followUpTool.execute("follow-up", {
  consultation_id: finishedConsultation.consultation_id,
  session_id: finishedConsultation.answers[0].sessionId,
  question: "Clarify the historical answer",
}, undefined, undefined, ctx);
const followUpPayload = JSON.parse(agentFollowUpResult.content[0].text);
assert.equal(followUpPayload.messageIds, undefined, "opaque Pi message IDs stay out of main-agent content");
assert.equal(agentFollowUpResult.details.messageIds.length > 0, true, "raw IDs remain available to internal presentation data");
assert.ok(followUpPayload.source_id && followUpPayload.follow_up_args, "the main agent retains citation and follow-up identifiers");
const finishTool = registered.find(tool => tool.name === "finish_session_consultation");
const finishRecordResult = await finishTool.execute("finish", { consultation_id: finishedConsultation.consultation_id }, undefined, undefined, ctx);
assert.equal(finishRecordResult.details.status, "finished");
assert.equal(finishRecordResult.details.answers.length, finishedConsultation.answers.length + 1);
assert.ok(finishRecordResult.details.evidence.length > 0, "the main Agent receives evidence for native file writing");
const finishPayloadText = finishRecordResult.content[0].text;
assert.doesNotMatch(finishPayloadText, /\"messageIds\"|\"score\"/, "agent content omits opaque IDs and ranking scores");
assert.ok(finishRecordResult.details.answers.some((answer: any) => answer.messageIds.length > 0), "raw answers remain available to internal consumers");
assert.ok(finishRecordResult.details.evidence.some((turn: any) => typeof turn.score === "number"), "raw evidence retains ranking data for internal consumers");
assert.deepEqual(existsSync(knowledgePath) ? readdirSync(knowledgePath) : [], knowledgeBeforeFinish, "finishing consultation does not publish files");
await assert.rejects(() => runtime.followUp(finishedConsultation.consultation_id!, turns[3].session_id, "closed", ctx));
const { initTheme } = await import("@earendil-works/pi-coding-agent");
const { getThemeByName } = await import(new URL("modes/interactive/theme/theme.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href);
const { stripVTControlCharacters } = await import("node:util");
const initialDetails = { mode: "consultation", consultation: { consultation_id: "meeting-one", answers: [
  { sessionId: "session-one", question: "question one", answer: "private answer one", messageIds: ["message-one"] },
  { sessionId: "session-two", question: "question two", answer: "private answer two", messageIds: ["message-two"] },
] } };
const initialResult = { content: [{ type: "text" as const, text: JSON.stringify(initialDetails) }, { type: "text" as const, text: "Runtime state · configuredMode=discussion · activeMode=discussion · consultation=enabled · timeoutMs=120000" }], details: initialDetails };
const originalPayload = JSON.stringify(initialResult);
const modelCallsBeforeRendering = calls.length;
initTheme("dark", false);
const theme = getThemeByName("dark")!;
const compact = stripVTControlCharacters(presentation.render("recall_memory", initialResult, { expanded: false, isPartial: false }, theme, {}, false).render(80).join("\n"));
assert.doesNotMatch(compact, /session-one|message-one|meeting-one|consultation_id/);
assert.doesNotMatch(compact, /Runtime state|timeoutMs/, "runtime state remains model-facing, not repeated in compact TUI output");
const followUpResult = { content: [{ type: "text" as const, text: JSON.stringify(initialDetails.consultation.answers[1]) }], details: initialDetails.consultation.answers[1] };
const followUp = stripVTControlCharacters(registered[0].renderResult(followUpResult, { expanded: false, isPartial: false }, theme, { args: { consultation_id: "meeting-one" }, isError: false }).render(80).join("\n"));
assert.doesNotMatch(followUp, /session-two|message-two|meeting-one/);
assert.equal(JSON.stringify(initialResult), originalPayload);
assert.equal(calls.length, modelCallsBeforeRendering, "presentation must not invoke a model");
presentation.restore([{ type: "message", message: { role: "toolResult", details: initialDetails } }]);
assert.equal(presentation.number("meeting-one", "session-two"), 2);
presentation.remember({ consultation_id: "meeting-two", answers: [...initialDetails.consultation.answers].reverse() });
assert.equal(presentation.number("meeting-one", "session-two"), 2);
assert.equal(presentation.number("meeting-two", "session-two"), 1);
assert.throws(() => presentation.number("unknown", "session-two"));
const displayStatus = (tool: string, details: unknown, error = false) => stripVTControlCharacters(presentation.render(tool, {
  content: [{ type: "text", text: error ? "Timeout\nInternal stack" : JSON.stringify(details) }], details,
}, { expanded: false, isPartial: false }, theme, { consultation_id: "meeting-one" }, error).render(100).join("\n"));
assert.doesNotMatch(displayStatus("recall_memory", {}, true), /Internal stack/);
assert.doesNotMatch(displayStatus("cancel_session_consultation", { cancelled: "meeting-one" }), /meeting-one/);
for (const tool of registered) {
  assert.doesNotMatch(stripVTControlCharacters(tool.renderCall({ consultation_id: "hidden-id", session_id: "hidden-session" }, theme).render(100).join("\n")), /hidden-id|hidden-session/);
}
// Real main-agent tools remain usable during Discussion and in later prompts. No remote requests.
const mainLoader: any = {
  getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
  getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
  getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
  getSystemPrompt: () => "You are the main coding agent. Use the read tool when asked to run a main tool probe.",
  getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
  extendResources: () => {}, reload: async () => {},
};
const { session: mainAgent } = await createAgentSession({
  cwd: root, model, modelRuntime, sessionManager: main, resourceLoader: mainLoader,
  tools: ["read", "bash", "edit", "write"], thinkingLevel: "off",
  settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }),
});
const mainTools = mainAgent.getActiveToolNames();
const mainPrompt = mainAgent.systemPrompt;
assert.deepEqual(mainTools, ["read", "bash", "edit", "write"]);
const extensionEvents = new Map<string, (...args: any[]) => any>();
const extensionTools = new Map<string, any>();
const extension = (await import("../../extensions/index.ts")).default;
extension({
  on(name: string, handler: (...args: any[]) => any) {
    if (name === "context") registerContextHandler(extensionEvents, handler);
    else if (name === "agent_settled" && extensionEvents.has(name)) {
      const previous = extensionEvents.get(name)!;
      extensionEvents.set(name, async (...args: any[]) => { await previous(...args); return handler(...args); });
    } else extensionEvents.set(name, handler);
  },
  registerTool(tool: any) { extensionTools.set(tool.name, requestContextTool(tool, () => extensionEvents.get("context")!)); }, registerCommand() {},
  setActiveTools() { throw new Error("Consultation must not change main-agent tools"); },
} as any);
const recallResult = stripVTControlCharacters(extensionTools.get("recall_memory").renderResult({
  content: [
    { type: "text", text: "# Recall results" },
    { type: "text", text: "Runtime state · configuredMode=discussion · activeMode=discussion · consultation=enabled · timeoutMs=120000" },
  ],
  details: { mode: "transcript" },
}, { expanded: false, isPartial: false }, theme, { isError: false, args: {} }).render(80).join("\n"));
assert.doesNotMatch(recallResult, /Runtime state|timeoutMs/, "collapsed transcript rendering hides model-only runtime state");
const finishConsultationParameters = extensionTools.get("finish_session_consultation").parameters;
assert.ok(Value.Check(finishConsultationParameters, { consultation_id: "active-consultation" }));
const discussionOptions = { entities: ["historical", "consultation"], question: "What does historical evidence say about consultation?" };
const startDiscussion = async () => {
  const callsBefore = calls.length;
  const choices: string[] = [];
  const configuredMode = getSessionMemoryConfig().recallMode;
  const picker: any = { ...ctx, mode: "tui", hasUI: true, ui: {
    async select(title: string, options: string[]) {
      choices.push(title);
      return options[1];
    },
  } };
  const result = await extensionTools.get("recall_memory").execute("discussion", discussionOptions, undefined, () => {}, picker);
  assert.equal(choices.length, configuredMode === "choice" ? 1 : 0);
  assert.equal(result.details.recallMode, "discussion");
  for (const call of calls.slice(callsBefore)) assertConsultantTools(call);
  assert.equal(result.details.consultation.answers.length, 4);
  assert.deepEqual(mainAgent.getActiveToolNames(), mainTools);
  assert.equal(mainAgent.systemPrompt, mainPrompt);
  return result.details.consultation;
};
const probeMainTools = async (label: string) => {
  await mainAgent.prompt(`main tool probe ${label}`);
  const result = mainAgent.messages.filter(message => message.role === "toolResult" && message.toolName === "read").at(-1);
  assert.ok(result?.role === "toolResult" && JSON.stringify(result.content).includes("main tools remain usable"), `main read tool must work ${label}`);
  assert.deepEqual(mainAgent.getActiveToolNames(), mainTools);
  assert.equal(mainAgent.systemPrompt, mainPrompt);
};
await probeMainTools("before Discussion");
const automaticCleanup = await startDiscussion();
const independentFetch = await extensionTools.get("fetch_session").execute("source-check", { turn_id: turns[0].turn_id, turns_before: 0, turns_after: 0 });
assert.equal(independentFetch.details.turnCount, 1, "main source checking must remain available during Discussion");
const independentAudit = await extensionTools.get("review_retrieved_results").execute("audit", discussionOptions, undefined, () => {});
assert.equal(independentAudit.details.jev.status, "disabled");
const dateOnlyAudit = await extensionTools.get("review_retrieved_results").execute("date-audit", {
  from_date: "today",
  to_date: "today",
  question: "What was discussed today?",
}, undefined, () => {});
assert.equal(dateOnlyAudit.details.jev.status, "disabled");
await probeMainTools("during Discussion");
const meetingsDirectory = join(knowledgePath, "meetings");
const meetingsBeforeSettle = existsSync(meetingsDirectory) ? readdirSync(meetingsDirectory) : [];
await extensionEvents.get("agent_settled")!({}, ctx);
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
assert.deepEqual(existsSync(meetingsDirectory) ? readdirSync(meetingsDirectory) : [], meetingsBeforeSettle, "automatic cancellation must not create minutes");
await assert.rejects(() => extensionTools.get("follow_up_session").execute("closed", {
  consultation_id: automaticCleanup.consultation_id, session_id: automaticCleanup.answers[0].sessionId, question: "too late",
}, undefined, undefined, ctx));
await probeMainTools("after Discussion settles");
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: "discussion", consultation: { timeoutMs: 2000 } }));
const discussionFinished = await startDiscussion();
const defaultMeetingsPath = join(configDirectory, "knowledge", "meetings");
const meetingsBeforeExtensionFinish = existsSync(defaultMeetingsPath) ? readdirSync(defaultMeetingsPath) : [];
const extensionFinishResult = await extensionTools.get("finish_session_consultation").execute("finish", { consultation_id: discussionFinished.consultation_id }, undefined, undefined, ctx);
assert.equal(extensionFinishResult.details.status, "finished");
assert.equal(extensionFinishResult.details.answers.length, discussionFinished.answers.length);
assert.ok(extensionFinishResult.details.evidence.length > 0);
assert.deepEqual(existsSync(defaultMeetingsPath) ? readdirSync(defaultMeetingsPath) : [], meetingsBeforeExtensionFinish, "consultation completion returns evidence without writing files");
const finalMessage = { role: "assistant", content: [{ type: "text", text: "A different summary" }], stopReason: "stop", timestamp: 1 };
const afterFinish = await extensionEvents.get("message_end")!({ message: finalMessage }, ctx);
assert.notDeepEqual(afterFinish.message, finalMessage, "the completed consultation appends its archive result");
const archivedConsultations = readdirSync(join(defaultMeetingsPath, "historical-retrieval"))
  .filter(entry => entry !== "index.md");
assert.equal(archivedConsultations.length, 1, "one completed consultation creates one archive");
assert.ok(existsSync(join(defaultMeetingsPath, "historical-retrieval", archivedConsultations[0], "minutes.md")));
await probeMainTools("after explicit finish");
await extensionEvents.get("agent_settled")!({}, ctx);
const appendDiscussion = await startDiscussion();
await extensionTools.get("follow_up_session").execute("follow-up", {
  consultation_id: appendDiscussion.consultation_id, session_id: appendDiscussion.answers[0].sessionId, question: "Clarify the evidence",
}, undefined, undefined, ctx);
const appendMeetingsPath = defaultMeetingsPath;
const appendBeforeFinish = existsSync(appendMeetingsPath) ? readdirSync(appendMeetingsPath) : [];
const appendedDiscussion = await extensionTools.get("finish_session_consultation").execute("finish-follow-up", {
  consultation_id: appendDiscussion.consultation_id,
}, undefined, undefined, ctx);
assert.equal(appendedDiscussion.details.answers.length, appendDiscussion.answers.length + 1);
assert.ok(appendedDiscussion.details.evidence.length > 0);
assert.deepEqual(existsSync(appendMeetingsPath) ? readdirSync(appendMeetingsPath) : [], appendBeforeFinish, "follow-up completion waits for the final answer before saving");
await probeMainTools("after follow-up finish");
await extensionEvents.get("agent_settled")!({}, ctx);
const cancelled = await startDiscussion();
await extensionTools.get("cancel_session_consultation").execute("cancel", { consultation_id: cancelled.consultation_id }, undefined, undefined, ctx);
await probeMainTools("after explicit cancel");
assert.equal(getSessionMemoryConfig().recallMode, "discussion", "ending a discussion must not disable future recall discussions");
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));
const vault = join(root, "obsidian-vault");
mkdirSync(vault);
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, recallMode: "discussion", consultation: { timeoutMs: 2000 }, knowledgePath: join(vault, "pi-session-memory") }));
const defaultMeetingsBeforeVault = existsSync(defaultMeetingsPath) ? readdirSync(defaultMeetingsPath) : [];
const vaultDiscussion = await startDiscussion();
const vaultMeetingsPath = join(vault, "pi-session-memory", "meetings");
const vaultBeforeFinish = existsSync(vaultMeetingsPath) ? readdirSync(vaultMeetingsPath) : [];
const vaultFinished = await extensionTools.get("finish_session_consultation").execute("finish-vault", { consultation_id: vaultDiscussion.consultation_id }, undefined, undefined, ctx);
assert.equal(vaultFinished.details.status, "finished");
assert.deepEqual(existsSync(vaultMeetingsPath) ? readdirSync(vaultMeetingsPath) : [], vaultBeforeFinish, "the main Agent writes to the user-selected vault with native tools");
const vaultMessage = await extensionEvents.get("message_end")!({ message: finalMessage }, ctx);
assert.notDeepEqual(vaultMessage.message, finalMessage, "the configured vault receives the completed archive");
const vaultArchives = readdirSync(join(vaultMeetingsPath, "historical-retrieval"))
  .filter(entry => entry !== "index.md");
assert.equal(vaultArchives.length, 1);
assert.ok(existsSync(join(vaultMeetingsPath, "historical-retrieval", vaultArchives[0], "minutes.md")));
assert.deepEqual(existsSync(defaultMeetingsPath) ? readdirSync(defaultMeetingsPath) : [], defaultMeetingsBeforeVault, "Discussion must not duplicate vault minutes in the default directory");
await extensionEvents.get("agent_settled")!({}, ctx);
assert.deepEqual((await extensionEvents.get("message_end")!({ message: finalMessage }, ctx)).message, finalMessage, "finished OKF must not replace a later unrelated answer");
configure(enabled);
const choiceConfig = { ...JSON.parse(readFileSync(configPath, "utf8")), recallMode: "choice" };
writeFileSync(configPath, JSON.stringify(choiceConfig));
const choiceBytes = readFileSync(configPath, "utf8");
const choiceSourceBytes = managers.map(manager => readFileSync(manager.getSessionFile()!, "utf8"));
const choiceDiscussion = await startDiscussion();
const choiceFollowup = await extensionTools.get("follow_up_session").execute("choice-followup", {
  consultation_id: choiceDiscussion.consultation_id, session_id: choiceDiscussion.answers[0].sessionId, question: "Explain this evidence",
}, undefined, undefined, ctx);
assert.equal(choiceFollowup.details.sessionId, choiceDiscussion.answers[0].sessionId);
await probeMainTools("during choice Discussion");
await extensionTools.get("cancel_session_consultation").execute("choice-cancel", { consultation_id: choiceDiscussion.consultation_id }, undefined, undefined, ctx);
assert.equal(readFileSync(configPath, "utf8"), choiceBytes, "native choice and real SDK consultants never persist the per-call selection");
for (let i = 0; i < managers.length; i++) assert.equal(readFileSync(managers[i].getSessionFile()!, "utf8"), choiceSourceBytes[i], "choice consultation leaves original JSONL unchanged");
configure(enabled);
const fallbackNotices: Array<{ message: string; level: string }> = [];
const fallbackContext: any = { ...ctx, mode: "tui", hasUI: true, ui: {
  notify(message: string, level: string) {
    fallbackNotices.push({ message, level });
  },
} };
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "100";
const callsBeforeFallback = calls.length;
const fallbackResult = await extensionTools.get("recall_memory").execute(
  "fallback",
  { entities: ["historical"], question: "historical" },
  undefined,
  () => {},
  fallbackContext,
);
assert.equal(fallbackResult.details.recallMode, "normal");
assert.match(fallbackResult.content[0].text, /^# Discussion fallback · normal transcript mode/);
assert.deepEqual(fallbackNotices, [{
  message: "Discussion found no eligible historical sessions; showing transcript results.",
  level: "warning",
}]);
assert.equal(calls.length, callsBeforeFallback, "fallback must not start historical agents");
const dateOnlyToolResult = await extensionTools.get("recall_memory").execute(
  "date-only-recall",
  { from_date: "today", to_date: "today", question: "What happened today?" },
  undefined,
  () => {},
  fallbackContext,
);
assert.equal(dateOnlyToolResult.details.mode, "transcript");
assert.ok(dateOnlyToolResult.details.dateWindow?.fromDate);
assert.equal(dateOnlyToolResult.details.dateWindow.fromDate, dateOnlyToolResult.details.dateWindow.toDate);
assert.equal(dateOnlyToolResult.details.project.returnedResults, 0);
process.env[DISCUSSION_TURN_THRESHOLD_ENV] = "0";
mainAgent.dispose();

const cleanupRuntime = new ConsultationRuntime(async () => ({
  async ask(question) { return { sessionId: turns[0].session_id, question, answer: "cleanup", messageIds: [] }; },
  async abort() { throw new Error("abort failure"); },
  dispose() { throw new Error("dispose failure"); },
}));
const cleanupMeeting = await cleanupRuntime.start(turns, "cleanup errors", ctx);
await assert.rejects(() => cleanupRuntime.cancel(cleanupMeeting.consultation_id!, ctx));
assert.ok(!existsSync(join(configDirectory, "consultation-locks")));

const { writeMeetingMinutes } = await import("../../src/knowledge/meetings/meeting-minutes.ts");
assert.throws(() => writeMeetingMinutes({} as any, {} as any));
assert.throws(() => writeMeetingMinutes({ question: "Save the consultation conclusion" } as any, {} as any));
rmSync(root, { recursive: true, force: true });
console.log("consultation tests passed (real SDK, deterministic provider; no live sessions modified)");
