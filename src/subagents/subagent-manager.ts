import { formatWorktreeTaskPreface } from "../../prompts/subagents.ts";
import { defaultPiSubagentRunner } from "./subagent-runner.ts";
import type {
  SubagentJob,
  SubagentRunner,
  SubagentSpawnContext,
  SubagentSpawnRequest,
} from "./subagent-types.ts";
import {
  cleanupSubagentWorktree,
  createSubagentWorktree,
  inspectSubagentWorktree,
} from "./subagent-worktree.ts";

export interface SubagentManagerOptions {
  maxConcurrency?: number;
  runner?: SubagentRunner;
  onJobSettled?: (job: SubagentJob) => void;
  onStateChange?: (activeCount: number, queuedCount: number) => void;
}

export class SubagentManager {
  private readonly maxConcurrency: number;
  private readonly runner: SubagentRunner;
  private readonly onJobSettled?: (job: SubagentJob) => void;
  private readonly onStateChange?: (
    activeCount: number,
    queuedCount: number,
  ) => void;

  private readonly jobs = new Map<string, SubagentJob>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly queue: string[] = [];
  private runningCount = 0;
  private sequence = 0;

  constructor(options: SubagentManagerOptions = {}) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);
    this.runner = options.runner ?? defaultPiSubagentRunner;
    this.onJobSettled = options.onJobSettled;
    this.onStateChange = options.onStateChange;
  }

  async spawn(
    requests: SubagentSpawnRequest[],
    context: SubagentSpawnContext,
  ): Promise<SubagentJob[]> {
    const created: SubagentJob[] = [];

    for (const req of requests) {
      const id = `sub-${++this.sequence}`;
      const baseCwd = req.cwd?.trim() || context.cwd;
      const worktree = req.worktree
        ? await createSubagentWorktree(baseCwd, id)
        : undefined;

      const job: SubagentJob = {
        id,
        label: req.label?.trim() || undefined,
        linkedTaskId: req.linkedTaskId?.trim() || undefined,
        sessionId: context.sessionId,
        task: req.task,
        cwd: baseCwd,
        effectiveCwd: worktree ? worktree.worktreePath : baseCwd,
        model: context.model,
        thinkingLevel: context.thinkingLevel,
        status: "queued",
        createdAt: Date.now(),
        turns: 0,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
        finalOutput: "",
        stderr: "",
        worktree,
      };

      this.jobs.set(id, job);
      this.queue.push(id);
      created.push(job);
    }

    this.drainQueue();
    this.emitStateChange();
    return created.map((job) => ({ ...job }));
  }

  getJob(jobId: string): SubagentJob | undefined {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : undefined;
  }

  listJobs(): SubagentJob[] {
    return Array.from(this.jobs.values()).map((job) => ({ ...job }));
  }

  async cancel(
    jobId: string,
    options?: { cleanupWorktree?: boolean },
  ): Promise<SubagentJob> {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Unknown subagent job: "${jobId}".`);
    }

    if (job.status === "queued") {
      const idx = this.queue.indexOf(jobId);
      if (idx >= 0) this.queue.splice(idx, 1);
      job.status = "canceled";
      job.finishedAt = Date.now();
    } else if (job.status === "running") {
      job.status = "canceled";
      job.finishedAt = Date.now();
      this.controllers.get(jobId)?.abort();
    }

    if (options?.cleanupWorktree && job.worktree && !job.worktree.cleanedUp) {
      await cleanupSubagentWorktree(job.worktree, { deleteBranch: true });
    }

    this.emitStateChange();
    return { ...job };
  }

  async cleanup(
    jobId: string,
    options?: { deleteBranch?: boolean },
  ): Promise<SubagentJob> {
    const job = this.jobs.get(jobId);
    if (!job) {
      throw new Error(`Unknown subagent job: "${jobId}".`);
    }
    if (job.status === "queued" || job.status === "running") {
      throw new Error(
        `Cannot clean up worktree while job "${jobId}" is still ${job.status}. Cancel it first.`,
      );
    }
    if (!job.worktree) {
      throw new Error(`Job "${jobId}" does not have a git worktree.`);
    }
    if (!job.worktree.cleanedUp) {
      await cleanupSubagentWorktree(job.worktree, {
        deleteBranch: options?.deleteBranch ?? true,
      });
    }
    return { ...job };
  }

  shutdown(): void {
    while (this.queue.length > 0) {
      const jobId = this.queue.shift()!;
      const job = this.jobs.get(jobId);
      if (job && job.status === "queued") {
        job.status = "canceled";
        job.finishedAt = Date.now();
      }
    }
    for (const [jobId, controller] of this.controllers.entries()) {
      const job = this.jobs.get(jobId);
      if (job && job.status === "running") {
        job.status = "canceled";
        job.finishedAt = Date.now();
      }
      controller.abort();
    }
    this.emitStateChange();
  }

  private drainQueue(): void {
    while (this.runningCount < this.maxConcurrency && this.queue.length > 0) {
      const jobId = this.queue.shift()!;
      const job = this.jobs.get(jobId);
      if (!job || job.status !== "queued") continue;
      this.startJob(job);
    }
  }

  private startJob(job: SubagentJob): void {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    this.runningCount += 1;
    job.status = "running";
    job.startedAt = Date.now();
    this.emitStateChange();

    const prompt = job.worktree
      ? `${formatWorktreeTaskPreface(job.worktree.branch, job.worktree.worktreePath)}${job.task}`
      : job.task;

    void this.runner({
      jobId: job.id,
      prompt,
      cwd: job.effectiveCwd,
      model: job.model,
      thinkingLevel: job.thinkingLevel,
      signal: controller.signal,
      onProgress: (update) => {
        if (job.status !== "running") return;
        job.turns = update.turns;
        if (update.lastActivity) job.lastActivity = update.lastActivity;
        job.usage = update.usage;
      },
    })
      .then(async (result) => {
        this.controllers.delete(job.id);
        this.runningCount = Math.max(0, this.runningCount - 1);

        if (job.status === "canceled" || result.aborted) {
          job.status = "canceled";
          job.finishedAt = job.finishedAt ?? Date.now();
          this.drainQueue();
          this.emitStateChange();
          return;
        }

        job.turns = result.turns;
        job.usage = result.usage;
        job.finalOutput = result.finalOutput;
        job.stderr = result.stderr;
        job.finishedAt = Date.now();

        const failed =
          result.exitCode !== 0 ||
          result.stopReason === "error" ||
          result.stopReason === "aborted";
        job.status = failed ? "failed" : "completed";
        if (failed) {
          job.errorMessage =
            result.errorMessage ||
            result.stderr ||
            `Subagent exited with code ${result.exitCode}`;
        }

        if (job.worktree && !job.worktree.cleanedUp) {
          job.worktreeSummary = await inspectSubagentWorktree(job.worktree);
        }

        this.drainQueue();
        this.emitStateChange();
        this.onJobSettled?.({ ...job });
      })
      .catch((err) => {
        this.controllers.delete(job.id);
        this.runningCount = Math.max(0, this.runningCount - 1);
        if (job.status !== "canceled") {
          job.status = "failed";
          job.finishedAt = Date.now();
          job.errorMessage = err instanceof Error ? err.message : String(err);
          this.drainQueue();
          this.emitStateChange();
          this.onJobSettled?.({ ...job });
        } else {
          this.drainQueue();
          this.emitStateChange();
        }
      });
  }

  private emitStateChange(): void {
    this.onStateChange?.(this.runningCount, this.queue.length);
  }
}
