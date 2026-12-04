import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { buildJudgeInput } from "../../evaluation/e2e/src/assessment/judge.ts";
import { executeSteps, type StepExecution } from "../../evaluation/e2e/src/execution/steps.ts";
import { currentContextSave } from "../../evaluation/e2e/config/scenarios.ts";

// Required: retain one real SDK conversation, await each exchange, preserve
// untrimmed answers and step-local dialogue, and propagate model failure.
// Executes executeSteps with the real AgentSession; only model transport is
// mocked. Catches lost context, early advancement, shared mutable history,
// trimmed documents, and accepting an earlier answer after a failed prompt.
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
      const text = fail ? "" : replies[contexts.length]!;
      contexts.push(structuredClone(context));
      const message = {
        role: "assistant" as const, content: [{ type: "text" as const, text }], api: model.api, provider: model.provider, model: model.id,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: fail ? "error" as const : "stop" as const, timestamp: Date.now(), ...(fail ? { errorMessage: "Transport failure" } : {}),
      };
      const event = fail ? { type: "error" as const, reason: "error" as const, error: message } : { type: "done" as const, reason: "stop" as const, message };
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
  const starts: { id: string; priorAnswers: string[] }[] = [];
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
  // Required: a Judge receives immutable dialogue through the evaluated step,
  // with only that step's executions. Executes buildJudgeInput; catches future
  // context leakage, trace leakage, and grading another step's criteria.
  const first = results[0]!;
  const input = buildJudgeInput(first.step, { fixtures: [], dialogue: first.dialogue, executions: [{ stepId: "save", callId: "future", name: "write_okf", args: {}, start: 1 }], storage: { meetings: [] }, finalAnswer: first.answer });
  assert.equal(input.dialogue.length, 1);
  assert.equal(input.executions.length, 0);
  first.dialogue[0]!.answer = "Changed source dialogue";
  assert.equal(input.dialogue[0]!.answer, replies[0]);
  assert.throws(() => buildJudgeInput(first.step, { fixtures: [], dialogue: results[2]!.dialogue, executions: [], storage: { meetings: [] }, finalAnswer: first.answer }));
  fail = true;
  await assert.rejects(executeSteps(session, [currentContextSave.steps[0]!], () => {}).next(), /Transport failure/);
} finally {
  session?.dispose();
  rmSync(root, { recursive: true });
}
console.log("evaluation E2E sequential-step behavioral checks passed");
await import("./evaluation-e2e-metrics.test.ts");
