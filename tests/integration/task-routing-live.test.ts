// Opt-in live test: PI_PROVIDER and PI_MODEL must identify an available model.
// Run with: bun tests/integration/task-routing-live.test.ts
// This calls a model service; the ordinary test suite remains offline.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Event = {
  type?: string;
  toolName?: string;
  isError?: boolean;
  result?: { content?: Array<{ type?: string; text?: string }> };
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent");
const model = process.env.PI_TASK_ROUTING_MODEL ||
  (process.env.PI_PROVIDER && process.env.PI_MODEL
    ? `${process.env.PI_PROVIDER}/${process.env.PI_MODEL}`
    : undefined);
assert(model, "Set PI_TASK_ROUTING_MODEL or both PI_PROVIDER and PI_MODEL");

const sandbox = mkdtempSync(join(tmpdir(), "pi-task-routing-live-"));
const sessions = join(sandbox, "sessions");
const work = join(sandbox, "work");
const configDir = join(sandbox, ".pi/agent/pi-session-memory");
for (const dir of [sessions, work, configDir]) mkdirSync(dir, { recursive: true });
writeFileSync(join(configDir, "config.json"), JSON.stringify({
  recallMode: "normal", recallLimit: 10, jevEnable: false,
}));

const env: NodeJS.ProcessEnv = {
  ...process.env, HOME: sandbox, MEMORY_DB_PATH: join(sandbox, "memory.db"),
};
delete env.PI_SESSION_FILE;
delete env.PI_SESSION_ID;
delete env.PI_CODING_AGENT;

function run(prompt: string): Event[] {
  const output = execFileSync("pi", [
    "--agent-dir", agentDir, "--session-dir", sessions,
    "--no-extensions", "--no-context-files", "--no-skills",
    "--no-prompt-templates", "--no-mcp", "--no-builtin-tools",
    "--extension", join(root, "extensions/index.ts"), "--model", model!,
    "--mode", "json", "-p", prompt,
  ], { cwd: work, env, encoding: "utf8", timeout: 180_000, maxBuffer: 16_000_000 });
  return output.split("\n").filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line) as Event);
}

function calls(events: Event[]): string[] {
  for (const event of events) {
    if (event.type === "tool_execution_end") {
      assert(!event.isError, `${event.toolName} returned an error`);
    }
  }
  return events.filter(e => e.type === "tool_execution_start")
    .map(e => e.toolName!);
}

function results(events: Event[], name: string): unknown[] {
  return events.filter(e => e.type === "tool_execution_end" && e.toolName === name)
    .map(e => {
      assert(!e.isError, `${name} returned an error`);
      const text = e.result?.content?.filter(c => c.type === "text")
        .map(c => c.text ?? "").join("");
      assert(text, `${name} returned no text`);
      return JSON.parse(text) as unknown;
    });
}

function before(names: string[], first: string, second: string): void {
  assert(names.includes(first) && names.includes(second) &&
    names.indexOf(first) < names.indexOf(second), `${first} -> ${second}: ${names}`);
}

try {
  const seed = run("创建一个已完成的历史测试任务，title 为 Nebula Quokka migration，" +
    "description 为 Nebula Quokka migration implementation，progress 为 " +
    "Migration completed and smoke-tested in staging。仅创建任务并简短确认。");
  assert(calls(seed).includes("task_create"));
  assert(results(seed, "task_create").length);

  const hit = run("我们之前做过的 Nebula Quokka 任务目前进展是什么？");
  const hitCalls = calls(hit);
  before(hitCalls, "task_search", "task_search_get");
  assert(!hitCalls.includes("recall_memory"), `unnecessary history: ${hitCalls}`);
  const searchResults = results(hit, "task_search") as Array<{ hits: Array<{ title: string }> }>;
  assert(searchResults.some(r => r.hits.some(h => h.title === "Nebula Quokka migration")));

  const missing = run("请为这次查询创建任务，标题为「查找之前讨论的 Agent 多任务管理」，" +
    "再用「多任务」搜索已保存任务；然后回答：我们之前讨论过的agent多任务管理。");
  const missingCalls = calls(missing);
  before(missingCalls, "task_create", "task_search");
  before(missingCalls, "task_search", "recall_memory");
  const missingResults = results(missing, "task_search") as Array<{ hits: Array<{ title: string }> }>;
  assert(missingResults.some(r => r.hits.some(h =>
    h.title === "查找之前讨论的 Agent 多任务管理")), "expected the current-task self-hit");
  assert(missingCalls.includes("review_retrieved_results"));

  const evidence = run("我们之前 Nebula Quokka 任务的原始对话中具体说了什么？" +
    "请查找原始会话记录作为证据，不要只依据任务快照。");
  const evidenceCalls = calls(evidence);
  before(evidenceCalls, "task_search", "task_search_get");
  before(evidenceCalls, "task_search_get", "recall_memory");
  assert(evidenceCalls.includes("review_retrieved_results"));

  assert.deepEqual(calls(run("你好，请用一句话介绍你自己。")), []);
  console.log("Live task routing passed: snapshot, fallback, evidence and ordinary request.");
  rmSync(sandbox, { recursive: true, force: true });
} catch (error) {
  console.error(`Live test failed; sandbox retained at ${sandbox}`);
  throw error;
}
