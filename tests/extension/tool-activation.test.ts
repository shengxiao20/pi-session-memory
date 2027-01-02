import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-tool-activation-"));
const previousHome = process.env.HOME;
const previousUserProfile = process.env.USERPROFILE;
const previousDb = process.env.MEMORY_DB_PATH;
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "memory.db");

const configDir = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configDir, { recursive: true });
const configPath = join(configDir, "config.json");
writeFileSync(configPath, JSON.stringify({ recallLimit: 20, jevEnable: false }));

const { default: extension } = await import("../../extensions/index.ts");

interface RegisteredTool {
  name: string;
  defaultActive?: boolean;
  exposure?: string;
  namespace?: { name: string; description: string };
  execute: (...args: any[]) => Promise<any>;
}

function createHarness() {
  const tools = new Map<string, RegisteredTool>();
  const handlers = new Map<string, Array<(...args: any[]) => any>>();
  const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
  const active = new Set<string>(["read", "bash"]);
  let setActiveCalls = 0;
  const sentMessages: string[] = [];

  const pi = {
    on(event: string, fn: (...args: any[]) => any) {
      const list = handlers.get(event) ?? [];
      list.push(fn);
      handlers.set(event, list);
    },
    registerTool(tool: RegisteredTool) {
      tools.set(tool.name, tool);
      const exposure = tool.exposure ?? "direct";
      const shouldActivate =
        (exposure === "direct" || exposure === "model-only") &&
        tool.defaultActive !== false;
      if (shouldActivate) active.add(tool.name);
    },
    registerCommand(name: string, options: any) {
      commands.set(name, options);
    },
    getActiveTools() {
      return [...active];
    },
    setActiveTools(next: string[]) {
      setActiveCalls++;
      active.clear();
      for (const name of next) active.add(name);
    },
    sendUserMessage(message: string) {
      sentMessages.push(message);
    },
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
  };

  extension(pi as any);

  async function emit(event: string, payload: any, ctx: any) {
    for (const fn of handlers.get(event) ?? []) {
      await fn(payload, ctx);
    }
  }

  return {
    tools,
    commands,
    active,
    sentMessages,
    emit,
    getSetActiveCalls: () => setActiveCalls,
    resetSetActiveCalls: () => { setActiveCalls = 0; },
  };
}

function makeCtx(entries: Array<{ type: string }>, selection?: string) {
  const notifications: Array<{ text: string; level: string }> = [];
  return {
    hasUI: true,
    notifications,
    sessionManager: {
      getBranch: () => entries,
      getSessionFile: () => undefined,
      getCwd: () => home,
    },
    ui: {
      select: async () => selection,
      notify(text: string, level = "info") {
        notifications.push({ text, level });
      },
    },
  };
}

