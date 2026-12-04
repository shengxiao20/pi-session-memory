import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { MetricsCollector, observeSessionMetrics, readStepMetrics, summarizeUsage, type StepMetrics } from "../../evaluation/e2e/src/observation/metrics.ts";
import { executeSteps } from "../../evaluation/e2e/src/execution/steps.ts";
import { judgeStep } from "../../evaluation/e2e/src/assessment/judge.ts";
import { currentContextSave } from "../../evaluation/e2e/config/scenarios.ts";
import { loadReportScenario } from "../../evaluation/e2e/src/report/report-data.ts";

const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const { createAssistantMessageEventStream } = await import(aiPath);
const root = mkdtempSync(join(tmpdir(), "pi-e2e-metrics-"));
let session: AgentSession | undefined;
try {
  const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: join(root, "models.json"), modelsStorePath: join(root, "models-store.json"), refreshOnCreate: false });
  const base = { provider: "metrics-fixture", api: "openai-completions" as const, name: "Fixture", baseUrl: "https://unused.invalid", reasoning: false, input: ["text"] as ("text")[], contextWindow: 1000000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
  const agent = { ...base, id: "claude-sonnet-4-6" };
  const judge = { ...base, id: "gpt-6-luna" };
  const usage = { input: 100, output: 20, cacheRead: 5, cacheWrite: 10, cacheWrite1h: 5, reasoning: 7, totalTokens: 135, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  let mainCalls = 0;
  let toolCalls = 0;
  let fail = false;
  const provider: NonNullable<ReturnType<ModelRuntime["getProvider"]>> = {
    id: base.provider, name: "Fixture", getModels: () => [agent, judge],
    auth: { apiKey: { name: "Fixture", resolve: async () => ({ auth: { apiKey: "fixture-only" } }) } },
    streamSimple(model, context) {
      const grading = model.id === judge.id;
      const callTool = !grading && ++mainCalls === 1;
      const text = grading ? JSON.stringify({ criteria: (JSON.parse(context.messages[0]!.content as string) as { criteria: { id: string }[] }).criteria.map(criterion => ({ id: criterion.id, passed: true, evidence: "Fixture model response" })) }) : `Answer ${mainCalls}`;
      const message = { role: "assistant" as const, api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(), stopReason: fail ? "error" as const : callTool ? "toolUse" as const : "stop" as const, content: callTool ? [{ type: "toolCall" as const, id: "fixture-call", name: "fixture_tool", arguments: {} }] : [{ type: "text" as const, text }], usage: grading ? { ...usage, input: 40, output: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, totalTokens: 50 } : usage, ...(fail ? { errorMessage: "Fixture transport failure" } : {}) };
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        stream.push({ type: "start", partial: message });
        stream.push(fail ? { type: "error", reason: "error", error: message } : { type: "done", reason: message.stopReason, message });
      });
      return stream;
    },
    stream(model, context) { return this.streamSimple(model, context); }
  };
  runtime.registerNativeProvider(provider);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
  const resourceLoader = new DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true });
  await resourceLoader.reload();
  const manager = SessionManager.inMemory(root);
  manager.appendMessage({ role: "user", content: "Existing history", timestamp: 1 });
  manager.appendMessage({ role: "assistant", content: [{ type: "text", text: "Existing answer" }], api: agent.api, provider: agent.provider, model: agent.id, timestamp: 2, stopReason: "stop", usage: { ...usage, input: 999999, totalTokens: 1000034 } });
  session = (await createAgentSession({ cwd: root, agentDir: root, modelRuntime: runtime, model: agent, settingsManager, resourceLoader, sessionManager: manager, noTools: "builtin", tools: ["fixture_tool"], customTools: [{ name: "fixture_tool", label: "Fixture", description: "Fixture", parameters: Type.Object({}), execute: async () => { toolCalls++; return { content: [{ type: "text", text: "Tool result" }], details: {} }; } }] })).session;

  // Required: each real SDK model round is attributed once, old history and
  // tool executions are excluded, and per-step usage survives on disk.
  // Executes the same collector/subscription/step/Judge paths as the worker.
  // Mock only the external model transport. Detects lost tool-use rounds,
  // cross-step leakage, Judge mixing, reasoning double counting, and lost data.
  const published: StepMetrics[] = [];
  const metrics = new MetricsCollector(value => {
    published.push(value);
    writeFileSync(join(root, "steps", value.stepId, "metrics.json"), JSON.stringify(value));
  });
  observeSessionMetrics(session, metrics);
  const recorded: StepMetrics[] = [];
  for await (const execution of executeSteps(session, currentContextSave.steps, step => {
    mkdirSync(join(root, "steps", step.id), { recursive: true });
    metrics.beginStep(step.id);
  })) {
    await judgeStep(runtime, `${judge.provider}/${judge.id}`, execution.step, { fixtures: [], dialogue: execution.dialogue, executions: [], storage: { meetings: [] }, finalAnswer: execution.answer }, join(root, "steps", execution.step.id), 10000, metrics);
    metrics.completeStep();
    const saved = readStepMetrics(JSON.parse(readFileSync(join(root, "steps", execution.step.id, "metrics.json"), "utf8")), execution.step.id);
    assert.deepEqual(saved, metrics.snapshot());
    recorded.push(saved);
  }
  assert.equal(toolCalls, 1);
  assert.deepEqual(recorded.map(value => value.requests.map(request => request.role)), [["agent", "agent", "judge"], ["agent", "judge"], ["agent", "judge"]]);
  const total = summarizeUsage(recorded.flatMap(value => value.requests));
  assert.equal(total.requests, 7);
  assert.equal(total.totalTokens, 690);
  assert.deepEqual([total.input, total.output, total.cacheRead, total.cacheWrite], [520, 110, 20, 40]);
  assert(Math.abs(total.estimatedCost.USD - 0.002628) < 1e-12);
  assert.equal(total.estimatedCost.CNY, 0);
  assert.equal(total.pendingRequests + total.failedRequests + total.missingUsage + total.unpricedRequests, 0);
  const inconsistentProviderTotal = summarizeUsage([{ ...recorded[0]!.requests[0]!, usage: { ...recorded[0]!.requests[0]!.usage!, totalTokens: 999999 } }]);
  assert.equal(inconsistentProviderTotal.totalTokens, 999999);
  assert.equal(published[0]!.requests.length, 0);
  assert.equal(published[1]!.requests[0]!.stopReason, undefined);
  assert.equal(recorded[0]!.requests.length, 3);

  // Required: offline reporting preserves saved estimates and rejects foreign
  // step data. Executes the report loader, not HTML presentation assertions.
  writeFileSync(join(root, "scenario.json"), JSON.stringify(currentContextSave));
  writeFileSync(join(root, "summary.json"), JSON.stringify({ status: "ERROR", agent: "fixture/agent", judge: "fixture/judge" }));
  recorded[0]!.requests[0]!.estimate = { status: "priced", currency: "USD", total: 0.5 };
  writeFileSync(join(root, "steps", recorded[0]!.stepId, "metrics.json"), JSON.stringify(recorded[0]));
  const report = loadReportScenario(root);
  assert.deepEqual(report.steps[0]!.metrics, recorded[0]);
  assert(Math.abs(summarizeUsage(report.steps[0]!.metrics!.requests).estimatedCost.USD - 0.50065925) < 1e-12);
  writeFileSync(join(root, "steps", recorded[0]!.stepId, "metrics.json"), JSON.stringify({ ...recorded[0], stepId: "foreign-step" }));
  assert.throws(() => loadReportScenario(root));
  writeFileSync(join(root, "steps", recorded[0]!.stepId, "metrics.json"), JSON.stringify(recorded[0]));

  // Required: model failure propagates and its usage remains in the live
  // artifact even when executeSteps yields no answer.
  fail = true;
  const failedStep = { ...currentContextSave.steps[0]!, id: "failure" };
  await assert.rejects(executeSteps(session, [failedStep], step => { mkdirSync(join(root, "steps", step.id)); metrics.beginStep(step.id); }).next(), /Fixture transport failure/);
  const failure = readStepMetrics(JSON.parse(readFileSync(join(root, "steps/failure/metrics.json"), "utf8")), "failure");
  assert.equal(failure.complete, false);
  assert.equal(summarizeUsage(failure.requests).failedRequests, 1);
  assert.equal(summarizeUsage(failure.requests).totalTokens, 135);

  // Required: stream iteration and result() record one response, and transport
  // rejection remains an error with unavailable usage, rather than zero cost.
  // Executes the consultation stream decorator and response recorder.
  const isolated = new MetricsCollector(() => {});
  isolated.beginStep("boundaries");
  fail = false;
  const stream = isolated.observeStream("consultation", agent, () => provider.streamSimple(agent, { messages: [] }), "participant-a");
  for await (const _event of stream) { /* Consume the real transport stream. */ }
  await stream.result();
  assert.equal(isolated.snapshot().requests.length, 1);
  assert.equal(isolated.snapshot().requests[0]!.participantId, "participant-a");
  const sentinel = new Error("Request rejected");
  await assert.rejects(isolated.observeResponse("judge", judge, async () => { throw sentinel; }), error => error === sentinel);
  const missing = summarizeUsage(isolated.snapshot().requests);
  assert.equal(missing.missingUsage, 1);
  assert.equal(missing.failedRequests, 1);
  assert.equal(missing.pricedRequests.USD, 1);

  // Required: long-context tiers are selected per request, currencies stay
  // separate, and missing model prices remain visible. Exercises the recorder
  // plus the real estimator with independently calculated amounts.
  const priceRequest = (id: string, input: number) => {
    const model = { ...agent, id };
    isolated.startRequest("agent", model)({ role: "assistant", api: model.api, provider: model.provider, model: id, timestamp: 1, content: [], stopReason: "stop", usage: { ...usage, input, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, totalTokens: input + 1 } });
  };
  priceRequest("gpt-6.1-sol", 200000);
  priceRequest("gpt-6.1-sol", 200000);
  priceRequest("glm-5.3", 1000);
  priceRequest("unpriced-fixture", 1000);
  const prices = isolated.snapshot().requests.slice(2);
  const priced = summarizeUsage(prices);
  assert(Math.abs(priced.estimatedCost.USD - 0.80002) < 1e-12);
  assert(Math.abs(priced.estimatedCost.CNY - 0.008028) < 1e-12);
  assert.equal(priced.unpricedRequests, 1);
  assert.equal(priced.totalTokens, 402004);
  assert.throws(() => summarizeUsage([{ ...prices[0]!, usage: { ...prices[0]!.usage!, input: -1 } }]));
} finally {
  session?.dispose();
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E metrics runtime checks passed");
