import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadReportScenario, type ReportRule, type ReportScenario, type ReportStatus } from "./report-data.ts";

/** Treat all run evidence as text, including model-supplied HTML and scripts. */
export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function badge(status: ReportStatus): string { return `<span class="badge ${status.toLowerCase()}">${status}</span>`; }
function textBlock(text: string, className = "evidence"): string { return `<pre class="${className}">${escapeHtml(text)}</pre>`; }
function ruleTable(rows: ReportRule[]): string {
  return `<div class="table-scroll"><table><thead><tr><th scope="col">检查规则</th><th scope="col">结果</th><th scope="col">判定依据</th></tr></thead><tbody>${rows.map(row => `<tr><td><code>${escapeHtml(row.id)}</code><p class="rule">${escapeHtml(row.rule)}</p></td><td>${badge(row.status)}</td><td><details><summary>查看依据</summary>${textBlock(row.evidence)}</details></td></tr>`).join("")}</tbody></table></div>`;
}

function scenarioSection(scenario: ReportScenario, index: number): string {
  return `<section class="scenario" id="scenario-${index}">
    <header class="scenario-header"><div><p class="eyebrow">SCENARIO ${index + 1}</p><h2>${escapeHtml(scenario.id)}</h2><p>${escapeHtml(scenario.description)}</p></div>${badge(scenario.status)}</header>
    <dl class="run-info"><div><dt>运行</dt><dd>${escapeHtml(scenario.run)}</dd></div><div><dt>Agent</dt><dd>${escapeHtml(scenario.agent)}</dd></div><div><dt>Judge</dt><dd>${escapeHtml(scenario.judge)}</dd></div><div><dt>耗时</dt><dd>${scenario.durationMs === undefined ? "尚未记录" : `${(scenario.durationMs / 1000).toFixed(1)} 秒`}</dd></div></dl>
    ${scenario.agent === scenario.judge ? '<p class="model-note">Agent 与 Judge 使用同一模型；Judge 使用独立上下文。</p>' : ""}
    ${scenario.error ? `<div class="error-panel"><h3>运行错误</h3>${textBlock(scenario.error)}</div>` : ""}
    ${scenario.steps.map((step, stepIndex) => `<article class="step" id="scenario-${index}-step-${stepIndex}">
      <h3><span class="step-number">${stepIndex + 1}</span>Step · ${escapeHtml(step.id)}</h3>
      <div class="qa"><section class="question"><h4>Q · ${step.submitted ? "用户问题" : "预设问题（尚未提交）"}</h4>${textBlock(step.question, "question-text")}</section><section class="answer"><h4>A · Agent 最终回答</h4>${step.answer === undefined ? '<p class="empty">暂无最终回答。请查看运行错误和已记录的工具调用。</p>' : textBlock(step.answer, "answer-text")}</section></div>
      <section class="check-group"><div class="section-heading"><h4>确定性检查</h4><span>${step.checks.filter(row => row.status === "PASS").length} / ${step.checks.length} 通过</span></div>${ruleTable(step.checks)}</section>
      <section class="check-group"><div class="section-heading"><h4>Judge / review Agent 检查</h4><span>${step.reviews.filter(row => row.status === "PASS").length} / ${step.reviews.length} 通过</span></div>${ruleTable(step.reviews)}
      <details class="review-answer" open><summary>Judge / review Agent 原始回答</summary>${step.reviewAnswer === undefined ? '<p class="empty">此次运行尚未记录 review Agent 回答。</p>' : textBlock(step.reviewAnswer, "review-text")}</details></section>
      <details class="tool-traces"><summary>实际工具调用 · ${step.traces.length} 次</summary><ol>${step.traces.map(trace => `<li><div class="tool-heading"><code>${escapeHtml(trace.name)}</code>${badge(trace.end === undefined ? "PENDING" : trace.isError === false ? "PASS" : "ERROR")}</div><p class="muted">Call ID: ${escapeHtml(trace.callId)}</p><details><summary>参数和执行结果</summary>${textBlock(JSON.stringify({ args: trace.args, result: trace.restoredResult ?? trace.result }, null, 2))}</details></li>`).join("")}</ol></details>
    </article>`).join("")}
  </section>`;
}

/** Render a fixed, versioned template. No model call or runtime-generated styling. */
export function renderHtmlReport(scenarios: ReportScenario[]): string {
  if (!scenarios.length) throw new Error("HTML report requires at least one scenario");
  const template = readFileSync(new URL("./report-template.html", import.meta.url), "utf8");
  const status = scenarios.some(scenario => scenario.status === "ERROR") ? "ERROR" : scenarios.some(scenario => scenario.status === "FAIL") ? "FAIL" : scenarios.every(scenario => scenario.status === "PASS") ? "PASS" : "PENDING";
  const replacements: Record<string, string> = {
    status: badge(status),
    counts: `<div><strong>${scenarios.length}</strong><span>Scenario</span></div><div><strong>${scenarios.reduce((sum, scenario) => sum + scenario.steps.length, 0)}</strong><span>Step</span></div><div><strong>${scenarios.filter(scenario => scenario.status === "PASS").length}</strong><span>Scenario 通过</span></div>`,
    navigation: scenarios.map((scenario, index) => `<li><a href="#scenario-${index}">${escapeHtml(scenario.id)} ${badge(scenario.status)}</a><ul>${scenario.steps.map((step, stepIndex) => `<li><a href="#scenario-${index}-step-${stepIndex}">Step ${stepIndex + 1} · ${escapeHtml(step.id)}</a></li>`).join("")}</ul></li>`).join(""),
    scenarios: scenarios.map(scenarioSection).join(""),
  };
  return template.replace(/\{\{([a-z]+)\}\}/g, (_match, key: string) => {
    if (!Object.hasOwn(replacements, key)) throw new Error(`Unknown report template field: ${key}`);
    return replacements[key]!;
  });
}

export function writeHtmlReport(directories: string[], destination = join(directories[0]!, "report.html")): string {
  const html = renderHtmlReport(directories.map(loadReportScenario));
  writeFileSync(destination, html, { mode: 0o600 });
  return destination;
}