try {
  const h = createHarness();

  // 1. Verify default exposure & defaultActive metadata for all 10 low-frequency / conditional tools.
  for (const name of [
    "search_compacted_history",
    "read_compacted_history",
    "review_retrieved_results",
  ]) {
    const tool = h.tools.get(name);
    assert.ok(tool, `${name} should be registered`);
    assert.equal(tool.defaultActive, false, `${name} must defaultActive: false`);
    assert.equal(h.active.has(name), false, `${name} must not be active at startup`);
  }

  // Removed tools must not be registered.
  for (const removed of [
    "setup_memory",
    "configure_memory",
    "rsi_scan_sessions",
    "rsi_review_sessions",
  ]) {
    assert.equal(h.tools.has(removed), false, `${removed} must not be registered`);
  }

  for (const name of [
    "get_memory_stats",
    "backfill_memory",
    "clean_memory_tool_turns",
  ]) {
    const tool = h.tools.get(name);
    assert.ok(tool, `${name} should be registered`);
    assert.equal(tool.exposure, "deferred", `${name} must use exposure: "deferred"`);
    assert.equal(tool.namespace?.name, "memory_admin", `${name} must belong to memory_admin namespace`);
    assert.equal(h.active.has(name), false, `${name} must not be active at startup`);
  }

  // Core high-frequency tools remain active by default.
  for (const name of ["recall_memory", "fetch_session", "task_create", "task_list"]) {
    assert.equal(h.active.has(name), true, `${name} must remain active by default`);
  }

  // 2. Uncompacted branch keeps compacted-history tools inactive; idempotent sync does not call setActiveTools.
  h.resetSetActiveCalls();
  await h.emit("session_start", {}, makeCtx([{ type: "message" }]));
  assert.equal(h.active.has("search_compacted_history"), false);
  assert.equal(h.active.has("read_compacted_history"), false);
  assert.equal(h.active.has("review_retrieved_results"), false);
  assert.equal(h.getSetActiveCalls(), 0, "no-op sync must not call setActiveTools");

  // 3. Compaction event activates compacted-history tools; switching to uncompacted branch deactivates them.
  await h.emit("session_compact", {}, makeCtx([{ type: "message" }, { type: "compaction" }]));
  assert.equal(h.active.has("search_compacted_history"), true);
  assert.equal(h.active.has("read_compacted_history"), true);
  const callsAfterCompact = h.getSetActiveCalls();
  assert.equal(callsAfterCompact, 1);

  // Repeated sync with same compacted branch is a no-op.
  await h.emit("session_tree", {}, makeCtx([{ type: "message" }, { type: "compaction" }]));
  assert.equal(h.getSetActiveCalls(), callsAfterCompact, "idempotent sync skips setActiveTools");

  await h.emit("session_tree", {}, makeCtx([{ type: "message" }]));
  assert.equal(h.active.has("search_compacted_history"), false);
  assert.equal(h.active.has("read_compacted_history"), false);

  // 4. Enabling Jev in config activates review_retrieved_results on session_start and disables it when turned off.
  const unmanagedJev = {
    baseURL: "http://127.0.0.1:1",
    manageOllama: false,
    apiKeyEnv: "TEST_JEV_KEY",
    contextWindow: 8192,
  };
  writeFileSync(
    configPath,
    JSON.stringify({
      recallLimit: 20,
      jevEnable: true,
      model: "qwen3:8b",
      jevConnection: unmanagedJev,
    }),
  );
  await h.emit("session_start", {}, makeCtx([{ type: "message" }]));
  assert.equal(h.active.has("review_retrieved_results"), true);

  writeFileSync(
    configPath,
    JSON.stringify({
      recallLimit: 20,
      jevEnable: false,
      model: "qwen3:8b",
      jevConnection: unmanagedJev,
    }),
  );
  await h.emit("session_start", {}, makeCtx([{ type: "message" }]));
  assert.equal(h.active.has("review_retrieved_results"), false);

  // 5. Menu triggers activate deferred tools on demand; session_before_switch reclaims them.
  const menu = h.commands.get("pi-session-memory")!;
  await menu.handler("", makeCtx([], "Index Claude Code & Codex sessions"));
  assert.equal(h.active.has("get_memory_stats"), true);

  await h.emit("session_before_switch", {}, makeCtx([]));
  assert.equal(h.active.has("get_memory_stats"), false);

  // 6. Missing config.json falls back to in-memory defaults with an info hint; corrupted config reports an actionable error without setup_memory.
  rmSync(configPath, { force: true });
  const missingCtx = makeCtx([{ type: "message" }]);
  await h.emit("session_start", {}, missingCtx);
  assert.equal(existsSync(configPath), false, "session_start does not create config.json");
  assert.equal(missingCtx.notifications.some(n => n.level === "error"), false);
  const defaultHint = missingCtx.notifications.find(n => n.level === "info");
  assert.ok(defaultHint, "missing config.json notifies user with an info hint");
  assert.match(defaultHint.text, /\/pi-session-memory/);
  assert.match(defaultHint.text, /Edit configuration/);

  writeFileSync(configPath, "{broken");
  const brokenCtx = makeCtx([{ type: "message" }]);
  await h.emit("session_start", {}, brokenCtx);
  const errorNotice = brokenCtx.notifications.find(n => n.level === "error");
  assert.ok(errorNotice, "corrupted config.json reports an error notification");
  assert.doesNotMatch(errorNotice.text, /setup_memory/);
  assert.match(errorNotice.text, /\/pi-session-memory/);
  assert.match(errorNotice.text, /Edit configuration/);

  console.log("tool-activation.test.ts: deferred namespace, compaction/jev sync, menu activation, reclaim & idempotency passed");
} finally {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  if (previousUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = previousUserProfile;
  if (previousDb === undefined) delete process.env.MEMORY_DB_PATH;
  else process.env.MEMORY_DB_PATH = previousDb;
  rmSync(home, { recursive: true, force: true });
}
