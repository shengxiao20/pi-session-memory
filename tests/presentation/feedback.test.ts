import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecOptions, ExecResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  buildFeedbackIssue,
  FEEDBACK_HOST,
  FEEDBACK_LABEL,
  FEEDBACK_REPOSITORY,
  submitFeedback,
  type FeedbackExecutor,
} from "../../src/presentation/feedback.ts";

const home = mkdtempSync(join(tmpdir(), "pi-feedback-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "unused.db");

interface UiMock {
  ctx: ExtensionContext;
  calls: string[];
  notifications: { text: string; type: string }[];
  confirmMessage?: string;
}

function _execResult(overrides: Partial<ExecResult> = {}): ExecResult {
  return {
    stdout: "",
    stderr: "",
    code: 0,
    killed: false,
    ...overrides,
  };
}

function _createUi(answers: {
  select?: (string | undefined)[];
  input?: (string | undefined)[];
  editor?: (string | undefined)[];
  confirm?: boolean[];
}): UiMock {
  const calls: string[] = [];
  const notifications: { text: string; type: string }[] = [];
  const selectQueue = [...(answers.select ?? [])];
  const inputQueue = [...(answers.input ?? [])];
  const editorQueue = [...(answers.editor ?? [])];
  const confirmQueue = [...(answers.confirm ?? [])];
  const mock: UiMock = {
    calls,
    notifications,
    ctx: {
      hasUI: true,
      ui: {
        async select() {
          calls.push("select");
          return selectQueue.shift();
        },
        async input() {
          calls.push("input");
          return inputQueue.shift();
        },
        async editor() {
          calls.push("editor");
          return editorQueue.shift();
        },
        async confirm(_title: string, message: string) {
          calls.push("confirm");
          mock.confirmMessage = message;
          return confirmQueue.shift() ?? false;
        },
        notify(text: string, type: string) {
          calls.push("notify");
          notifications.push({ text, type });
        },
      },
    } as unknown as ExtensionContext,
  };
  return mock;
}

try {
  // Non-TUI context fails before touching gh.
  let execCount = 0;
  const countingExec: FeedbackExecutor = async () => {
    execCount++;
    return _execResult();
  };
  await assert.rejects(
    submitFeedback({ hasUI: false } as ExtensionContext, countingExec),
  );
  assert.equal(execCount, 0);

  // Preflight gh auth failure stops before prompting the user.
  const preflightUi = _createUi({ select: ["Bug report"] });
  await assert.rejects(
    submitFeedback(preflightUi.ctx, async () =>
      _execResult({ code: 1, stderr: "spawn gh ENOENT" }),
    ),
    /spawn gh ENOENT/,
  );
  assert.deepEqual(preflightUi.calls, []);

  // Killed auth check also surfaces as failure.
  await assert.rejects(
    submitFeedback(preflightUi.ctx, async () =>
      _execResult({ code: 0, killed: true, stderr: "timed out" }),
    ),
    /timed out/,
  );

  // Cancelling at any step never runs gh issue create.
  const cancelCases = [
    { select: [undefined] },
    { select: ["Bug report"], input: [undefined] },
    { select: ["Bug report"], input: ["Title"], editor: [undefined] },
    { select: ["Bug report"], input: ["Title"], editor: ["Body"], confirm: [false] },
  ];
  for (const answers of cancelCases) {
    const calls: string[][] = [];
    const ui = _createUi(answers);
    const result = await submitFeedback(ui.ctx, async (cmd, args) => {
      calls.push([cmd, ...args]);
      return _execResult();
    });
    assert.equal(result, undefined);
    assert.deepEqual(calls, [["gh", "auth", "status", "--hostname", FEEDBACK_HOST]]);
    assert.deepEqual(ui.notifications, []);
  }

  // Blank title and blank details are rejected before confirmation or submission.
  const blankTitleUi = _createUi({ select: ["Bug report"], input: ["   "] });
  await assert.rejects(submitFeedback(blankTitleUi.ctx, async () => _execResult()));
  assert.deepEqual(blankTitleUi.calls, ["select", "input"]);

  const blankBodyUi = _createUi({
    select: ["Feature request"],
    input: ["Add export"],
    editor: ["\n  \t "],
  });
  await assert.rejects(submitFeedback(blankBodyUi.ctx, async () => _execResult()));
  assert.deepEqual(blankBodyUi.calls, ["select", "input", "editor"]);

  // Issue builder formats category prefix, single-line title, and environment metadata.
  assert.throws(() => buildFeedbackIssue("Other", "Title", "Body"));
  const built = buildFeedbackIssue(
    "Feature request",
    "  Support\n  offline mode  ",
    "- bullet one\n- bullet two\n",
    { version: "9.9.9", nodeVersion: "v22.22.2", platform: "darwin", arch: "arm64" },
  );
  assert.equal(built.title, "[Feature] Support offline mode");
  assert.equal(
    built.body,
    [
      "- bullet one",
      "- bullet two",
      "",
      "---",
      "**Environment**",
      "- Plugin: pi-session-memory 9.9.9",
      "- Node: v22.22.2",
      "- Platform: darwin (arm64)",
    ].join("\n"),
  );

  // Failure during gh issue create surfaces stderr without notifying success.
  const failCreateUi = _createUi({
    select: ["General feedback"],
    input: ["Great tool"],
    editor: ["Works well"],
    confirm: [true],
  });
  await assert.rejects(
    submitFeedback(failCreateUi.ctx, async (_cmd, args) => {
      if (args[0] === "auth") return _execResult();
      return _execResult({ code: 1, stderr: "HTTP 403: forbidden" });
    }),
    /HTTP 403: forbidden/,
  );
  assert.deepEqual(failCreateUi.notifications, []);

  // End-to-end /pi-session-memory menu dispatch creates the issue after confirmation.
  const { default: extension } = await import("../../extensions/index.ts");
  const commands: { name: string; options: { handler: (args: string, ctx: ExtensionContext) => Promise<void> } }[] = [];
  const execCalls: { command: string; args: string[]; options?: ExecOptions }[] = [];
  const issueUrl = `https://${FEEDBACK_HOST}/${FEEDBACK_REPOSITORY}/issues/42`;
  extension({
    on() {},
    registerTool() {},
    registerCommand(name: string, options: any) {
      commands.push({ name, options });
    },
    sendUserMessage() {
      throw new Error("Sending feedback must not send an Agent message");
    },
    async exec(command: string, args: string[], options?: ExecOptions) {
      execCalls.push({ command, args, options });
      if (args[0] === "auth") return _execResult();
      return _execResult({ stdout: `Warning: example\n${issueUrl}\n` });
    },
  } as any);

  const memoryCommand = commands.find(command => command.name === "pi-session-memory")!;
  const menuUi = _createUi({
    select: [FEEDBACK_LABEL, "Bug report"],
    input: ["Crash on empty index"],
    editor: ["- Steps to reproduce\n1. Open command"],
    confirm: [true],
  });
  await memoryCommand.options.handler("", menuUi.ctx);

  assert.equal(execCalls.length, 2);
  assert.deepEqual(execCalls[0].args, ["auth", "status", "--hostname", FEEDBACK_HOST]);
  assert.equal(execCalls[1].command, "gh");
  assert.equal(execCalls[1].args[0], "issue");
  assert.equal(execCalls[1].args[1], "create");
  assert.equal(execCalls[1].args[2], "--repo");
  assert.equal(execCalls[1].args[3], `${FEEDBACK_HOST}/${FEEDBACK_REPOSITORY}`);
  assert.equal(execCalls[1].args[4], "--title=[Bug] Crash on empty index");
  assert.ok(execCalls[1].args[5].startsWith("--body=- Steps to reproduce\n1. Open command"));
  assert.ok(menuUi.confirmMessage?.includes(FEEDBACK_REPOSITORY));
  assert.ok(menuUi.confirmMessage?.includes("[Bug] Crash on empty index"));
  assert.ok(menuUi.confirmMessage?.includes("- Steps to reproduce"));
  assert.equal(menuUi.notifications.length, 1);
  assert.ok(menuUi.notifications[0].text.includes(issueUrl));
  assert.equal(existsSync(process.env.MEMORY_DB_PATH!), false);

  console.log("feedback tests passed: TUI guard, gh preflight, cancellation, validation, confirmation preview, gh issue create dispatch and error propagation");
} finally {
  rmSync(home, { recursive: true, force: true });
}
