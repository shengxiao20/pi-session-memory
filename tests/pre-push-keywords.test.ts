import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const hooks = fileURLToPath(new URL("../.githooks/", import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), "pi-pre-push-"));
const repository = join(temporary, "repository");
const remote = join(temporary, "remote.git");
function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
}
function push(...refs: string[]) {
  const result = spawnSync("git", ["push", "--quiet", "origin", ...refs], { cwd: repository, encoding: "utf8" });
  assert.equal(result.error, undefined);
  return result;
}
function commit(message: string): string {
  git("add", "--all");
  git("-c", "commit.gpgSign=false", "commit", "--quiet", "-m", message);
  return git("rev-parse", "HEAD");
}
function remoteTip(ref = "main"): string {
  return git("--git-dir", remote, "rev-parse", `refs/heads/${ref}`);
}

try {
  execFileSync("git", ["init", "--quiet", "--initial-branch=main", repository]);
  execFileSync("git", ["init", "--quiet", "--bare", remote]);
  git("config", "core.hooksPath", join(temporary, "initially-disabled-hooks"));
  git("config", "user.name", "Hook behavior test");
  git("config", "user.email", "hook-test@example.invalid");
  git("remote", "add", "origin", remote);
  writeFileSync(join(repository, "existing.txt"), "restricted-marker\n");
  commit("Seed existing remote content");
  assert.equal(push("main", "main:archive").status, 0);

  const wordsFile = join(repository, ".git", "push-keywords.txt");
  writeFileSync(wordsFile, "restricted-marker\n");
  git("config", "core.hooksPath", hooks);
  writeFileSync(join(repository, "safe.txt"), "ordinary content\n");
  const accepted = commit("Add allowed content");
  const allowed = push("main");
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(remoteTip(), accepted, "new safe contents pass while old remote contents stay excluded");

  writeFileSync(join(repository, "outgoing.txt"), "ReStRiCtEd-MaRkEr\n");
  commit("Add restricted content");
  rmSync(join(repository, "outgoing.txt"));
  commit("Delete restricted content from the current tree");
  const blocked = push("main");
  assert.notEqual(blocked.status, 0, "mixed-case matches in deleted historical contents block the push");
  assert.equal(remoteTip(), accepted, "a blocked push preserves the remote branch");

  git("reset", "--hard", accepted);
  const newBranch = push("main:new-branch");
  assert.notEqual(newBranch.status, 0, "new branches scan full history, including already remote contents");
  assert.notEqual(spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "refs/heads/new-branch"], {
    cwd: repository, encoding: "utf8",
  }).status, 0, "the blocked new branch stays absent");

  const deletion = push(":archive");
  assert.equal(deletion.status, 0, deletion.stderr);
  assert.notEqual(spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "refs/heads/archive"], {
    cwd: repository, encoding: "utf8",
  }).status, 0, "deletion-only pushes remove the branch without scanning its contents");

  writeFileSync(join(repository, "safe.txt"), "another ordinary change\n");
  const next = commit("Add another allowed change");
  rmSync(wordsFile);
  assert.notEqual(push("main").status, 0, "missing local word configuration fails closed");
  assert.equal(remoteTip(), accepted);

  writeFileSync(wordsFile, "\n");
  assert.notEqual(push("main").status, 0, "an empty word list fails closed");
  assert.equal(remoteTip(), accepted);

  writeFileSync(wordsFile, "restricted-marker\n");
  const invalidRange = spawnSync(join(hooks, "pre-push"), ["origin", remote], {
    cwd: repository, encoding: "utf8",
    input: `refs/heads/main ${next} refs/heads/main ${"f".repeat(next.length)}\n`,
  });
  assert.equal(invalidRange.error, undefined);
  assert.notEqual(invalidRange.status, 0, "Git object-read errors propagate instead of allowing the push");
  assert.equal(remoteTip(), accepted);
  console.log("pre-push-keywords.test.ts: actual push acceptance, historical case-insensitive blocking, new branches, deletions and fail-closed errors passed");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
