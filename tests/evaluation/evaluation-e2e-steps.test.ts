import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { buildScenarioJudgeInput } from "../../evaluation/e2e/src/assessment/scenario-judge.ts";
import { trajectoryFixture } from "./trajectory-fixture.ts";
import { executeSteps, type StepExecution } from "../../evaluation/e2e/src/execution/steps.ts";
import { currentContextSave } from "../../evaluation/e2e/config/scenarios.ts";

// Retain one real SDK conversation, preserve answer bytes, and continue the
// scenario after an incomplete model exchange. Mock only model transport.
// Detects lost context, skipped inputs, accidental per-step abort, and mutation.
const root = mkdtempSync(join(tmpdir(), "pi-e2e-steps-"));
let session: AgentSession | undefined;
try {
  const contexts: unknown[] = [];
  const replies = ["\nFirst answer: 10% for 30 minutes.\n", "Second answer: Priya; abort above 2%.", "\nComplete saved-answer bytes.\n"];
  let fail = false;
  const runtime = await ModelRuntime.create({ authPath: join(root, "auth.json"), modelsPath: join(root, "models.json"), modelsStorePath: join(root, "store.json"), refreshOnCreate: false });
  runtime.registerProvider("fixture", {
    api: "openai-responses", apiKey: "fixture-only", baseUrl: "https://unused.invalid",
    models: [{ id: "fixture", name: "Fixture", reasoning: false, input: ["text"], contextWindow: 100000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    streamSimple: (model, context) => {
      const shouldFail = fail;
      if (shouldFail) fail = false;
      const text = shouldFail ? "" : replies[contexts.length % replies.length]!;
      contexts.push(structuredClone(context));
      const message = {
        role: "assistant" as const, content: [{ type: "text" as const, text }], api: model.api, provider: model.provider, model: model.id,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: shouldFail ? "error" as const : "stop" as const, timestamp: Date.now(), ...(shouldFail ? { errorMessage: "Transport failure" } : {}),
      };
      const event = shouldFail ? { type: "error" as const, reason: "error" as const, error: message } : { type: "done" as const, reason: "stop" as const, message };
      return {
        async *[Symbol.asyncIterator]() { yield event; },
        result: async () => message,
      } as unknown as Awaited<ReturnType<AgentSession["agent"]["streamFunction"]>>;
    },
  });
  const model = runtime.getModel("fixture", "fixture");
  assert(model);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
  const resourceLoader = new DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true });
  await resourceLoader.reload();
  session = (await createAgentSession({ cwd: root, agentDir: root, modelRuntime: runtime, model, settingsManager, resourceLoader, sessionManager: SessionManager.inMemory(root), noTools: "all" })).session;
  const starts: { id: string; priorAnswers: (string | undefined)[] }[] = [];
  const results: StepExecution[] = [];
  for await (const execution of executeSteps(session, currentContextSave.steps, (step, prior) => starts.push({ id: step.id, priorAnswers: prior.map(turn => turn.answer) }))) {
    assert.equal(contexts.length, results.length + 1, "Next prompt must wait until this yielded step is processed");
    results.push(execution);
  }
  assert.deepEqual(results.map(result => result.answer), replies);
  assert(results.every(result => result.continuity && result.sessionId === session!.sessionId));
  assert.deepEqual(results.map(result => result.dialogue.length), [1, 2, 3]);
  assert.deepEqual(starts.map(start => start.priorAnswers), [[], [replies[0]], replies.slice(0, 2)]);
  const actualContexts = contexts as { messages: { role: string; content: unknown }[] }[];
  assert.deepEqual(actualContexts.map(context => context.messages.filter(message => message.role === "user").map(message => typeof message.content === "string" ? message.content : (message.content as { text: string }[]).map(part => part.text).join(""))), currentContextSave.steps.map((_step, index) => currentContextSave.steps.slice(0, index + 1).map(step => step.prompt)));
  // The Judge receives all exchanges and executions in an immutable input.
  const trajectory = trajectoryFixture(currentContextSave);
  trajectory.turns.forEach((turn, index) => { turn.answer = results[index]!.answer; });
  trajectory.traces.push({ stepId: "save", callId: "last-exchange", name: "write", args: {}, start: 210, end: 211, isError: false });
  const input = buildScenarioJudgeInput(currentContextSave, trajectory);
  assert.equal(input.trajectory.turns.length, 3);
  assert.equal(input.trajectory.traces.length, 1);
  trajectory.turns[0]!.answer = "Changed source dialogue";
  assert.equal(input.trajectory.turns[0]!.answer, replies[0]);
  assert.throws(() => buildScenarioJudgeInput(currentContextSave, { ...trajectory, scenarioId: "another-scenario" }));
  fail = true;
  const afterError: StepExecution[] = [];
  for await (const execution of executeSteps(session, currentContextSave.steps.slice(0, 2), () => {})) afterError.push(execution);
  assert.equal(afterError.length, 2, "The full scenario keeps running after an incomplete exchange");
  assert.equal(afterError[0]!.error, "Transport failure");
  assert.equal(afterError[0]!.answer, undefined);
  assert.equal(afterError[0]!.dialogue[0]!.status, "incomplete");
  assert.equal(afterError[1]!.answer, replies[(contexts.length - 1) % replies.length]);
  assert.equal(afterError[1]!.dialogue[1]!.status, "complete");
} finally {
  session?.dispose();
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E sequential-step behavioral checks passed");
await import("./evaluation-e2e-metrics.test.ts");
