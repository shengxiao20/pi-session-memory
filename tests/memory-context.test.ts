import assert from "node:assert/strict";
import { knowledgeFields } from "./helpers/knowledge-fixture.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-transient-history-"));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "memory.db");
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configRoot, { recursive: true });
// This lifecycle fixture has one returned hit; threshold boundaries have separate consultation tests.
process.env.PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD = "0";
const configure = (discussion = false, knowledgePath?: string) => writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 20, recallMode: discussion ? "discussion" : "normal", consultation: { timeoutMs: 5000 }, knowledgePath }));
configure();
const { MemoryContext, withMemoryContext } = await import("../src/presentation/memory-context.ts");
const { injectOkfContext } = await import("../src/knowledge/okf-context.ts");
const { SessionManager, ModelRuntime, DefaultResourceLoader, createAgentSession, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { upsertSession, upsertTurn, getDb, getSession } = await import("../src/history/db.ts");
const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const { createAssistantMessageEventStream } = await import(aiPath);
const sourceMarker = "SOURCE_ONLY_94ca8d";
const privateMarker = "PRIVATE_ONLY_aa287d";
const thinkingMarker = "INTERMEDIATE_ONLY_176d3e";
const assertClean = (value: unknown) => assert.doesNotMatch(typeof value === "string" ? value : JSON.stringify(value), /SOURCE_ONLY_94ca8d|PRIVATE_ONLY_aa287d|INTERMEDIATE_ONLY_176d3e/);
const model: any = { id: "transient", name: "Transient test", provider: "transient-test", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
const assistant = (text: string): any => ({ role: "assistant", content: [{ type: "text", text }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() });

// Unit checks: immutable projection, usage accounting, compaction survival, display expiry and unaffected tools.
const memory = new MemoryContext();
const full = { content: [{ type: "text" as const, text: sourceMarker }, { type: "text" as const, text: "Config · Jev=off\nEnv · MEMORY_DB_PATH=set" }], details: { evidence: privateMarker }, usage: assistant("").usage };
const lightweight = memory.retain("unit-call", "recall_memory", full);
assertClean(lightweight);
assert.deepEqual(lightweight.usage, full.usage);
const canonicalTool: any = { role: "toolResult", toolName: "recall_memory", toolCallId: "unit-call", isError: false, timestamp: 1, ...lightweight };
const request = memory.inject([canonicalTool]);
assert.equal((request[0] as any).content[0].text, sourceMarker);
assert.equal((request[0] as any).details.evidence, privateMarker);
assertClean(canonicalTool);
(request[0] as any).content[0].text = "changed";
assert.equal((memory.inject([canonicalTool])[0] as any).content[0].text, sourceMarker);
assert.match(JSON.stringify(memory.inject([])), /SOURCE_ONLY_94ca8d/, "evidence remains available when compaction omits its tool message");
const intermediate: any = { ...assistant(thinkingMarker), content: [{ type: "thinking", thinking: privateMarker }, { type: "text", text: sourceMarker }, { type: "toolCall", id: "assistant-call", name: "fetch_session", arguments: { turn_id: "exact-id", before: 0, after: 0 } }], stopReason: "toolUse" };
const cleanAssistant = memory.finalize(intermediate);
assertClean(cleanAssistant);
assert.deepEqual(cleanAssistant.content, [intermediate.content[2]]);
assert.equal((memory.inject([cleanAssistant])[0] as any).content[0].thinking, privateMarker);
assertClean(memory.finalize({ ...assistant(sourceMarker), stopReason: "aborted" }));
memory.reset();
assertClean(memory.inject([canonicalTool, cleanAssistant]));
assert.equal(memory.renderResult(lightweight), undefined);
const secondResult = memory.retain("unit-call", "recall_memory", { content: [{ type: "text", text: "New run evidence" }], details: {} });
assert.notEqual((secondResult.details as any).context_id, (lightweight.details as any).context_id);
assertClean(memory.inject([canonicalTool])[0]);
const secondAssistant = { ...intermediate, timestamp: intermediate.timestamp + 1 };
memory.finalize(secondAssistant);
assertClean(memory.inject([cleanAssistant])[0]);
memory.reset();
const plain = assistant("ordinary answer");
assert.equal(memory.finalize(plain), plain);
const unrelated: any = withMemoryContext({ name: "get_memory_stats", label: "Stats", description: "Stats", parameters: {}, async execute() { return { content: [{ type: "text", text: "2 turns" }], details: { count: 2 } }; } }, memory);
assert.deepEqual((await unrelated.execute()).details, { count: 2 });
// A first request without saved meetings must leave storage and messages unchanged.
assert.deepEqual(injectOkfContext([plain]), [plain]);
assert.ok(!existsSync(join(configRoot, "knowledge")));

const historical = SessionManager.create(home, join(home, "historical"));
const userId = historical.appendMessage({ role: "user", content: "Earlier historytopic work", timestamp: 1 });
historical.appendMessage(assistant(sourceMarker));
const sourceId = `pi:${historical.getSessionId()}`;
const turnId = `${sourceId}:${userId}`;
upsertSession({ session_id: sourceId, source: "pi", cwd: home, started_at: 1, model_id: model.id, jsonl_path: historical.getSessionFile()! });
upsertTurn({ turn_id: turnId, session_id: sourceId, turn_index: 0, ts: 1, user_text: "Earlier historytopic work", reply_text: sourceMarker, tool_names: null, user_message_id: userId });
const originalBytes = readFileSync(historical.getSessionFile()!, "utf8");
const mainManager = SessionManager.create(home, join(home, "main"));
let mode = "transcript";
let step = 0;
let consultationId = "";
let reuseId = "";
const calls: Array<{ mode: string; step: number; context: any }> = [];
const conclusion = (route: string) => ({ ...knowledgeFields, description: `${route} research findings and uncertainty`, findings: `Evidence supports a limited research conclusion [${route === "Transcript" ? "transcript" : "consultation"}-1].`, decisions: "None", unverified_inferences: "Implementation remains unverified.", disagreements: "None", open_questions: "None", actions: "None" });
const query = { entities: ["historytopic", "work"], primary_entity: "historytopic", question: "Review earlier historytopic work" };
const provider: any = {
  id: model.provider, name: "Deterministic test", auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } }, getModels: () => [model],
  streamSimple(_model: any, context: any) {
    const consultant = context.systemPrompt.includes("historical session consultant");
    calls.push({ mode: consultant ? "consultant" : mode, step, context: JSON.parse(JSON.stringify(context)) });
    const stream = createAssistantMessageEventStream();
    let message: any;
    if (consultant) message = assistant(privateMarker);
    else if (mode === "compaction") { assertClean(context); message = assistant("Research decisions and final OKF documents are retained."); }
    else if (mode === "ordinary") { assertClean(context); message = assistant("ordinary answer"); }
    else {
      if (existsSync(mainManager.getSessionFile()!)) assertClean(readFileSync(mainManager.getSessionFile()!, "utf8"));
      const contextText = JSON.stringify(context.messages);
      let name: string | undefined;
      let args: any;
      if (mode === "context") {
        if (step === 0) { name = "write_okf"; args = { question: "Save the current task as OKF without searching history", context: "The current task requires an independent OKF tool with shared publication logic.", conclusion: { ...conclusion("Current context"), findings: "Use the shared publication writer.[^context-1]" } }; }
        else { assert.match(contextText, /Current context research/); message = assistant("not the saved document"); }
      } else if (step === 0) { name = "inspect_memory_knowledge"; args = {}; }
      else if (mode === "reuse") {
        if (step === 1) { name = "inspect_memory_knowledge"; args = { directory: `meetings/${knowledgeFields.topic_path}` }; }
        else if (step === 2) { assert.doesNotMatch(contextText, /SOURCE_ONLY_94ca8d|PRIVATE_ONLY_aa287d/); name = "read_memory_knowledge"; args = { meeting_id: reuseId }; }
        else { assert.match(contextText, /Transcript research/); message = assistant("not the saved document"); }
      } else if (step === 1) { name = "recall_memory"; args = query; }
      else if (mode === "transcript") {
        assert.match(contextText, /SOURCE_ONLY_94ca8d/, "main model must receive the recalled original text");
        if (step === 2) { name = "fetch_session"; args = { turn_id: turnId, before: 0, after: 0 }; }
        else if (step === 3) { name = "review_jev_filtered"; args = query; }
        else if (step === 4) { name = "finish_memory_recall"; args = { question: query.question, conclusion: conclusion("Transcript") }; }
        else message = assistant("not the saved document");
      } else {
        assert.match(contextText, /PRIVATE_ONLY_aa287d/, "main model must receive private answers in temporary context");
        if (step === 2) {
          const recalled = context.messages.findLast((value: any) => value.role === "toolResult" && value.toolName === "recall_memory");
          const match = /"consultation_id":\s*"([^"]+)"/.exec(recalled.content[0].text);
          assert.ok(match, "consultation ID must be returned to the main model");
          consultationId = match[1];
          name = "follow_up_session"; args = { consultation_id: consultationId, session_id: sourceId, question: "Which facts remain unverified?" };
        } else if (step === 3) { name = "finish_session_consultation"; args = { consultation_id: consultationId, conclusion: conclusion("Discussion") }; }
        else message = assistant("not the saved document");
      }
      if (name) message = { ...assistant(""), content: [{ type: "text", text: `${thinkingMarker} ${step > 1 ? sourceMarker : ""}` }, { type: "thinking", thinking: thinkingMarker }, { type: "toolCall", id: `${mode}-${step}`, name, arguments: args }], stopReason: "toolUse" };
      step++;
    }
    queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: message.stopReason, message }); });
    return stream;
  }, stream(...args: any[]) { return this.streamSimple(...args); },
};
const modelRuntime = await ModelRuntime.create({ refreshOnCreate: false });
modelRuntime.registerNativeProvider(provider);
const extension = (await import("../extensions/index.ts")).default;
const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false, keepRecentTokens: 0 } });
const resources = new DefaultResourceLoader({ cwd: home, agentDir: join(home, ".pi", "agent"), settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, extensionFactories: [extension], systemPrompt: "You are the main coding agent." });
await resources.reload();
const { session } = await createAgentSession({ cwd: home, model, modelRuntime, sessionManager: mainManager, resourceLoader: resources, settingsManager: settings, tools: ["inspect_memory_knowledge", "read_memory_knowledge", "recall_memory", "fetch_session", "review_jev_filtered", "finish_memory_recall", "write_okf", "follow_up_session", "finish_session_consultation"], thinkingLevel: "off" });
const { KeybindingsManager, TUI_KEYBINDINGS } = await import("@earendil-works/pi-tui");
let expectContextError = false;
const contextErrors: Array<{ event: string }> = [];
try {
  await session.bindExtensions({ mode: "tui", onError(error) {
    if (expectContextError && error.event === "context") { contextErrors.push(error); return; }
    throw new Error(JSON.stringify(error));
  }, uiContext: {
    notify() {}, setWidget() {}, async custom(build: any) {
      let selected: unknown;
      const component = build({ terminal: { rows: 30 }, requestRender() {} }, { fg(_role: string, text: string) { return text; }, bg(_role: string, text: string) { return text; } }, new KeybindingsManager(TUI_KEYBINDINGS), (value: unknown) => { selected = value; });
      component.handleInput("\r"); component.dispose(); return selected;
    },
  } as any });
  await session.prompt(query.question);
  assert.equal(step, 6, JSON.stringify({ calls: calls.map(call => ({ mode: call.mode, step: call.step })), messages: session.messages }, null, 2));
  const minutesRoot = join(configRoot, "knowledge", "meetings", knowledgeFields.topic_path);
  const transcriptIds = readdirSync(minutesRoot).filter(name => name !== "index.md");
  assert.equal(transcriptIds.length, 1);
  reuseId = transcriptIds[0];
  assert.equal((session.messages.at(-1) as any).content[0].text, "not the saved document", "saving does not replace the assistant's reply");
  const transcriptEntries = mainManager.getEntries().filter((entry: any) => entry.type === "message" && entry.message.role === "toolResult");
  assert.equal(transcriptEntries.length, 5);
  assert.ok(transcriptEntries.every((entry: any) => entry.message.details.memory_context === "transient"));
  assert.ok(mainManager.getEntries().filter((entry: any) => entry.type === "message" && entry.message.role === "assistant" && entry.message.stopReason === "toolUse").every((entry: any) => entry.message.content.every((block: any) => block.type === "toolCall")));
  assertClean(readFileSync(mainManager.getSessionFile()!, "utf8"));
  assert.match(readFileSync(join(minutesRoot, reuseId, "evidence-1.md"), "utf8"), /SOURCE_ONLY_94ca8d/, "portable OKF evidence remains intentionally saved outside JSONL");
  mode = "ordinary";
  await session.prompt("Explain a general programming concept");
  assert.equal(session.getLastAssistantText(), "ordinary answer");
  mode = "reuse"; step = 0;
  await session.prompt("Review the saved research conclusion");
  assert.equal((session.messages.at(-1) as any).content[0].text, "not the saved document", "reading saved OKF leaves the assistant's reply unchanged");
  assert.deepEqual(readdirSync(minutesRoot).filter(name => name !== "index.md"), transcriptIds);
  mode = "discussion"; step = 0; configure(true);
  await session.prompt("Review unresolved historical evidence");
  assert.equal((session.messages.at(-1) as any).content[0].text, "not the saved document", "Discussion saves do not replace the assistant's reply");
  assertClean(readFileSync(mainManager.getSessionFile()!, "utf8"));
  assert.equal(readFileSync(historical.getSessionFile()!, "utf8"), originalBytes);
  assert.ok(!existsSync(join(configRoot, "consultation-locks")));
  assert.match(readFileSync(join(minutesRoot, consultationId, "evidence-1.md"), "utf8"), /PRIVATE_ONLY_aa287d/);
  const indexedMain = getSession(`pi:${mainManager.getSessionId()}`);
  assertClean(indexedMain.turns);
  assert.equal(indexedMain.turns.length, 1);
  assert.equal(indexedMain.turns[0].user_text, "Explain a general programming concept");
  assert.doesNotMatch(JSON.stringify(indexedMain.turns), /Transcript research|Discussion research/, "entire package-tool turns, including their final OKF text, must stay outside SQLite");
  const idsBeforeContext = readdirSync(minutesRoot);
  mode = "context"; step = 0;
  await session.prompt("Save the current task as OKF without searching history");
  assert.equal(step, 2, "current-context writing needs only write_okf and the final answer");
  assert.deepEqual(calls.filter(call => call.mode === "context").map(call => call.step), [0, 1]);
  const contextId = readdirSync(minutesRoot).find(id => !idsBeforeContext.includes(id))!;
  assert.ok(contextId);
  const contextMarkdown = readFileSync(join(minutesRoot, contextId, "minutes.md"), "utf8");
  assert.equal((session.messages.at(-1) as any).content[0].text, "not the saved document", "current-context saves do not replace the assistant's reply");
  const contextEntry = [...mainManager.getEntries()].reverse().find((entry: any) => entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "write_okf") as any;
  assert.equal(contextEntry.message.details.memory_context, "transient");
  assert.doesNotMatch(JSON.stringify(contextEntry.message), /Current context research|Meeting Minutes/);
  const contextRequest = calls.find(call => call.mode === "context" && call.step === 1)!;
  const modelResult = contextRequest.context.messages.findLast((message: any) => message.role === "toolResult" && message.toolName === "write_okf");
  assert.equal(modelResult.content[0].text, contextMarkdown, "the model receives the complete saved document in temporary context");
  assert.equal(readFileSync(historical.getSessionFile()!, "utf8"), originalBytes);
  assert.equal(getSession(`pi:${mainManager.getSessionId()}`).turns.length, 1, "write_okf turns must stay outside SQLite");
  assertClean(readFileSync(mainManager.getSessionFile()!, "utf8"));
  mode = "compaction";
  await session.compact();
  assert.ok(calls.some(call => call.mode === "compaction"));
  assertClean(readFileSync(mainManager.getSessionFile()!, "utf8"));
  mode = "ordinary";
  await session.prompt("An unrelated question after compaction");
  assert.equal(session.getLastAssistantText(), "ordinary answer");
  // Real SDK requests load every topic from the current global root without a tool call.
  const automaticRoot = join(home, "global-okf");
  configure(false, automaticRoot);
  const bodyMarker = "AUTO_OKF_BODY_ONLY";
  const evidenceMarker = "AUTO_OKF_EVIDENCE_ONLY";
  function writeAutomaticMinutes(relative: string, title: string): string {
    const path = join(automaticRoot, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `---\ntype: Meeting Minutes\ntitle: ${title}\ndescription: Automatic memory summary\ntags: [memory, runtime]\nproducer_data:\n  enabled: true\n  count: 7\n  notes: |\n    first line\n    second line\n---\n\n${bodyMarker}\n`);
    return path;
  }
  const firstRelative = "meetings/operations/deep/auto-first/minutes.md";
  const secondRelative = "meetings/research/auto-second/minutes.md";
  const firstPath = writeAutomaticMinutes(firstRelative, "AUTO_OKF_FIRST");
  const secondPath = writeAutomaticMinutes(secondRelative, "AUTO_OKF_SECOND");
  writeFileSync(join(dirname(firstPath), "evidence-1.md"), evidenceMarker);
  function latestAutomaticCatalogues(): any[] {
    return calls.at(-1)!.context.messages.flatMap((message: any) => message.content)
      .filter((block: any) => block.type === "text" && block.text.startsWith('{"notice":'))
      .map((block: any) => JSON.parse(block.text))
      .filter((value: any) => value.knowledge_root === automaticRoot);
  }
  await session.prompt("Use the available memory catalogue without tools");
  const catalogues = latestAutomaticCatalogues();
  assert.equal(catalogues.length, 1);
  assert.equal(catalogues[0].meetings.length, 2);
  const firstMeeting = catalogues[0].meetings.find((meeting: any) => meeting.meeting_id === "auto-first");
  assert.equal(firstMeeting.relative_path, firstRelative);
  assert.deepEqual(firstMeeting.frontmatter, {
    type: "Meeting Minutes", title: "AUTO_OKF_FIRST", description: "Automatic memory summary",
    tags: ["memory", "runtime"], producer_data: { enabled: true, count: 7, notes: "first line\nsecond line\n" },
  });
  assert.equal(catalogues[0].meetings.find((meeting: any) => meeting.meeting_id === "auto-second").frontmatter.title, "AUTO_OKF_SECOND");
  assert.doesNotMatch(JSON.stringify(calls.at(-1)!.context), /AUTO_OKF_BODY_ONLY|AUTO_OKF_EVIDENCE_ONLY/);

  // Reprojection replaces a previous catalogue without mutating its input.
  const projected = injectOkfContext([plain]);
  const originalProjection = structuredClone(projected);
  assert.equal(injectOkfContext(projected).filter(message => message.role === "custom").length, 1);
  assert.deepEqual(projected, originalProjection);
  writeAutomaticMinutes(firstRelative, "AUTO_OKF_UPDATED");
  rmSync(secondPath);
  const thirdRelative = "meetings/new-topic/auto-third/minutes.md";
  const thirdPath = writeAutomaticMinutes(thirdRelative, "AUTO_OKF_THIRD");
  await session.prompt("Use the refreshed memory catalogue without tools");
  const refreshed = latestAutomaticCatalogues();
  assert.equal(refreshed.length, 1);
  assert.deepEqual(refreshed[0].meetings.map((meeting: any) => meeting.frontmatter.title).sort(), ["AUTO_OKF_THIRD", "AUTO_OKF_UPDATED"]);
  assert.doesNotMatch(readFileSync(mainManager.getSessionFile()!, "utf8"), /AUTO_OKF_/);
  assert.doesNotMatch(JSON.stringify(getSession(`pi:${mainManager.getSessionId()}`).turns), /AUTO_OKF_/);

  // Parsing failures propagate instead of returning a partial or cached catalogue.
  writeFileSync(firstPath, "---\ntype: [\n---\n");
  assert.throws(() => injectOkfContext(projected));
  assert.deepEqual(projected, originalProjection);
  expectContextError = true;
  await session.prompt("Report a failed memory catalogue load");
  expectContextError = false;
  assert.ok(contextErrors.some(error => error.event === "context"));
  assert.equal(latestAutomaticCatalogues().length, 0, "Pi reports the failure without injecting a partial or previous catalogue");
  rmSync(firstPath); rmSync(thirdPath);
  assert.deepEqual(injectOkfContext(projected), [plain], "removing all meetings also removes the old request catalogue");
  console.log("memory-context tests passed: SDK evidence boundaries, automatic OKF metadata loading and refresh, request isolation, parsing failures, persistence, indexing and compaction");
} finally { session.dispose(); getDb().close(); rmSync(home, { recursive: true, force: true }); }
