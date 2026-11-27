import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import memoryExtension from "../../extensions/index.ts";
import { backfillAll } from "../../src/history/backfill.ts";
import { getDb, getHistoryStats } from "../../src/history/db.ts";
import { checkStep, readFrontmatter, stepVerdict, type SavedArtifact, type ToolTrace } from "./checks.ts";
import { judgeStep } from "./judge.ts";
import { historyReview, validateScenario } from "./scenario.ts";
import type { RunOptions } from "./cli.ts";

function saveJson(path: string, value: unknown): void { writeFileSync(path, JSON.stringify(value, null, 2)); }

function inside(root: string, path: string): string {
  const resolved = realpathSync(path);
  const rel = relative(realpathSync(root), resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`Artifact escaped sandbox: ${path}`);
  return resolved;
}

function seedHistory(home: string, output: string) {
  const fixtures = historyReview.fixtures.map(fixture => {
    const cwd = join(home, "projects", fixture.cwdName);
    mkdirSync(cwd, { recursive: true });
    const manager = SessionManager.create(cwd);
    const timestamp = Date.parse(fixture.timestamp);
    manager.appendMessage({ role: "user", content: fixture.user, timestamp });
    manager.appendMessage({
      role: "assistant", content: [{ type: "text", text: fixture.assistant }], api: "openai-responses", provider: "fixture", model: "synthetic-history",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: timestamp + 1000,
    });
    const source = manager.getSessionFile();
    assert(source && existsSync(source), "Pi fixture must be persisted");
    copyFileSync(source, join(output, `${fixture.id}.jsonl`));
    return { fixtureId: fixture.id, sessionId: `pi:${manager.getSessionId()}`, source };
  });
  const imported = backfillAll();
  assert.deepEqual(imported.issues, [], "Synthetic history import failed");
  assert.equal(getHistoryStats().turns, 2, "Fixture index must contain two turns");
  assert.equal(getHistoryStats().sessions, 2, "Fixture index must contain two sessions");
  return { fixtures, imported, databaseBefore: getHistoryStats() };
}

function readArtifact(traces: ToolTrace[], knowledgeRoot: string): SavedArtifact | undefined {
  const finish = traces.filter(trace => trace.name === "finish_memory_recall" && trace.isError === false).at(-1);
  if (!finish) return undefined;
  const details = finish.restoredResult?.details as { path?: string; markdown?: string } | undefined;
  assert(typeof details?.path === "string", "Saved tool result must include a file path");
  const path = inside(knowledgeRoot, details.path);
  const markdown = readFileSync(path, "utf8");
  assert.equal(markdown, details.markdown, "Saved file must match the actual tool result");
  const metadata = readFrontmatter(markdown);
  assert(Array.isArray(metadata.sources), "Saved document must have sources");
  const evidence = metadata.sources.map((source: { resource: string }) => {
    assert(typeof source.resource === "string", "Evidence resource must be a path");
    const evidencePath = inside(knowledgeRoot, resolve(dirname(path), source.resource));
    return { path: relative(realpathSync(knowledgeRoot), evidencePath), markdown: readFileSync(evidencePath, "utf8") };
  });
  return { path: relative(realpathSync(knowledgeRoot), path), markdown, evidence };
}

