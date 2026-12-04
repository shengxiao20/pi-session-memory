// Execute one scenario with the real extension in the parent's private HOME.
// Each step is captured and graded before the same session receives its next prompt.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { registerMemoryExtension } from "../../../../extensions/index.ts";
import { getDb } from "../../../../src/history/storage/db.ts";
import { checkStep, scenarioVerdict, stepVerdict, type KnowledgeSnapshot, type SavedArtifact, type ToolTrace } from "../assessment/checks.ts";
import { readSavedArtifact, snapshotKnowledge, writeStepTraces } from "../observation/artifacts.ts";
import { executeSteps } from "./steps.ts";
import { inspectHistoryFiles, prepareScenario, prepareStepHistories, type PreparedHistory } from "../scenarios/fixtures.ts";
import { ConsultationObserver } from "../observation/consultation-observer.ts";
import { judgeStep } from "../assessment/judge.ts";
import { getScenario, resultTool, type ScenarioStep } from "../scenarios/scenario.ts";
import type { RunOptions } from "./options.ts";
import { MetricsCollector, observeSessionMetrics } from "../observation/metrics.ts";

function saveJson(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value, null, 2)); }

async function run(options: RunOptions): Promise<void> {
  const { output, home, agent, judge, timeoutMs } = options;
  assert.equal(homedir(), home, "Worker HOME must be isolated before importing plugin code");
  assert.equal(process.env.MEMORY_DB_PATH, join(home, "memory.db"));
  const scenario = getScenario(options.scenario);
  const workdir = join(home, "work");
  const agentDir = join(home, ".pi/agent");
  const knowledgeRoot = join(home, "knowledge");
  for (const directory of [workdir, join(agentDir, "pi-session-memory")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(agentDir, "pi-session-memory/config.json"), JSON.stringify({ recallMode: scenario.recallMode, recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot, ...(scenario.recallMode === "discussion" ? { consultation: { timeoutMs } } : {}) }));
  const traces: ToolTrace[] = [];
  const extensionErrors: { stepId?: string; error: unknown }[] = [];
  const results: { id: string; status: "PASS" | "FAIL" }[] = [];
  let activeStep: ScenarioStep | undefined;
  let before: KnowledgeSnapshot | undefined;
  let priorArtifact: SavedArtifact | undefined;
  let sequence = 0;
  let session: AgentSession | undefined;
  const start = Date.now();
  const identity = { agent, judge };
  const fixtures: PreparedHistory[] = [];
  const metrics = new MetricsCollector(value => saveJson(join(output, "steps", value.stepId, "metrics.json"), value));
  const observer = new ConsultationObserver(fixtures, value => {
    assert(activeStep, "Consultation observation requires an active step");
    saveJson(join(output, "steps", activeStep.id, "consultation.json"), value);
  }, metrics);
  try {
    fixtures.push(...prepareScenario(scenario, home));
    const runtime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json"), modelsStorePath: join(home, "models-store.json"), refreshOnCreate: false });
    if (runtime.getError()) throw new Error(runtime.getError());
    const separator = agent.indexOf("/");
    const model = runtime.getModel(agent.slice(0, separator), agent.slice(separator + 1));
    if (!model) throw new Error(`Agent model unavailable: ${agent}`);
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs } } });
    const resourceLoader = new DefaultResourceLoader({
      cwd: workdir, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      extensionFactories: [pi => registerMemoryExtension(pi, observer.runtime), pi => {
        // Observe after MemoryContext injects real results. This observer never modifies messages or tools.
        pi.on("context", event => {
          for (const message of event.messages) {
            if (message.role !== "toolResult") continue;
            const trace = traces.find(item => item.callId === message.toolCallId && item.stepId === activeStep?.id);
            if (trace && !trace.restoredResult) {
              trace.restoredResult = structuredClone({ content: message.content, details: message.details });
              writeStepTraces(output, trace.stepId, traces);
            }
          }
        });
      }],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, [], "Extension loading failed");
    const created = await createAgentSession({ cwd: workdir, agentDir, modelRuntime: runtime, model, thinkingLevel: "low", settingsManager, resourceLoader, sessionManager: SessionManager.create(workdir) });
    session = created.session;
    assert(!created.modelFallbackMessage, created.modelFallbackMessage);
    observeSessionMetrics(session, metrics);
    session.subscribe((event: AgentSessionEvent) => {
      if (event.type !== "tool_execution_start" && event.type !== "tool_execution_end") return;
      const seq = ++sequence;
      if (event.type === "tool_execution_start") {
        assert(activeStep, "Tool execution requires an active scenario step");
        traces.push({ stepId: activeStep.id, callId: event.toolCallId, name: event.toolName, args: structuredClone(event.args), start: seq });
        writeStepTraces(output, activeStep.id, traces);
      }
      if (event.type === "tool_execution_end") {
        const trace = traces.find(item => item.callId === event.toolCallId);
        assert(trace, "Tool completion must follow its execution start");
        Object.assign(trace, { end: seq, isError: event.isError, result: structuredClone(event.result) });
        writeStepTraces(output, trace.stepId, traces);
      }
    });
    await session.bindExtensions({ mode: "rpc", onError: error => { extensionErrors.push({ stepId: activeStep?.id, error }); } });
    // Stage only this step's histories after freezing its initial knowledge state.
    for await (const execution of executeSteps(session, scenario.steps, step => {
      observer.reset();
      activeStep = step;
      before = undefined;
      const stepDir = join(output, "steps", step.id);
      mkdirSync(stepDir, { recursive: true });
      metrics.beginStep(step.id);
      before = snapshotKnowledge(knowledgeRoot);
      saveJson(join(stepDir, "input.json"), { prompt: step.prompt, sessionId: session!.sessionId });
      writeStepTraces(output, step.id, traces);
      if (step.id !== scenario.steps[0]!.id) fixtures.push(...prepareStepHistories(scenario, home, step.id));
    })) {
      const { step, answer, dialogue, continuity } = execution;
      const stepDir = join(output, "steps", step.id);
      assert(before, "Step requires a before snapshot");
      // Freeze evidence before grading; later steps can change shared files.
      const localTraces = structuredClone(traces.filter(trace => trace.stepId === step.id));
      writeFileSync(join(stepDir, "answer.md"), answer);
      saveJson(join(stepDir, "dialogue.json"), dialogue);
      const after = snapshotKnowledge(knowledgeRoot);
      const storage = { existing: priorArtifact, meetings: after.meetings, before, after };
      saveJson(join(stepDir, "storage.json"), storage);
      const saveName = resultTool(step);
      const save = localTraces.filter(trace => trace.name === saveName && trace.end !== undefined && trace.isError === false).at(-1);
      const artifact = save ? readSavedArtifact(save.restoredResult?.details, knowledgeRoot) : undefined;
      if (artifact) saveJson(join(stepDir, "artifact.json"), artifact);
      const consultation = observer.snapshot();
      const checks = checkStep(step, localTraces, answer, artifact, storage, { historyFiles: inspectHistoryFiles(fixtures), consultation });
      checks.push({ id: "conversation-continuity", passed: continuity, evidence: JSON.stringify({ sessionId: execution.sessionId, dialogue }) });
      const errors = extensionErrors.filter(error => error.stepId === undefined || error.stepId === step.id);
      checks.push({ id: "extension-errors", passed: errors.length === 0, evidence: JSON.stringify(errors) });
      saveJson(join(stepDir, "checks.json"), checks);
      // Deterministic checks and model criteria both contribute to the verdict.
      const verdict = await judgeStep(runtime, judge, step, { fixtures: scenario.fixtures, consultation, executions: localTraces, dialogue, priorArtifact, savedArtifact: artifact, storage, finalAnswer: answer }, stepDir, timeoutMs, metrics);
      saveJson(join(stepDir, "judge.json"), verdict);
      metrics.completeStep();
      const status = stepVerdict(checks, verdict.criteria);
      results.push({ id: step.id, status });
      if (artifact) priorArtifact = artifact;
    }
    const status = scenarioVerdict(scenario.steps.map(step => step.id), results);
    saveJson(join(output, "summary.json"), { ...identity, status, durationMs: Date.now() - start });
    process.exitCode = status === "PASS" ? 0 : 1;
  } catch (error) {
    if (activeStep) {
      const stepDir = join(output, "steps", activeStep.id);
      writeStepTraces(output, activeStep.id, traces);
      if (before) {
        const after = snapshotKnowledge(knowledgeRoot);
        saveJson(join(stepDir, "storage.json"), { existing: priorArtifact, meetings: after.meetings, before, after });
      }
    }
    saveJson(join(output, "summary.json"), { ...identity, status: "ERROR", durationMs: Date.now() - start, errorStep: activeStep?.id, error: error instanceof Error ? error.stack : String(error) });
    process.exitCode = 1;
  } finally {
    // Release participants before disposing the main session and database.
    try { await observer.runtime.close(); }
    finally { session?.dispose(); getDb().close(); }
  }
}

const options = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as RunOptions;
await run(options);
