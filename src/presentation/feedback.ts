import { readFileSync } from "node:fs";
import type {
  ExecOptions,
  ExecResult,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const { version: PACKAGE_VERSION } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };

export const FEEDBACK_LABEL = "Send feedback";
export const FEEDBACK_HOST = "github.com";
export const FEEDBACK_REPOSITORY = "shengxiao20/pi-session-memory";
export const FEEDBACK_ISSUES_URL = `https://${FEEDBACK_HOST}/${FEEDBACK_REPOSITORY}/issues`;
export const FEEDBACK_EMAIL = "18621994368@163.com";

const AUTH_CHECK_TIMEOUT_MS = 10_000;
const ISSUE_CREATE_TIMEOUT_MS = 30_000;

export const FEEDBACK_CATEGORIES = [
  { label: "Bug report", prefix: "Bug" },
  { label: "Feature request", prefix: "Feature" },
  { label: "General feedback", prefix: "Feedback" },
] as const;

export type FeedbackExecutor = (
  command: string,
  args: string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

export interface FeedbackEnvironment {
  version?: string;
  nodeVersion?: string;
  platform?: NodeJS.Platform;
  arch?: string;
}

export interface FeedbackIssue {
  title: string;
  body: string;
}

/** Build the public GitHub issue title and Markdown body with non-sensitive environment metadata. */
export function buildFeedbackIssue(
  categoryLabel: string,
  rawTitle: string,
  rawDetails: string,
  environment?: FeedbackEnvironment,
): FeedbackIssue {
  const category = FEEDBACK_CATEGORIES.find(
    entry => entry.label === categoryLabel,
  );
  if (!category) throw new Error(`Unknown feedback category: ${categoryLabel}`);
  const summary = rawTitle.replace(/\s+/g, " ").trim();
  if (!summary) throw new Error("Feedback title cannot be empty");
  const details = rawDetails.trim();
  if (!details) throw new Error("Feedback details cannot be empty");
  const version = environment?.version ?? PACKAGE_VERSION;
  const nodeVersion = environment?.nodeVersion ?? process.version;
  const platform = environment?.platform ?? process.platform;
  const arch = environment?.arch ?? process.arch;
  return {
    title: `[${category.prefix}] ${summary}`,
    body: [
      details,
      "",
      "---",
      "**Environment**",
      `- Plugin: pi-session-memory ${version}`,
      `- Node: ${nodeVersion}`,
      `- Platform: ${platform} (${arch})`,
    ].join("\n"),
  };
}

/** Collect feedback in Pi TUI and publish a public GitHub issue through local gh CLI. */
export async function submitFeedback(
  ctx: ExtensionContext,
  exec: FeedbackExecutor,
  environment?: FeedbackEnvironment,
): Promise<string | undefined> {
  if (!ctx.hasUI) throw new Error("Sending feedback requires Pi TUI mode");
  await _verifyGhAuth(exec);

  const category = await ctx.ui.select(
    "Describe your issue to create a GitHub issue, " +
    `or contact the author directly at ${FEEDBACK_EMAIL}. Esc cancels.`,
    FEEDBACK_CATEGORIES.map(entry => entry.label),
  );
  if (category === undefined) return undefined;

  const rawTitle = await ctx.ui.input(
    `${category} title (public GitHub issue on ${FEEDBACK_REPOSITORY}). Esc cancels.`,
    "Short summary of your feedback",
  );
  if (rawTitle === undefined) return undefined;
  if (!rawTitle.trim()) throw new Error("Feedback title cannot be empty");

  const rawDetails = await ctx.ui.editor(
    `${category} details (public GitHub issue on ${FEEDBACK_REPOSITORY}). Esc cancels.`,
    "",
  );
  if (rawDetails === undefined) return undefined;
  if (!rawDetails.trim()) throw new Error("Feedback details cannot be empty");

  const issue = buildFeedbackIssue(category, rawTitle, rawDetails, environment);
  const confirmed = await ctx.ui.confirm(
    "Create public GitHub issue?",
    [
      `Repository: ${FEEDBACK_REPOSITORY}`,
      `Title: ${issue.title}`,
      "",
      issue.body,
    ].join("\n"),
  );
  if (!confirmed) return undefined;

  const created = await exec(
    "gh",
    [
      "issue",
      "create",
      "--repo",
      `${FEEDBACK_HOST}/${FEEDBACK_REPOSITORY}`,
      `--title=${issue.title}`,
      `--body=${issue.body}`,
    ],
    { timeout: ISSUE_CREATE_TIMEOUT_MS },
  );
  if (created.killed || created.code !== 0) {
    const detail = _commandDetail(created);
    throw new Error(
      `Creating GitHub issue failed (${created.code})${detail ? `: ${detail}` : ""}`,
    );
  }
  const issueUrl = _extractIssueUrl(created.stdout);
  ctx.ui.notify(
    issueUrl
      ? `[session-memory] Feedback submitted: ${issueUrl}`
      : `[session-memory] Feedback submitted to ${FEEDBACK_REPOSITORY}.`,
    "info",
  );
  return issueUrl;
}

async function _verifyGhAuth(exec: FeedbackExecutor): Promise<void> {
  const auth = await exec(
    "gh",
    ["auth", "status", "--hostname", FEEDBACK_HOST],
    { timeout: AUTH_CHECK_TIMEOUT_MS },
  );
  if (auth.killed || auth.code !== 0) {
    const detail = _commandDetail(auth);
    throw new Error(
      `GitHub CLI (gh) must be installed and logged into ${FEEDBACK_HOST} ` +
      `to create a GitHub issue from Pi. Run "gh auth login --hostname ${FEEDBACK_HOST}", ` +
      `open ${FEEDBACK_ISSUES_URL}, or contact the author directly at ${FEEDBACK_EMAIL}.` +
      `${detail ? ` (${detail})` : ""}`,
    );
  }
}

function _commandDetail(result: ExecResult): string {
  return result.stderr.trim() || result.stdout.trim();
}

function _extractIssueUrl(stdout: string): string {
  const lines = stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.at(-1) ?? "";
}
