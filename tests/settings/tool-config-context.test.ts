import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  formatDiscussionContext,
  withConfigContext,
} from "../../src/settings/tool-config-context.ts";
import { DEFAULT_JEV_CONNECTION, type SessionMemoryConfig } from "../../src/settings/config.ts";

const discussionConfig: SessionMemoryConfig = {
  recallLimit: 20,
  recallMode: "discussion",
  consultation: { timeoutMs: 120_000, turnThreshold: 2 },
  jevEnable: false,
  subagentEnable: false,
  model: "nimble",
  jevConnection: { ...DEFAULT_JEV_CONNECTION },
  knowledgePath: "/private/knowledge",
};
const home = mkdtempSync(join(tmpdir(), "pi-config-context-"));
const previousHome = process.env.HOME;
const previousUserProfile = process.env.USERPROFILE;
process.env.HOME = home;
process.env.USERPROFILE = home;
const directory = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(directory, { recursive: true });
const configPath = join(directory, "config.json");
writeFileSync(configPath, JSON.stringify(discussionConfig));

try {
  const result = {
    content: [
      { type: "text" as const, text: "Original result" },
      { type: "image" as const, data: "image", mimeType: "image/png" },
    ],
    details: { evidence: ["original transcript"] },
  };
  const progress = { content: [{ type: "text" as const, text: "Progress" }] };
  const context = {} as any;
  const updates: unknown[] = [];
  let executions = 0;
  const unrelated = withConfigContext({
    name: "get_memory_stats",
    label: "Stats",
    description: "Test that unrelated output remains unchanged",
    parameters: {} as any,
    async execute() {
      executions++;
      return result;
    },
  } as any);
  const plainOutput = await unrelated.execute(
    "call", {}, undefined, (update: unknown) => updates.push(update), context,
  );
  assert.strictEqual(plainOutput, result, "unrelated tool output remains unchanged");
  assert.equal(executions, 1);

  const consultationUpdates: unknown[] = [];
  const consultationTool = withConfigContext({
    name: "follow_up_session",
    label: "Follow up",
    description: "Test consultation state in model content",
    parameters: {} as any,
    async execute(_id: string, _params: unknown, _signal: unknown,
      onUpdate: ((value: unknown) => void) | undefined) {
      writeFileSync(configPath, JSON.stringify({ ...discussionConfig, recallMode: "normal" }));
      onUpdate?.(progress);
      return result;
    },
  } as any);
  const consultationOutput = await consultationTool.execute(
    "call", {}, undefined, (update: unknown) => consultationUpdates.push(update), context,
  );
  const state = (consultationOutput.content.at(-1) as { text: string }).text;
  assert.match(state, /configuredMode=discussion/);
  assert.match(state, /activeMode=discussion/);
  assert.match(state, /consultation=enabled/);
  assert.match(state, /timeoutMs=120000/);
  assert.doesNotMatch(state, /private\/knowledge/);
  assert.strictEqual(consultationOutput.details, result.details);
  assert.strictEqual(consultationUpdates[0], progress, "progress does not repeat final configuration context");

  const normalConfig = { ...discussionConfig, recallMode: "normal" as const };
  writeFileSync(configPath, JSON.stringify(normalConfig));
  const next = await consultationTool.execute("call", {}, undefined, undefined, context);
  const nextState = (next.content.at(-1) as { text: string }).text;
  assert.match(nextState, /consultation=disabled by recallMode/);
  assert.match(nextState, /timeoutMs=120000/);

  const choiceConfig = { ...discussionConfig, recallMode: "choice" as const, consultation: undefined };
  assert.match(formatDiscussionContext(choiceConfig, "normal"), /configuredMode=choice/);
  assert.match(formatDiscussionContext(choiceConfig, "normal"), /activeMode=normal/);
  assert.match(formatDiscussionContext(choiceConfig), /consultation=not configured/);
  assert.match(formatDiscussionContext(choiceConfig), /timeoutMs=not configured/);

  const recallConfig = { ...discussionConfig, jevEnable: true, model: "jev-local" };
  writeFileSync(configPath, JSON.stringify(recallConfig));
  const recallTool = withConfigContext({
    name: "recall_memory",
    label: "Recall",
    description: "Test retrieval state in model content",
    parameters: {} as any,
    async execute() {
      return { ...result, details: { mode: "consultation", recallMode: "discussion" } };
    },
  } as any);
  const recallOutput = await recallTool.execute("recall", {}, undefined, undefined, context);
  const recallState = (recallOutput.content.at(-1) as { text: string }).text;
  assert.match(recallState, /activeMode=discussion/);
  assert.ok(recallState.includes("jev=enabled (jev-local)"));
  assert.match(recallState, /resultLimit=20/);
  assert.match(recallState, /timeoutMs=120000/);

  const failure = new Error("explicit tool failure");
  const failing = withConfigContext({
    name: "failure",
    label: "Failure",
    description: "Test error propagation",
    parameters: {} as any,
    async execute() { throw failure; },
  } as any);
  await assert.rejects(
    failing.execute("call", {}, undefined, undefined, context),
    error => error === failure,
  );

  writeFileSync(configPath, JSON.stringify({ recallLimit: 0 }));
  executions = 0;
  await assert.rejects(
    unrelated.execute("call", {}, undefined, undefined, context),
    /Invalid pi-session-memory configuration/,
  );
  assert.equal(executions, 0, "invalid configuration blocks tool execution");
  console.log("tool-config-context.test.ts: selective discussion state, validation, unchanged progress, and errors passed");
} finally {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  rmSync(home, { recursive: true, force: true });
}
