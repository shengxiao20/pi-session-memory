import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import type {
  SubagentWorktreeInfo,
  SubagentWorktreeSummary,
} from "./subagent-types.ts";

const execFileAsync = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout.trim();
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "job";
}

export async function createSubagentWorktree(
  cwd: string,
  jobId: string,
): Promise<SubagentWorktreeInfo> {
  let repoRoot: string;
  try {
    repoRoot = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  } catch {
    throw new Error(
      `Cannot create git worktree: "${cwd}" is not inside a git repository.`,
    );
  }

  let baseCommit: string;
  try {
    baseCommit = await runGit(repoRoot, ["rev-parse", "HEAD"]);
  } catch {
    throw new Error(
      `Cannot create git worktree: repository at "${repoRoot}" has no HEAD commit yet.`,
    );
  }

  const safeJob = sanitizeSegment(jobId);
  const branch = `pi-subagent/${safeJob}`;
  const repoName = sanitizeSegment(path.basename(repoRoot));
  const parentDir = path.join(os.tmpdir(), "pi-subagent-worktrees");
  await fs.promises.mkdir(parentDir, { recursive: true });
  const worktreePath = path.join(
    parentDir,
    `${repoName}-${safeJob}-${Date.now()}`,
  );

  await runGit(repoRoot, [
    "worktree",
    "add",
    "-b",
    branch,
    worktreePath,
    baseCommit,
  ]);

  return {
    repoRoot,
    worktreePath,
    branch,
    baseCommit,
    cleanedUp: false,
  };
}

export async function inspectSubagentWorktree(
  worktree: SubagentWorktreeInfo,
): Promise<SubagentWorktreeSummary> {
  const safeGit = async (args: string[]): Promise<string> => {
    try {
      return await runGit(worktree.worktreePath, args);
    } catch {
      return "";
    }
  };

  const [logOut, diffStat, statusShort] = await Promise.all([
    safeGit(["log", `${worktree.baseCommit}..HEAD`, "--oneline"]),
    safeGit(["diff", "--stat", worktree.baseCommit]),
    safeGit(["status", "--short"]),
  ]);

  const commitsAhead = logOut
    ? logOut
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return {
    branch: worktree.branch,
    worktreePath: worktree.worktreePath,
    commitsAhead,
    diffStat,
    statusShort,
  };
}

export async function cleanupSubagentWorktree(
  worktree: SubagentWorktreeInfo,
  options?: { deleteBranch?: boolean },
): Promise<void> {
  if (fs.existsSync(worktree.worktreePath)) {
    try {
      await runGit(worktree.repoRoot, [
        "worktree",
        "remove",
        "--force",
        worktree.worktreePath,
      ]);
    } catch {
      await fs.promises.rm(worktree.worktreePath, {
        recursive: true,
        force: true,
      });
      await runGit(worktree.repoRoot, ["worktree", "prune"]).catch(() => {});
    }
  } else {
    await runGit(worktree.repoRoot, ["worktree", "prune"]).catch(() => {});
  }

  if (options?.deleteBranch !== false) {
    await runGit(worktree.repoRoot, [
      "branch",
      "-D",
      worktree.branch,
    ]).catch(() => {});
  }

  worktree.cleanedUp = true;
}
