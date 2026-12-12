import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { collectHarnessInventory } from "../../src/rsi/harness-inventory.ts";
import { reviewRsiSessions } from "../../src/rsi/reviewer.ts";
import { createRsiTools } from "../../src/rsi/rsi-tools.ts";
import {
  discoverRsiSessions,
  discoverRsiSessionsAsync,
  formatTraceForReview,
  parsePiSessionTrace,
} from "../../src/rsi/trace-extractor.ts";

assert.ok(process.versions.bun, "RSI tests must run under Bun");

const tmp = mkdtempSync(join(tmpdir(), "pi-rsi-test-"));
const originalHome = process.env.HOME;

function writeJsonl(path: string, lines: unknown[]): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(
    path,
    `${lines.map((item) => JSON.stringify(item)).join("\n")}\n`,
    "utf8",
  );
}

function makeMockContext(cwd: string): ExtensionContext {
  return {
    sessionManager: {
      getCwd: () => cwd,
    },
  } as unknown as ExtensionContext;
}

try {
  const fakeHome = join(tmp, "home");
  process.env.HOME = fakeHome;

  const projectA = join(tmp, "proj-a");
  const projectB = join(tmp, "proj-b");
  const sessionsRoot = join(fakeHome, ".pi", "agent", "sessions");
  mkdirSync(projectA, { recursive: true });
  mkdirSync(projectB, { recursive: true });

  // Harness inventory fixtures
  writeFileSync(
    join(projectA, "AGENTS.md"),
    "# Project A\n\n## Rules\n- Run bun test\n",
    "utf8",
  );
  mkdirSync(join(projectA, ".agents", "skills", "deploy-check"), {
    recursive: true,
  });
  writeFileSync(
    join(projectA, ".agents", "skills", "deploy-check", "SKILL.md"),
    "---\nname: deploy-check\ndescription: Verify deployment\n---\n# Steps\n",
    "utf8",
  );
  mkdirSync(join(projectA, ".pi", "prompts"), { recursive: true });
  writeFileSync(
    join(projectA, ".pi", "prompts", "check.md"),
    "---\ndescription: Quick check\n---\nRun checks\n",
    "utf8",
  );
  mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
  writeFileSync(
    join(fakeHome, ".pi", "agent", "settings.json"),
    JSON.stringify({ packages: ["pi-session-memory"], extensions: [] }),
    "utf8",
  );

  const inventory = collectHarnessInventory(projectA);
  assert.equal(inventory.agents_files.length, 1);
  assert.equal(inventory.skills[0]?.name, "deploy-check");
  assert.equal(inventory.prompts[0]?.name, "check");
  assert.deepEqual(inventory.extensions, ["pi-session-memory"]);

  const now = Date.now();
  // Session 1: 3 aborts in projectA + compaction + context_edit + secret + OKF/RSI noise
  const s1Path = join(sessionsRoot, "proj-a", "s1.jsonl");
  writeJsonl(s1Path, [
    {
      type: "session",
      id: "sess-1",
      cwd: projectA,
      timestamp: new Date(now - 60_000).toISOString(),
    },
    {
      type: "custom_message",
      id: "okf-1",
      parentId: null,
      customType: "pi-session-memory/okf-catalogue",
      content: "ignore catalogue noise",
      timestamp: now - 59_500,
    },
    {
      type: "custom_message",
      id: "rsi-eval-1",
      parentId: "okf-1",
      customType: "pi-session-memory/rsi-evaluation",
      content: "ignore prior evaluation",
      timestamp: now - 59_000,
    },
    {
      type: "message",
      id: "u1",
      parentId: "rsi-eval-1",
      timestamp: now - 58_000,
      message: {
        role: "user",
        content: [
          { type: "text", text: "Fix API call with Bearer sk-1234567890abcdef" },
        ],
      },
    },
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: now - 57_000,
      message: {
        role: "assistant",
        stopReason: "aborted",
        content: [
          {
            type: "toolCall",
            id: "tc1",
            name: "bash",
            arguments: { command: "npm test" },
          },
          { type: "text", text: "Stopped while running npm test" },
        ],
      },
    },
    {
      type: "compaction",
      id: "cmp1",
      parentId: "a1",
      firstKeptEntryId: "u1",
      summary: "Compacted summary",
      timestamp: now - 56_000,
    },
    {
      type: "message",
      id: "u2",
      parentId: "cmp1",
      timestamp: now - 55_000,
      message: {
        role: "user",
        content: [{ type: "text", text: "Retry test command" }],
      },
    },
    {
      type: "message",
      id: "a2",
      parentId: "u2",
      timestamp: now - 54_000,
      message: {
        role: "assistant",
        stopReason: "aborted",
        content: [{ type: "text", text: "Aborted again" }],
      },
    },
    {
      type: "message",
      id: "u3",
      parentId: "a2",
      timestamp: now - 53_000,
      message: {
        role: "user",
        content: [{ type: "text", text: "Use bun test instead" }],
      },
    },
    {
      type: "message",
      id: "b3",
      parentId: "u3",
      timestamp: now - 52_500,
      message: {
        role: "bashExecution",
        command: "npm test",
        output: "^C",
        cancelled: true,
        excludeFromContext: false,
      },
    },
    {
      type: "message",
      id: "omitted-msg",
      parentId: "b3",
      timestamp: now - 52_000,
      message: {
        role: "assistant",
        stopReason: "stop",
        content: [
          { type: "text", text: "This entry gets deleted by context_edit" },
        ],
      },
    },
    {
      type: "context_edit",
      id: "ce1",
      parentId: "omitted-msg",
      targetId: "omitted-msg",
      replacement: null,
      timestamp: now - 51_500,
    },
    {
      type: "message",
      id: "a3",
      parentId: "ce1",
      timestamp: now - 51_000,
      message: {
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: "Ran bun test and passed." }],
      },
    },
  ]);

  // Session 2: only 1 abort -> excluded when minAborts=3
  const s2Path = join(sessionsRoot, "proj-a", "s2.jsonl");
  writeJsonl(s2Path, [
    {
      type: "session",
      id: "sess-2",
      cwd: projectA,
      timestamp: new Date(now - 40_000).toISOString(),
    },
    {
      type: "message",
      id: "u1",
      parentId: null,
      timestamp: now - 39_000,
      message: { role: "user", content: "Check config" },
    },
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: now - 38_000,
      message: {
        role: "assistant",
        stopReason: "aborted",
        content: [{ type: "text", text: "Interrupted once" }],
      },
    },
  ]);

  // Session 3: 4 aborts in projectB (should rank BEFORE Session 1's 3 aborts)
  const s3Path = join(sessionsRoot, "proj-b", "s3.jsonl");
  writeJsonl(s3Path, [
    {
      type: "session",
      id: "sess-3",
      cwd: projectB,
      timestamp: new Date(now - 30_000).toISOString(),
    },
    ...[0, 1, 2, 3].flatMap((idx) => [
      {
        type: "message",
        id: `u${idx}`,
        parentId: idx === 0 ? null : `a${idx - 1}`,
        timestamp: now - 29_000 + idx * 1000,
        message: { role: "user", content: `Attempt ${idx}` },
      },
      {
        type: "message",
        id: `a${idx}`,
        parentId: `u${idx}`,
        timestamp: now - 28_500 + idx * 1000,
        message: {
          role: "assistant",
          stopReason: "aborted",
          content: [{ type: "text", text: `Aborted ${idx}` }],
        },
      },
    ]),
  ]);

  // 1. Lossless trace parsing, secret redaction, and context_edit handling
  const trace1 = parsePiSessionTrace(s1Path);
  assert.ok(trace1);
  assert.equal(trace1.turns.length, 3);
  assert.equal(trace1.turns[1]?.compacted_before_turn, true);
  assert.equal(trace1.turns[2]?.assistant_texts.length, 1);
  assert.equal(trace1.turns[2]?.assistant_texts[0], "Ran bun test and passed.");
  const formatted = formatTraceForReview(trace1);
  assert.ok(!formatted.includes("sk-1234567890abcdef"));
  assert.ok(formatted.includes("Bearer [REDACTED]"));
  assert.ok(!formatted.includes("ignore catalogue noise"));
  assert.ok(!formatted.includes("ignore prior evaluation"));

  // 2. minAborts >= 3 preflight & descending sort by abort count
  const scanMin3 = await discoverRsiSessionsAsync({
    sessionsRoot,
    scope: "cross_project",
    window: "all",
    minAborts: 3,
    nowMs: now,
  });
  assert.equal(scanMin3.selected_sessions.length, 2);
  assert.equal(scanMin3.selected_sessions[0]?.session_id, "pi:sess-3");
  assert.equal(scanMin3.selected_sessions[0]?.signals.length, 4);
  assert.equal(scanMin3.selected_sessions[1]?.session_id, "pi:sess-1");
  assert.equal(scanMin3.selected_sessions[1]?.signals.length, 3);

  const scanProjA1 = discoverRsiSessions({
    sessionsRoot,
    scope: "current_project",
    window: "7d",
    currentCwd: projectA,
    nowMs: now,
  });
  assert.equal(scanProjA1.selected_sessions.length, 2);

  // 3. Free-form natural-language evaluation output
  let judgePromptSeen = "";
  const reviewRes = await reviewRsiSessions({
    sessions: [scanMin3.selected_sessions[1]!],
    judge: async ({ userPrompt }) => {
      judgePromptSeen = userPrompt;
      return "Pi kept running `npm test` instead of `bun test`, causing 3 aborts. Suggest adding `Use bun test` to AGENTS.md.";
    },
  });
  assert.equal(reviewRes.errors.length, 0);
  assert.equal(reviewRes.evaluations.length, 1);
  assert.ok(judgePromptSeen.includes("Ran bun test and passed."));
  assert.ok(
    reviewRes.evaluations[0]?.evaluation.includes("Use bun test"),
  );

  // 4. Tool suite execution
  const tools = createRsiTools({
    sessionsRoot,
    judge: async () => "Evaluation text for sess-3.",
  });
  const scanTool = tools.find((t) => t.name === "rsi_scan_sessions")!;
  const scanOut = await scanTool.execute(
    "c1",
    { scope: "cross_project", window: "7d" },
    undefined,
    undefined,
    makeMockContext(projectA),
  );
  const scanParsed = JSON.parse((scanOut.content[0] as { text: string }).text);
  assert.equal(scanParsed.selected_sessions.length, 3);
  assert.equal(scanParsed.selected_sessions[0].abort_count, 4);

  const reviewTool = tools.find((t) => t.name === "rsi_review_sessions")!;
  const reviewOut = await reviewTool.execute(
    "c2",
    { scope: "cross_project", window: "7d", sessionIds: ["pi:sess-3"] },
    undefined,
    undefined,
    makeMockContext(projectA),
  );
  const reviewParsed = JSON.parse(
    (reviewOut.content[0] as { text: string }).text,
  );
  assert.equal(reviewParsed.reviewed_count, 1);
  assert.equal(
    reviewParsed.evaluations[0].evaluation,
    "Evaluation text for sess-3.",
  );

  console.log(
    "RSI tests passed: trace extraction, minAborts >= 3 descending sort, free-form evaluation output, and tool execution.",
  );
} finally {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  rmSync(tmp, { recursive: true, force: true });
}
