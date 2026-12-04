// Execute and observe the complete scenario before assessing its behavior.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { registerMemoryExtension } from "../../../../extensions/index.ts";
import { getDb } from "../../../../src/history/storage/db.ts";
import type { KnowledgeSnapshot, ToolTrace } from "../assessment/checks.ts";
import { checkScenario } from "../assessment/scenario-checks.ts";
import { judgeScenario } from "../assessment/scenario-judge.ts";
import { assessmentVerdict, type ObservedEffect, type ScenarioTrajectory, type TrajectoryTurn } from "../assessment/trajectory.ts";
import { captureKnowledgeArtifacts, snapshotKnowledge, writeStepTraces } from "../observation/artifacts.ts";
import { snapshotIndexedEvidence } from "../observation/indexed-evidence.ts";
import { executeSteps } from "./steps.ts";
import { inspectHistoryFiles, prepareScenario, prepareStepHistories, type PreparedHistory } from "../scenarios/fixtures.ts";
import { ConsultationObserver } from "../observation/consultation-observer.ts";
import { getScenario, type ScenarioStep } from "../scenarios/scenario.ts";
import type { RunOptions } from "./options.ts";
import { MetricsCollector, observeSessionMetrics } from "../observation/metrics.ts";

function saveJson(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value, null, 2)); }
async function run(options: RunOptions): Promise<void> {
  const { output, home, agent, judge, timeoutMs } = options;
  assert.equal(homedir(), home, "Worker HOME must be isolated before importing plugin code");
  assert.equal(process.env.MEMORY_DB_PATH, join(home, "memory.db"));
  const scenario = getScenario(options.scenario);
  const workdir = join(home, "work"), agentDir = join(home, ".pi/agent"), knowledgeRoot = join(home, "knowledge");
  for (const directory of [workdir, join(agentDir, "pi-session-memory")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(agentDir, "pi-session-memory/config.json"), JSON.stringify({ recallMode: scenario.recallMode, recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot, ...(scenario.recallMode === "discussion" ? { consultation: { timeoutMs } } : {}) }));
  const traces: ToolTrace[] = [], effects: ObservedEffect[] = [], turns: TrajectoryTurn[] = [];
  const effectStarts = new Map<string, KnowledgeSnapshot>();
  const extensionErrors: { stepId?: string; error: unknown }[] = [];
  let activeStep: ScenarioStep | undefined, before: KnowledgeSnapshot | undefined;
  let sequence = 0, turnStart = 0;
  let session: AgentSession | undefined;
  const start = Date.now(), identity = { agent, judge, assessmentScope: "scenario" };
  const fixtures: PreparedHistory[] = [];
  const metrics = new MetricsCollector(value => saveJson(value.stepId === "scenario-judge" ? join(output, "metrics.json") : join(output, "steps", value.stepId, "metrics.json"), value));
  const observer = new ConsultationObserver(fixtures, value => saveJson(join(output, "consultation.json"), value), metrics, () => ++sequence);
  const saveEvents = () => saveJson(join(output, "events.json"), { traces, effects, turns, extensionErrors });
  try {
    fixtures.push(...prepareScenario(scenario, home));
    const runtime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json"), modelsStorePath: join(home, "models-store.json"), refreshOnCreate: false });
    if (runtime.getError()) throw new Error(runtime.getError());
    const separator = agent.indexOf("/"), model = runtime.getModel(agent.slice(0, separator), agent.slice(separator + 1));
    if (!model) throw new Error(`Agent model unavailable: ${agent}`);
    const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false, provider: { maxRetries: 0, timeoutMs } } });
    const resourceLoader = new DefaultResourceLoader({
      cwd: workdir, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
      extensionFactories: [pi => registerMemoryExtension(pi, observer.runtime), pi => {
        pi.on("context", event => {
          for (const message of event.messages) {
            if (message.role !== "toolResult") continue;
            const trace = traces.find(item => item.callId === message.toolCallId);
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
        assert(activeStep, "Tool execution requires an active scenario input");
        effectStarts.set(event.toolCallId, snapshotKnowledge(knowledgeRoot));
        traces.push({ stepId: activeStep.id, callId: event.toolCallId, name: event.toolName, args: structuredClone(event.args), start: seq });
        writeStepTraces(output, activeStep.id, traces);
      } else {
        const trace = traces.find(item => item.callId === event.toolCallId), prior = effectStarts.get(event.toolCallId);
        assert(trace && prior, "Tool completion requires a start observation");
        Object.assign(trace, { end: seq, isError: event.isError, result: structuredClone(event.result) });
        effects.push({ callId: trace.callId, stepId: trace.stepId, at: seq, before: prior, after: snapshotKnowledge(knowledgeRoot), historyFiles: inspectHistoryFiles(fixtures) });
        effectStarts.delete(trace.callId);
        writeStepTraces(output, trace.stepId, traces);
        saveEvents();
      }
    });
    await session.bindExtensions({ mode: "rpc", onError: error => { extensionErrors.push({ stepId: activeStep?.id, error }); } });
    for await (const execution of executeSteps(session, scenario.steps, step => {
      activeStep = step;
      turnStart = ++sequence;
      const directory = join(output, "steps", step.id);
      mkdirSync(directory, { recursive: true });
      metrics.beginStep(step.id);
      before = snapshotKnowledge(knowledgeRoot);
      saveJson(join(directory, "input.json"), { prompt: step.prompt, sessionId: session!.sessionId, at: turnStart });
      writeStepTraces(output, step.id, traces);
      if (step.id !== scenario.steps[0]!.id) fixtures.push(...prepareStepHistories(scenario, home, step.id));
    })) {
      assert(before, "Input requires a before snapshot");
      const directory = join(output, "steps", execution.step.id), after = snapshotKnowledge(knowledgeRoot);
      const storage = { meetings: after.meetings, before, after };
      if (execution.answer !== undefined) writeFileSync(join(directory, "answer.md"), execution.answer);
      saveJson(join(directory, "dialogue.json"), execution.dialogue);
      saveJson(join(directory, "storage.json"), storage);
      turns.push({ stepId: execution.step.id, question: execution.step.prompt, submitted: execution.submitted, ...(execution.answer !== undefined ? { answer: execution.answer } : {}), status: execution.error ? "incomplete" : "complete", ...(execution.error ? { error: execution.error } : {}), sessionId: execution.sessionId, continuity: execution.continuity, start: turnStart, end: ++sequence, storage, historyFiles: inspectHistoryFiles(fixtures) });
      saveEvents();
      metrics.completeStep();
    }
    const finalKnowledge = snapshotKnowledge(knowledgeRoot), captured = captureKnowledgeArtifacts(knowledgeRoot, finalKnowledge);
    const trajectory: ScenarioTrajectory = structuredClone({ scope: "scenario", scenarioId: scenario.id, turns, traces, effects, consultation: observer.snapshot(), indexedTurns: snapshotIndexedEvidence(), extensionErrors, finalKnowledge, artifacts: captured.artifacts, validation: captured.validation });
    saveJson(join(output, "trajectory.json"), trajectory);
    const checks = checkScenario(scenario, trajectory);
    saveJson(join(output, "checks.json"), checks);
    metrics.beginStep("scenario-judge");
    const criteria = await judgeScenario(runtime, judge, scenario, trajectory, output, timeoutMs, metrics);
    metrics.completeStep();
    const status = assessmentVerdict(checks, criteria);
    saveJson(join(output, "assessment.json"), { scope: "scenario", scenarioId: scenario.id, checks, criteria, status });
    saveJson(join(output, "summary.json"), { ...identity, status, durationMs: Date.now() - start });
    process.exitCode = status === "PASS" ? 0 : 1;
  } catch (error) {
    saveEvents();
    if (activeStep && before) {
      const after = snapshotKnowledge(knowledgeRoot);
      saveJson(join(output, "steps", activeStep.id, "storage.json"), { meetings: after.meetings, before, after });
    }
    saveJson(join(output, "summary.json"), { ...identity, status: "ERROR", durationMs: Date.now() - start, errorStep: activeStep?.id, error: error instanceof Error ? error.stack : String(error) });
    process.exitCode = 1;
  } finally {
    // Harness cleanup happens after observations, so leaked participants stay visible.
    try { await observer.runtime.close(); }
    finally { session?.dispose(); getDb().close(); }
  }
}
const options = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as RunOptions;
await run(options);