async function run(options: RunOptions): Promise<void> {
  const { repository, output, home, agent, judge, timeoutMs } = options;
  assert.equal(homedir(), home, "Worker HOME must be isolated before importing plugin code");
  assert.equal(process.env.MEMORY_DB_PATH, join(home, "memory.db"));
  validateScenario(historyReview);
  const workdir = join(home, "work");
  const agentDir = join(home, ".pi/agent");
  const knowledgeRoot = join(home, "knowledge");
  const stepDir = join(output, "steps/review");
  const judgeDir = join(output, "judge/review");
  const fixtureDir = join(output, "fixtures");
  for (const directory of [workdir, stepDir, judgeDir, fixtureDir, join(agentDir, "pi-session-memory")]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(agentDir, "pi-session-memory/config.json"), JSON.stringify({ recallMode: "normal", recallLimit: 20, jevEnable: false, knowledgePath: knowledgeRoot }));
  const traces: ToolTrace[] = [];
  const extensionErrors: unknown[] = [];
  let sequence = 0;
  let session: AgentSession | undefined;
  const start = Date.now();
  const metadata = {
    scenario: historyReview.id, agent, judge, judgeUsesSameModel: agent === judge, node: process.version,
    git: { commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(), status: execFileSync("git", ["status", "--short"], { cwd: repository, encoding: "utf8" }) },
    config: { recallMode: "normal", recallLimit: 20, jevEnable: false },
  };
  saveJson(join(output, "scenario.json"), historyReview);
  saveJson(join(output, "metadata.json"), metadata);
  const record = (event: unknown) => {
    const seq = ++sequence;
    appendFileSync(join(output, "events.jsonl"), `${JSON.stringify({ sequence: seq, timestamp: new Date().toISOString(), stepId: "review", event })}\n`);
    return seq;
  };
  try {
    const seeded = seedHistory(home, fixtureDir);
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
      if (event.type === "tool_execution_start") traces.push({ stepId: "review", callId: event.toolCallId, name: event.toolName, args: structuredClone(event.args), start: seq });
      if (event.type === "tool_execution_end") {
        const trace = traces.find(item => item.callId === event.toolCallId);
        assert(trace, "Tool completion must follow its execution start");
        Object.assign(trace, { end: seq, isError: event.isError, result: structuredClone(event.result) });
      }
    });
    await session.bindExtensions({ mode: "rpc", onError: error => { extensionErrors.push(error); record({ type: "extension_error", error }); } });
    saveJson(join(stepDir, "input.json"), { prompt: historyReview.steps[0].prompt, activeTools: session.getActiveToolNames() });
    await session.prompt(historyReview.steps[0].prompt);
    const last = session.messages.filter(message => message.role === "assistant").at(-1);
    assert(last?.role === "assistant" && last.stopReason === "stop", last?.role === "assistant" ? last.errorMessage ?? `Agent ended with ${last.stopReason}` : "Agent produced no final answer");
    // getLastAssistantText() trims the document; inspect the actual finalized message instead.
    const finalAnswer = last.content.filter(part => part.type === "text").map(part => part.text).join("");
    writeFileSync(join(stepDir, "answer.md"), finalAnswer);
    const artifact = readArtifact(traces, knowledgeRoot);
    const checks = checkStep(historyReview, traces, finalAnswer, artifact);
    const recall = traces.find(trace => trace.name === "recall_memory" && trace.restoredResult);
    const recallText = JSON.stringify(recall?.restoredResult);
    checks.push({ id: "both-fixtures-retrieved", passed: seeded.fixtures.every(fixture => recallText.includes(fixture.sessionId)), evidence: JSON.stringify(seeded.fixtures) });
    checks.push({ id: "extension-errors", passed: extensionErrors.length === 0, evidence: JSON.stringify(extensionErrors) });
    const databaseAfter = getHistoryStats();
    const indexRows = getDb().prepare("SELECT session_id, turn_id, user_text, reply_text FROM turns ORDER BY ts").all();
    saveJson(join(output, "database.json"), { before: seeded.databaseBefore, after: databaseAfter, turns: indexRows });
    if (existsSync(knowledgeRoot)) cpSync(knowledgeRoot, join(output, "artifacts/knowledge"), { recursive: true });
    const sessionFile = session.sessionManager.getSessionFile();
    if (sessionFile) copyFileSync(sessionFile, join(output, "artifacts/agent-session.jsonl"));
    saveJson(join(stepDir, "checks.json"), checks);
    saveJson(join(stepDir, "traces.json"), traces);
    const verdict = await judgeStep(runtime, judge, historyReview, traces, artifact, finalAnswer, judgeDir, timeoutMs);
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
