import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  cleanupSubagentWorktree,
  createSubagentWorktree,
  inspectSubagentWorktree,
} from "../../src/subagents/subagent-worktree.ts";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagent-wt-test-"));
const nonGitDir = path.join(tempRoot, "not-a-repo");
fs.mkdirSync(nonGitDir, { recursive: true });

try {
  // 1. Non-git directory must fail explicitly instead of falling back.
  await assert.rejects(
    () => createSubagentWorktree(nonGitDir, "sub-1"),
    /not inside a git repository/i,
  );

  // 2. Initialize a real git repo with one commit.
  const repoDir = path.join(tempRoot, "demo-repo");
  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ["init"]);
  git(repoDir, ["config", "user.email", "test@example.com"]);
  git(repoDir, ["config", "user.name", "Test User"]);
  fs.writeFileSync(path.join(repoDir, "hello.txt"), "initial\n", "utf8");
  git(repoDir, ["add", "hello.txt"]);
  git(repoDir, ["commit", "-m", "initial commit"]);

  // 3. Create isolated worktree for sub-1.
  const wt = await createSubagentWorktree(repoDir, "sub-1");
  assert.equal(wt.branch, "pi-subagent/sub-1");
  assert.ok(fs.existsSync(wt.worktreePath));
  assert.notEqual(
    fs.realpathSync(wt.worktreePath),
    fs.realpathSync(repoDir),
  );
  assert.equal(
    fs.readFileSync(path.join(wt.worktreePath, "hello.txt"), "utf8"),
    "initial\n",
  );

  // 4. Edit and commit inside worktree; main repo must stay untouched.
  fs.writeFileSync(path.join(wt.worktreePath, "hello.txt"), "from subagent\n");
  fs.writeFileSync(path.join(wt.worktreePath, "extra.txt"), "untracked\n");
  git(wt.worktreePath, ["add", "hello.txt"]);
  git(wt.worktreePath, ["commit", "-m", "subagent change"]);

  assert.equal(
    fs.readFileSync(path.join(repoDir, "hello.txt"), "utf8"),
    "initial\n",
  );

  // 5. Inspect worktree captures committed changes and untracked status.
  const summary = await inspectSubagentWorktree(wt);
  assert.equal(summary.commitsAhead.length, 1);
  assert.match(summary.commitsAhead[0] ?? "", /subagent change/);
  assert.match(summary.diffStat, /hello\.txt/);
  assert.match(summary.statusShort, /\?\? extra\.txt/);

  // 6. Main agent can merge the branch, then clean up worktree and branch.
  git(repoDir, ["merge", "--no-edit", wt.branch]);
  assert.equal(
    fs.readFileSync(path.join(repoDir, "hello.txt"), "utf8"),
    "from subagent\n",
  );

  await cleanupSubagentWorktree(wt, { deleteBranch: true });
  assert.equal(fs.existsSync(wt.worktreePath), false);
  const branches = git(repoDir, ["branch", "--list", wt.branch]);
  assert.equal(branches, "");

  console.log("subagent-worktree.test.ts passed");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
