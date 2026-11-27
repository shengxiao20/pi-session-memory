import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import memoryExtension from "../../extensions/index.ts";
import { getDb, getHistoryStats } from "../../src/history/db.ts";
import { checkStep, scenarioVerdict, stepVerdict, type Check, type KnowledgeSnapshot, type SavedArtifact, type ToolTrace } from "./checks.ts";
import { readSavedArtifact, snapshotKnowledge } from "./artifacts.ts";
import { executeSteps } from "./steps.ts";
import { prepareScenario } from "./fixtures.ts";
import { judgeStep } from "./judge.ts";
import { getScenario, type ScenarioStep } from "./scenario.ts";
import type { RunOptions } from "./cli.ts";

function saveJson(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value, null, 2)); }

async function run(options: RunOptions): Promise<void> {
  const { repository, output, home, agent, judge, timeoutMs } = options;
  assert.equal(homedir(), home, "Worker HOME must be isolated before importing plugin code");
  assert.equal(process.env.MEMORY_DB_PATH, join(home, "memory.db"));
  const scenario = getScenario(options.scenario);
  const workdir = join(home, "work");
  const agentDir = join(home, ".pi/agent");
  const knowledgeRoot = join(home, "knowledge");
  const fixtureDir = join(output, "fixtures");
  for (const directory of [workdir, fixtureDir, join(output, "artifacts"), join(agentDir, "pi-session-memory")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(agentDir, "pi-session-memory/config.json"), JSON.stringify({ recallMode: "normal", recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot }));
  const traces: ToolTrace[] = [];
  const extensionErrors: { stepId?: string; error: unknown }[] = [];
  const results: { id: string; status: "PASS" | "FAIL"; checks: Check[]; judge: Awaited<ReturnType<typeof judgeStep>>; durationMs: number }[] = [];
  let activeStep: ScenarioStep | undefined;
  let before: KnowledgeSnapshot | undefined;
  let databaseBefore: ReturnType<typeof getHistoryStats> | undefined;
  let sequence = 0;
  let session: AgentSession | undefined;
  const start = Date.now();
  const metadata = {
    scenario: scenario.id, agent, judge, judgeUsesSameModel: agent === judge, node: process.version,
    git: { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(), status: execFileSync("git", ["status", "--short"], { cwd: repository, encoding: "utf8" }) },
    config: { recallMode: "normal", recallLimit: 20, jevEnable: false }, sessionId: undefined as string | undefined,
  };
  saveJson(join(output, "scenario.json"), scenario);
  saveJson(join(output, "metadata.json"), metadata);
  const record = (event: unknown, stepId = activeStep?.id) => {
    const seq = ++sequence;
    appendFileSync(join(output, "events.jsonl"), `${JSON.stringify({ sequence: seq, timestamp: new Date().toISOString(), stepId, event })}\n`);
    return seq;
  };
  try {
    const seeded = prepareScenario(scenario, home, fixtureDir, knowledgeRoot);
    saveJson(join(output, "preparation.json"), seeded);
    databaseBefore = seeded.databaseBefore;
    let priorArtifact: SavedArtifact | undefined = seeded.existing;
    const runtime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json"), modelsStorePath: join(home, "models-store.json"), refreshOnCreate: false });
    if (runtime.getError()) throw new Error(runtime.getError());
    const separator = agent.indexOf("/");
    const model = runtime.getModel(agent.slice(0, separator), agent.slice(separator + 1));
    if (!model) throw new Error(`Agent model unavailable: ${agent}`);
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs } } });
    const resourceLoader = new DefaultResourceLoader({
      cwd: workdir, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      extensionFactories: [memoryExtension, pi => {
        // Observe after MemoryContext injects real results. This observer never modifies messages or tools.
        pi.on("context", event => {
          for (const message of event.messages) {
            if (message.role !== "toolResult") continue;
            const trace = traces.find(item => item.callId === message.toolCallId);
            if (trace && !trace.restoredResult) {
              trace.restoredResult = structuredClone({ content: message.content, details: message.details });
              record({ type: "restored_tool_result", callId: trace.callId, result: trace.restoredResult }, trace.stepId);
            }
          }
        });
      }],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, [], "Extension loading failed");
    const created = await createAgentSession({ cwd: workdir, agentDir, modelRuntime: runtime, model, thinkingLevel: "low", settingsManager, resourceLoader, sessionManager: SessionManager.create(workdir) });
    session = created.session;
    metadata.sessionId = session.sessionId;
    saveJson(join(output, "metadata.json"), metadata);
    assert(!created.modelFallbackMessage, created.modelFallbackMessage);
    session.subscribe((event: AgentSessionEvent) => {
      if (!["tool_execution_start", "tool_execution_end", "tool_execution_update", "message_end", "agent_settled", "agent_end", "auto_retry_start"].includes(event.type)) return;
      const seq = record(event);
      if (event.type === "tool_execution_start") {
        assert(activeStep, "Tool execution requires an active scenario step");
        traces.push({ stepId: activeStep.id, callId: event.toolCallId, name: event.toolName, args: structuredClone(event.args), start: seq });
      }
      if (event.type === "tool_execution_end") {
        const trace = traces.find(item => item.callId === event.toolCallId);
        assert(trace, "Tool completion must follow its execution start");
        Object.assign(trace, { end: seq, isError: event.isError, result: structuredClone(event.result) });
      }
    });
    await session.bindExtensions({ mode: "rpc", onError: error => { extensionErrors.push({ stepId: activeStep?.id, error }); record({ type: "extension_error", error }); } });
    let stepStart = start;
    for await (const execution of executeSteps(session, scenario.steps, (step, priorDialogue) => {
      activeStep = step;
      stepStart = Date.now();
      const stepDir = join(output, "steps", step.id);
      mkdirSync(stepDir, { recursive: true });
      mkdirSync(join(output, "judge", step.id), { recursive: true });
      before = snapshotKnowledge(knowledgeRoot);
      saveJson(join(stepDir, "input.json"), { prompt: step.prompt, activeTools: session!.getActiveToolNames(), sessionId: session!.sessionId, priorDialogue });
      saveJson(join(stepDir, "storage-before.json"), before);
      record({ type: "step_start", id: step.id });
    })) {
      const { step, answer, dialogue, continuity } = execution;
      const stepDir = join(output, "steps", step.id);
      assert(before, "Step requires a before snapshot");
      const localTraces = structuredClone(traces.filter(trace => trace.stepId === step.id));
      writeFileSync(join(stepDir, "answer.md"), answer);
      saveJson(join(stepDir, "traces.json"), localTraces);
      saveJson(join(stepDir, "dialogue.json"), dialogue);
      const after = snapshotKnowledge(knowledgeRoot);
      const storage = { existing: priorArtifact, meetings: after.meetings, before, after };
      saveJson(join(stepDir, "storage.json"), storage);
      if (existsSync(knowledgeRoot)) cpSync(knowledgeRoot, join(stepDir, "knowledge"), { recursive: true });
      const saveName = step.expectations.route === "transcript" ? "finish_memory_recall" : "write_okf";
      const save = localTraces.filter(trace => trace.name === saveName && trace.end !== undefined && trace.isError === false).at(-1);
      const artifact = save ? readSavedArtifact(save.restoredResult?.details, knowledgeRoot) : undefined;
      if (artifact) saveJson(join(stepDir, "artifact.json"), artifact);
      const checks = checkStep(step, localTraces, answer, artifact, storage);
      checks.push({ id: "conversation-continuity", passed: continuity, evidence: JSON.stringify({ sessionId: execution.sessionId, dialogue }) });
      if (step.expectations.route === "transcript") {
        const recall = localTraces.find(trace => trace.name === "recall_memory" && trace.restoredResult);
        const recallText = JSON.stringify(recall?.restoredResult);
        checks.push({ id: "both-fixtures-retrieved", passed: seeded.fixtures.every(fixture => recallText.includes(fixture.sessionId)), evidence: JSON.stringify(seeded.fixtures) });
      }
      const errors = extensionErrors.filter(error => error.stepId === undefined || error.stepId === step.id);
      checks.push({ id: "extension-errors", passed: errors.length === 0, evidence: JSON.stringify(errors) });
      saveJson(join(stepDir, "checks.json"), checks);
      const verdict = await judgeStep(runtime, judge, step, { fixtures: scenario.fixtures, executions: localTraces, dialogue, priorArtifact, savedArtifact: artifact, storage, finalAnswer: answer }, join(output, "judge", step.id), timeoutMs);
      saveJson(join(stepDir, "judge.json"), verdict);
      const status = stepVerdict(checks, verdict.criteria);
      results.push({ id: step.id, status, checks, judge: verdict, durationMs: Date.now() - stepStart });
      record({ type: "step_complete", id: step.id, status });
      if (artifact) priorArtifact = artifact;
    }
    const status = scenarioVerdict(scenario.steps.map(step => step.id), results);
    const usage = session.messages.filter(message => message.role === "assistant").map(message => ({ model: message.model, usage: message.usage }));
    saveJson(join(output, "summary.json"), { ...metadata, status, durationMs: Date.now() - start, steps: results, agentUsage: usage });
    process.exitCode = status === "PASS" ? 0 : 1;
  } catch (error) {
    if (activeStep) saveJson(join(output, "steps", activeStep.id, "traces.json"), traces.filter(trace => trace.stepId === activeStep!.id));
    saveJson(join(output, "summary.json"), { ...metadata, status: "ERROR", durationMs: Date.now() - start, errorStep: activeStep?.id, steps: results, error: error instanceof Error ? error.stack : String(error), extensionErrors });
    process.exitCode = 1;
  } finally {
    saveJson(join(output, "database.json"), { before: databaseBefore, after: getHistoryStats(), turns: getDb().prepare("SELECT session_id, turn_id, user_text, reply_text FROM turns ORDER BY ts").all(), meetings: snapshotKnowledge(knowledgeRoot).meetings });
    if (existsSync(knowledgeRoot)) cpSync(knowledgeRoot, join(output, "artifacts/knowledge"), { recursive: true });
    const sessionFile = session?.sessionManager.getSessionFile();
    if (sessionFile) copyFileSync(sessionFile, join(output, "artifacts/agent-session.jsonl"));
    session?.dispose();
    getDb().close();
  }
}

const options = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as RunOptions;
await run(options);
