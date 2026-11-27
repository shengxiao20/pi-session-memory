import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import memoryExtension from "../../extensions/index.ts";
import { getDb, getHistoryStats } from "../../src/history/db.ts";
import { listMeetingLocations } from "../../src/knowledge/knowledge-layout.ts";
import { checkStep, stepVerdict, type ToolTrace } from "./checks.ts";
import { readSavedArtifact } from "./artifacts.ts";
import { prepareScenario } from "./fixtures.ts";
import { judgeStep } from "./judge.ts";
import { getScenario } from "./scenario.ts";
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
  const step = scenario.steps[0];
  const stepDir = join(output, "steps", step.id);
  const judgeDir = join(output, "judge", step.id);
  const fixtureDir = join(output, "fixtures");
  for (const directory of [workdir, stepDir, judgeDir, fixtureDir, join(agentDir, "pi-session-memory")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(agentDir, "pi-session-memory/config.json"), JSON.stringify({ recallMode: "normal", recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot }));
  const traces: ToolTrace[] = [];
  const extensionErrors: unknown[] = [];
  let sequence = 0;
  let session: AgentSession | undefined;
  const start = Date.now();
  const metadata = {
    scenario: scenario.id, agent, judge, judgeUsesSameModel: agent === judge, node: process.version,
    git: { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(), status: execFileSync("git", ["status", "--short"], { cwd: repository, encoding: "utf8" }) },
    config: { recallMode: "normal", recallLimit: 20, jevEnable: false },
  };
  saveJson(join(output, "scenario.json"), scenario);
  saveJson(join(output, "metadata.json"), metadata);
  const record = (event: unknown) => {
    const seq = ++sequence;
    appendFileSync(join(output, "events.jsonl"), `${JSON.stringify({ sequence: seq, timestamp: new Date().toISOString(), stepId: step.id, event })}\n`);
    return seq;
  };
  try {
    const seeded = prepareScenario(scenario, home, fixtureDir, knowledgeRoot);
    saveJson(join(output, "preparation.json"), seeded);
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
              record({ type: "restored_tool_result", callId: trace.callId, result: trace.restoredResult });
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
    session.subscribe((event: AgentSessionEvent) => {
      if (!["tool_execution_start", "tool_execution_end", "tool_execution_update", "message_end", "agent_settled", "agent_end", "auto_retry_start"].includes(event.type)) return;
      const seq = record(event);
      if (event.type === "tool_execution_start") traces.push({ stepId: step.id, callId: event.toolCallId, name: event.toolName, args: structuredClone(event.args), start: seq });
      if (event.type === "tool_execution_end") {
        const trace = traces.find(item => item.callId === event.toolCallId);
        assert(trace, "Tool completion must follow its execution start");
        Object.assign(trace, { end: seq, isError: event.isError, result: structuredClone(event.result) });
      }
    });
    await session.bindExtensions({ mode: "rpc", onError: error => { extensionErrors.push(error); record({ type: "extension_error", error }); } });
    saveJson(join(stepDir, "input.json"), { prompt: step.prompt, activeTools: session.getActiveToolNames() });
    await session.prompt(step.prompt);
    const last = session.messages.filter(message => message.role === "assistant").at(-1);
    assert(last?.role === "assistant" && last.stopReason === "stop", last?.role === "assistant" ? last.errorMessage ?? `Agent ended with ${last.stopReason}` : "Agent produced no final answer");
    // getLastAssistantText() trims the document; inspect the actual finalized message instead.
    const finalAnswer = last.content.filter(part => part.type === "text").map(part => part.text).join("");
    writeFileSync(join(stepDir, "answer.md"), finalAnswer);
    const saveName = step.expectations.route === "transcript" ? "finish_memory_recall" : "write_okf";
    const save = traces.filter(trace => trace.name === saveName && trace.end !== undefined && trace.isError === false).at(-1);
    const artifact = save ? readSavedArtifact(save.restoredResult?.details, knowledgeRoot) : undefined;
    const meetings = listMeetingLocations(knowledgeRoot);
    const checks = checkStep(scenario, traces, finalAnswer, artifact, { existing: seeded.existing, meetings });
    if (step.expectations.route === "transcript") {
      const recall = traces.find(trace => trace.name === "recall_memory" && trace.restoredResult);
      const recallText = JSON.stringify(recall?.restoredResult);
      checks.push({ id: "both-fixtures-retrieved", passed: seeded.fixtures.every(fixture => recallText.includes(fixture.sessionId)), evidence: JSON.stringify(seeded.fixtures) });
    }
    checks.push({ id: "extension-errors", passed: extensionErrors.length === 0, evidence: JSON.stringify(extensionErrors) });
    const databaseAfter = getHistoryStats();
    const indexRows = getDb().prepare("SELECT session_id, turn_id, user_text, reply_text FROM turns ORDER BY ts").all();
    saveJson(join(output, "database.json"), { before: seeded.databaseBefore, after: databaseAfter, turns: indexRows, meetings });
    if (existsSync(knowledgeRoot)) cpSync(knowledgeRoot, join(output, "artifacts/knowledge"), { recursive: true });
    const sessionFile = session.sessionManager.getSessionFile();
    if (sessionFile) copyFileSync(sessionFile, join(output, "artifacts/agent-session.jsonl"));
    saveJson(join(stepDir, "checks.json"), checks);
    saveJson(join(stepDir, "traces.json"), traces);
    const verdict = await judgeStep(runtime, judge, scenario, traces, artifact, finalAnswer, judgeDir, timeoutMs, seeded.existing);
    saveJson(join(stepDir, "judge.json"), verdict);
    const status = stepVerdict(checks, verdict.criteria);
    const usage = session.messages.filter(message => message.role === "assistant").map(message => ({ model: message.model, usage: message.usage }));
    saveJson(join(output, "summary.json"), { ...metadata, status, durationMs: Date.now() - start, checks, judge: verdict, agentUsage: usage });
    process.exitCode = status === "PASS" ? 0 : 1;
  } catch (error) {
    saveJson(join(stepDir, "traces.json"), traces);
    saveJson(join(output, "summary.json"), { ...metadata, status: "ERROR", durationMs: Date.now() - start, error: error instanceof Error ? error.stack : String(error), extensionErrors });
    process.exitCode = 1;
  } finally {
    session?.dispose();
    getDb().close();
  }
}

const options = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as RunOptions;
await run(options);
