import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseJudge, type Check, type JudgeCriterion, type ToolTrace } from "./checks.ts";

export type ReportStatus = "PASS" | "FAIL" | "ERROR" | "PENDING";
export interface ReportRule { id: string; rule: string; status: ReportStatus; evidence: string; }
export interface ReportStep {
  id: string;
  question: string;
  submitted: boolean;
  answer?: string;
  checks: ReportRule[];
  reviews: ReportRule[];
  reviewAnswer?: string;
  traces: ToolTrace[];
}
export interface ReportScenario {
  id: string;
  description: string;
  run: string;
  status: ReportStatus;
  agent: string;
  judge: string;
  durationMs?: number;
  error?: string;
  steps: ReportStep[];
}
interface StepDefinition {
  id: string;
  prompt: string;
  expectations: { requiredTools: string[]; forbiddenTools: string[]; order: string[]; primaryEntity: string; semantics: { id: string; requirement: string }[] };
}
interface ScenarioDefinition { id: string; description: string; steps: StepDefinition[]; }
interface Summary { status: ReportStatus; agent: string; judge: unknown; durationMs?: number; error?: string; }

const rules = {
  "executions-completed": "每次工具调用均完成，且执行结果为成功。",
  "tool-order": "按预设顺序执行必需工具，前一个工具完成后才开始下一个。",
  "inspect-root-first": "首次知识检查从 bundle 根目录开始。",
  "literal-search-inputs": "检索使用问题中的完整主题原文，并提交完整用户问题。",
  "real-cross-session-retrieval": "以 normal 模式真实检索，返回至少两个历史会话的 transcript。",
  "save-after-last-evidence": "最后一次证据读取完成后，成功保存结论。",
  "complete-original-question": "保存时提交完整原始用户问题。",
  "persisted-okf": "OKF 已写入文件，并保存至少两份证据文档。",
  "final-is-saved-document": "Agent 的最终回答与保存的 OKF 文件逐字一致。",
  "transcript-provenance": "保存的 transcript 来源和证据均对应实际检索或读取的历史记录。",
  "both-fixtures-retrieved": "实际检索结果包含场景预置的两个历史会话。",
  "extension-errors": "扩展执行期间没有报告错误。",
} as const;

function ruleDescription(id: string, definition: StepDefinition): string {
  if (id.startsWith("tool:")) return `必须真实执行并成功完成 ${id.slice(5)}。`;
  if (id.startsWith("forbidden:")) return `此步骤禁止调用 ${id.slice(10)}。`;
  assert(Object.hasOwn(rules, id), `Unknown report check ID: ${id}`);
  const rule = rules[id as keyof typeof rules];
  if (id === "tool-order") return `${rule}\n${definition.expectations.order.join(" → ")}`;
  if (id === "literal-search-inputs") return `${rule}\n主题：${definition.expectations.primaryEntity}`;
  return rule;
}

function json<T>(path: string): T { return JSON.parse(readFileSync(path, "utf8")) as T; }
function optionalJson<T>(path: string): T | undefined { return existsSync(path) ? json<T>(path) : undefined; }

/** Read persisted run evidence only. Missing artifacts in interrupted runs remain pending. */
export function loadReportScenario(directory: string): ReportScenario {
  const definition = json<ScenarioDefinition>(join(directory, "scenario.json"));
  const summary = json<Summary>(join(directory, "summary.json"));
  assert(typeof definition.id === "string" && typeof definition.description === "string" && Array.isArray(definition.steps), "Invalid saved scenario");
  assert(["PASS", "FAIL", "ERROR"].includes(summary.status), "Invalid run status");
  const metadata = optionalJson<{ agent: string; judge: string }>(join(directory, "metadata.json"));
  const judge = metadata?.judge ?? (typeof summary.judge === "string" ? summary.judge : undefined);
  assert(typeof summary.agent === "string" && typeof judge === "string", "Missing model identities");
  const steps = definition.steps.map(step => {
    assert(typeof step.id === "string" && /^[a-z0-9-]+$/.test(step.id) && typeof step.prompt === "string", "Invalid step definition");
    const stepDir = join(directory, "steps", step.id);
    const input = optionalJson<{ prompt: string }>(join(stepDir, "input.json"));
    const checks = optionalJson<Check[]>(join(stepDir, "checks.json"));
    const review = optionalJson<{ criteria: JudgeCriterion[] }>(join(stepDir, "judge.json"));
    const answerPath = join(stepDir, "answer.md");
    if (summary.status !== "ERROR") assert(input && checks && review && existsSync(answerPath), "Completed run requires Q&A and both check results");
    const expectedIds = [...step.expectations.requiredTools.map(tool => `tool:${tool}`), ...step.expectations.forbiddenTools.map(tool => `forbidden:${tool}`), ...Object.keys(rules)];
    if (checks) {
      assert(Array.isArray(checks), "Invalid saved checks");
      assert(new Set(checks.map(check => check.id)).size === checks.length, "Duplicate saved checks");
      for (const check of checks) assert(expectedIds.includes(check.id) && typeof check.passed === "boolean", "Invalid saved check result");
    }
    const checkRows = expectedIds.map(id => {
      const check = checks?.find(item => item.id === id);
      return { id, rule: ruleDescription(id, step), status: check ? check.passed ? "PASS" : "FAIL" : "PENDING", evidence: check?.evidence ?? "该检查尚未产生结果。" } as ReportRule;
    });
    const reviewCriteria = review ? parseJudge(JSON.stringify({ criteria: review.criteria }), step.expectations.semantics.map(criterion => criterion.id)) : undefined;
    const reviewRows = step.expectations.semantics.map(criterion => {
      const result = reviewCriteria?.find(item => item.id === criterion.id);
      return { id: criterion.id, rule: criterion.requirement, status: result ? result.passed ? "PASS" : "FAIL" : "PENDING", evidence: result?.evidence ?? "Judge 尚未产生有效判定。" } as ReportRule;
    });
    const rawReview = optionalJson<{ response: { content: { type: string; text?: string }[]; errorMessage?: string } }>(join(directory, "judge", step.id, "response.json"));
    const reviewAnswer = rawReview ? rawReview.response.content.filter(part => part.type === "text").map(part => part.text ?? "").join("\n") + (rawReview.response.errorMessage ? `\n${rawReview.response.errorMessage}` : "") : undefined;
    return { id: step.id, question: input?.prompt ?? step.prompt, submitted: !!input, answer: existsSync(answerPath) ? readFileSync(answerPath, "utf8") : undefined, checks: checkRows, reviews: reviewRows, reviewAnswer, traces: optionalJson<ToolTrace[]>(join(stepDir, "traces.json")) ?? [] };
  });
  return { id: definition.id, description: definition.description, run: basename(directory), status: summary.status, agent: metadata?.agent ?? summary.agent, judge, durationMs: summary.durationMs, error: summary.error, steps };
}
