import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  formatRecallContext,
  withConfigContext,
} from "../../src/settings/tool-config-context.ts";
import { DEFAULT_JEV_CONNECTION, type SessionMemoryConfig } from "../../src/settings/config.ts";

const baseConfig: SessionMemoryConfig = {
  recallLimit: 20,
  jevEnable: false,
  subagentEnable: false,
  model: "nimble",
  jevConnection: { ...DEFAULT_JEV_CONNECTION },
};
const home = mkdtempSync(join(tmpdir(), "pi-config-context-"));
const previousHome = process.env.HOME;
const previousUserProfile = process.env.USERPROFILE;
process.env.HOME = home;
process.env.USERPROFILE = home;
const directory = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(directory, { recursive: true });
const configPath = join(directory, "config.json");
writeFileSync(configPath, JSON.stringify({
  ...baseConfig,
  // Legacy deprecated fields must be silently ignored on load.
  recallMode: "discussion",
  consultation: { timeoutMs: 120_000, turnThreshold: 2 },
  knowledgePath: "/private/knowledge",
  ontologyPath: "/private/ontology",
}));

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

  assert.equal(formatRecallContext(baseConfig), "Runtime state · jev=disabled · resultLimit=20");

  const recallConfig = { ...baseConfig, jevEnable: true, model: "jev-local" };
  writeFileSync(configPath, JSON.stringify(recallConfig));
  const recallUpdates: unknown[] = [];
  const recallTool = withConfigContext({
    name: "recall_memory",
    label: "Recall",
    description: "Test retrieval state in model content",
    parameters: {} as any,
    async execute(_id: string, _params: unknown, _signal: unknown, onUpdate: ((value: unknown) => void) | undefined) {
      onUpdate?.(progress);
      return result;
    },
  } as any);
  const recallOutput = await recallTool.execute(
    "recall", {}, undefined, (update: unknown) => recallUpdates.push(update), context,
  );
  const recallState = (recallOutput.content.at(-1) as { text: string }).text;
  assert.ok(recallState.includes("jev=enabled (jev-local)"));
  assert.match(recallState, /resultLimit=20/);
  assert.doesNotMatch(recallState, /private\/knowledge/);
  assert.strictEqual(recallOutput.details, result.details);
  assert.strictEqual(recallUpdates[0], progress, "progress does not repeat final configuration context");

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

  writeFileSync(configPath, "{broken");
  await assert.rejects(
    unrelated.execute("call", {}, undefined, undefined, context),
  );
  assert.equal(executions, 0, "corrupted JSON blocks tool execution");

  rmSync(configPath);
  const missingConfigOutput = await recallTool.execute(
    "recall-default", {}, undefined, undefined, context,
  );
  assert.equal(
    (missingConfigOutput.content.at(-1) as { text: string }).text,
    "Runtime state · jev=disabled · resultLimit=20",
    "missing config.json falls back to in-memory defaults",
  );
  assert.equal(existsSync(configPath), false, "default fallback does not create config.json");
  console.log("tool-config-context.test.ts: recall state, legacy config tolerance, validation, and errors passed");
} finally {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  rmSync(home, { recursive: true, force: true });
}
