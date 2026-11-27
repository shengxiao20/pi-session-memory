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
  return `<div class="table-scroll"><table><thead><tr><th scope="col">Check rule</th><th scope="col">Result</th><th scope="col">Evidence</th></tr></thead><tbody>${rows.map(row => `<tr><td><code>${escapeHtml(row.id)}</code><p class="rule">${escapeHtml(row.rule)}</p></td><td>${badge(row.status)}</td><td><details><summary>View evidence</summary>${textBlock(row.evidence)}</details></td></tr>`).join("")}</tbody></table></div>`;
}

function scenarioSection(scenario: ReportScenario, index: number): string {
  return `<section class="scenario" id="scenario-${index}">
    <header class="scenario-header"><div><p class="eyebrow">SCENARIO ${index + 1}</p><h2>${escapeHtml(scenario.id)}</h2><p>${escapeHtml(scenario.description)}</p></div>${badge(scenario.status)}</header>
    <dl class="run-info"><div><dt>Run</dt><dd>${escapeHtml(scenario.run)}</dd></div><div><dt>Agent</dt><dd>${escapeHtml(scenario.agent)}</dd></div><div><dt>Judge</dt><dd>${escapeHtml(scenario.judge)}</dd></div><div><dt>Duration</dt><dd>${scenario.durationMs === undefined ? "Pending" : `${(scenario.durationMs / 1000).toFixed(1)} seconds`}</dd></div></dl>
    ${scenario.agent === scenario.judge ? '<p class="model-note">Agent and Judge use the same model. The Judge uses an independent context.</p>' : ""}
    ${scenario.error ? `<div class="error-panel"><h3>Run error</h3>${textBlock(scenario.error)}</div>` : ""}
    ${scenario.steps.map((step, stepIndex) => `<article class="step" id="scenario-${index}-step-${stepIndex}">
      <h3><span class="step-number">${stepIndex + 1}</span>Step · ${escapeHtml(step.id)} ${badge(step.status)}</h3>
      ${step.sessionId ? `<p class="muted">Pi session: <code>${escapeHtml(step.sessionId)}</code></p>` : ""}
      <div class="qa"><section class="question"><h4>Q · ${step.submitted ? "User question" : "Planned question (awaiting submission)"}</h4>${textBlock(step.question, "question-text")}</section><section class="answer"><h4>A · Agent final answer</h4>${step.answer === undefined ? '<p class="empty">The final answer is pending. Review the run error and recorded tool calls.</p>' : textBlock(step.answer, "answer-text")}</section></div>
      <section class="check-group"><div class="section-heading"><h4>Deterministic checks</h4><span>${step.checks.filter(row => row.status === "PASS").length} / ${step.checks.length} passed</span></div>${ruleTable(step.checks)}</section>
      <section class="check-group"><div class="section-heading"><h4>Judge / review Agent checks</h4><span>${step.reviews.filter(row => row.status === "PASS").length} / ${step.reviews.length} passed</span></div>${ruleTable(step.reviews)}
      <details class="review-answer" open><summary>Judge / review Agent raw answer</summary>${step.reviewAnswer === undefined ? '<p class="empty">The review Agent answer is pending.</p>' : textBlock(step.reviewAnswer, "review-text")}</details></section>
      ${step.dialogue ? `<details class="step-dialogue"><summary>Conversation available through this step</summary>${textBlock(JSON.stringify(step.dialogue, null, 2))}</details>` : ""}
      <details class="tool-traces"><summary>Actual tool calls · ${step.traces.length}</summary>${step.traces.length === 0 ? `<p class="empty">${step.answer === undefined ? "Tool execution results are pending." : "This step completed without tool calls."}</p>` : ""}<ol>${step.traces.map(trace => `<li><div class="tool-heading"><code>${escapeHtml(trace.name)}</code>${badge(trace.end === undefined ? "PENDING" : trace.isError === false ? "PASS" : "ERROR")}</div><p class="muted">Call ID: ${escapeHtml(trace.callId)}</p><details><summary>Arguments and execution result</summary>${textBlock(JSON.stringify({ args: trace.args, result: trace.restoredResult ?? trace.result }, null, 2))}</details></li>`).join("")}</ol></details>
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
    counts: `<div><strong>${scenarios.length}</strong><span>Scenario</span></div><div><strong>${scenarios.reduce((sum, scenario) => sum + scenario.steps.length, 0)}</strong><span>Step</span></div><div><strong>${scenarios.filter(scenario => scenario.status === "PASS").length}</strong><span>Scenarios passed</span></div>`,
    navigation: scenarios.map((scenario, index) => `<li><a href="#scenario-${index}">${escapeHtml(scenario.id)} ${badge(scenario.status)}</a><ul>${scenario.steps.map((step, stepIndex) => `<li><a href="#scenario-${index}-step-${stepIndex}">Step ${stepIndex + 1} · ${escapeHtml(step.id)} ${badge(step.status)}</a></li>`).join("")}</ul></li>`).join(""),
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
