// Assemble the offline HTML report from validated run data and escaped evidence.
// The template owns presentation; this module supplies its rendered sections.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadReportRun, type ReportRule, type ReportScenario, type ReportStatus, type ReportStep } from "./report-data.ts";
import { checkEvidence, judgeEvidence, type EvidenceView } from "./report-evidence.ts";
import type { FileDifference } from "./report-diff.ts";
import { escapeHtml } from "./report-html.ts";
import { renderReportMetrics, renderScenarioMetrics, renderStepMetrics } from "./report-metrics.ts";
export { escapeHtml } from "./report-html.ts";

function badge(status: ReportStatus): string { return `<span class="badge ${status.toLowerCase()}">${status}</span>`; }
function textBlock(text: string, className = "evidence", id?: string): string { return `<pre class="${className}"${id ? ` id="${escapeHtml(id)}"` : ""}>${escapeHtml(text)}</pre>`; }
function fileDifferences(files: FileDifference[]): string {
  if (!files.length) return "";
  return `<details class="file-differences"><summary>Compare changed files · ${files.length}</summary>${files.map(file => `<section class="file-change"><h4>${file.section ? `${escapeHtml(file.section)} · ` : ""}${escapeHtml(file.path)}</h4><p class="muted">${file.change} · Before ${file.beforeBytes} bytes → after ${file.afterBytes} bytes</p><pre class="diff">${file.hunks.map(hunk => `<span class="diff-header">@@ -${hunk.beforeStart},${hunk.beforeCount} +${hunk.afterStart},${hunk.afterCount} @@</span>${hunk.lines.map(line => `<span class="diff-${line.kind}">${escapeHtml((line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " ") + line.text.replaceAll("\r", "\\r"))}</span>`).join("")}`).join("")}</pre></section>`).join("")}</details>`;
}

function evidenceContent(view: EvidenceView, step: ReportStep, anchor: string): string {
  const links: string[] = [];
  for (const callId of view.callIds ?? []) {
    const index = step.traces.findIndex(trace => trace.callId === callId);
    links.push(`<a href="#${anchor}-call-${index}">Call ${escapeHtml(callId)}</a>`);
  }
  if (view.dialogue) links.push(`<a href="#${anchor}-dialogue">Dialogue through this step</a>`);
  for (const path of new Set(view.filePaths)) {
    const index = step.storage?.after?.files.findIndex(file => file.path === path) ?? -1;
    links.push(index >= 0 ? `<a href="#${anchor}-file-${index}" title="${escapeHtml(path)}">${escapeHtml(view.fileLabels?.[path] ?? path)}</a>` : `<span>Captured file unavailable: ${escapeHtml(path)}</span>`);
  }
  return `<p class="evidence-summary">${escapeHtml(view.summary)}</p>${view.conflict ? `<p class="evidence-warning">${escapeHtml(view.conflict)}</p>` : ""}${view.facts?.length ? `<dl class="evidence-facts">${view.facts.map(fact => `<div><dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd></div>`).join("")}</dl>` : ""}${links.length ? `<ul class="evidence-links">${links.map(link => `<li>${link}</li>`).join("")}</ul>` : ""}${fileDifferences(view.differences ?? [])}${(view.details ?? []).map(detail => `<details class="evidence-detail"><summary>${escapeHtml(detail.title)}</summary>${textBlock(detail.text)}</details>`).join("")}`;
}

function ruleTable(rows: ReportRule[], step: ReportStep, anchor: string, judge = false): string {
  return `<div class="table-scroll${judge ? " judge-rules" : ""}"><table><thead><tr><th scope="col">Check rule</th><th scope="col">Result</th><th scope="col">Evidence</th></tr></thead><tbody>${rows.map(row => `<tr><td data-label="Check rule"><code>${escapeHtml(row.id)}</code><p class="rule">${escapeHtml(row.rule)}</p></td><td data-label="Result">${badge(row.status)}</td><td data-label="Evidence">${evidenceContent(judge ? judgeEvidence(row, step) : checkEvidence(row, step), step, anchor)}</td></tr>`).join("")}</tbody></table></div>`;
}

function capturedFiles(step: ReportStep, anchor: string): string {
  const files = step.storage?.after?.files;
  if (!files?.length) return "";
  return `<details class="captured-files"><summary>Captured knowledge files · ${files.length}</summary>${files.map((file, index) => `<details class="captured-file"><summary>${escapeHtml(file.path)} · ${Buffer.byteLength(file.content)} bytes</summary>${textBlock(file.content, "evidence", `${anchor}-file-${index}`)}</details>`).join("")}</details>`;
}

function historicalAgents(step: ReportStep): string {
  if (!step.consultation) return "";
  return `<details class="historical-agents"><summary>Real historical Agent sessions · ${step.consultation.agents.length}</summary>${step.consultation.agents.map(agent => `<section><h4>Historical participant · ${escapeHtml(agent.sessionId)}</h4><p class="muted">Model: ${escapeHtml(agent.model)} · ${agent.released ? "Released" : "Release pending"} · ${agent.turnIds.length} indexed turns</p>${agent.requests.map((request, index) => `<h4>Private exchange ${index + 1}</h4><div class="qa"><section class="question"><h4>Q · Private question</h4>${textBlock(request.question, "question-text")}</section><section class="answer"><h4>A · Historical Agent answer</h4>${request.answer === undefined ? '<p class="empty">The private answer is pending.</p>' : textBlock(request.answer, "answer-text")}</section></div>`).join("")}</section>`).join("")}<details><summary>Confirmed participants and execution observations</summary>${textBlock(JSON.stringify(step.consultation, null, 2))}</details></details>`;
}

function scenarioFindings(scenario: ReportScenario, index: number): string {
  if (scenario.assessmentScope !== "scenario") return '<p class="model-note">Archived step assessment · recorded verdicts are unchanged.</p>';
  const assessment = scenario.assessment;
  if (!assessment) return '<section class="step"><h3>Scenario assessment</h3><p class="empty">Assessment is unavailable. Review the retained trajectory and run error.</p></section>';
  const criteria = "criteria" in assessment ? assessment.criteria : [];
  const reference = (ref: string, snapshot: boolean): string => {
    const base = `scenario-${index}`;
    if (ref === "final") return `<a href="#${base}-final">Final snapshot</a>`;
    for (const [stepIndex, step] of scenario.steps.entries()) {
      const anchor = `${base}-step-${stepIndex}`;
      const callIndex = step.traces.findIndex(trace => ref === trace.callId || (snapshot && ref === `${trace.callId}:after`));
      if (callIndex >= 0) return `<a href="#${anchor}-call-${callIndex}${snapshot ? "-snapshot" : ""}">${escapeHtml(ref)}</a>`;
      for (const suffix of ["input", "answer", "before", "after"]) if (ref === `${step.id}:${suffix}`) return `<a href="#${anchor}-${suffix}">${escapeHtml(ref)}</a>`;
    }
    return `<span>${escapeHtml(ref)}</span>`;
  };
  const table = (rows: typeof assessment.checks, title: string): string => `<section class="check-group"><h3>${title}</h3><div class="table-scroll"><table><thead><tr><th>Scenario requirement</th><th>Result</th><th>Evidence</th></tr></thead><tbody>${rows.map(row => `<tr><td data-label="Scenario requirement"><code>${escapeHtml(row.id)}</code><p class="rule">${escapeHtml(scenario.requirements?.find(item => item.id === row.id)?.requirement ?? (scenario.assessmentVersion === 2 ? "Deterministic tool or completion check" : "Whole-trajectory behavior check"))}</p></td><td data-label="Result">${badge(row.status)}</td><td data-label="Evidence"><p class="evidence-summary">${escapeHtml(row.evidence)}</p><ul class="evidence-links">${[...row.eventRefs.map(ref => reference(ref, false)), ...row.snapshotRefs.map(ref => reference(ref, true))].map(link => `<li>${link}</li>`).join("")}</ul></td></tr>`).join("")}</tbody></table></div></section>`;
  const judgeSection = criteria.length
    ? `${table(criteria, "Whole-trajectory Judge")}<details class="review-answer"><summary>Judge raw response</summary>${textBlock(scenario.reviewAnswer ?? "No response recorded")}</details>`
    : "";
  const title = scenario.assessmentVersion === 2 ? "Deterministic checks" : "Scenario checks";
  return `<section class="step">${table(assessment.checks, title)}${judgeSection}${scenario.trajectory ? historicalAgents({ ...scenario.steps[0]!, consultation: scenario.trajectory.consultation }) : ""}<details class="captured-files"><summary>Final knowledge snapshot</summary>${textBlock(JSON.stringify(scenario.trajectory?.finalKnowledge, null, 2), "evidence", `scenario-${index}-final`)}</details></section>`;
}

function scenarioSection(scenario: ReportScenario, index: number): string {
  return `<section class="scenario" id="scenario-${index}">
    <header class="scenario-header"><div><p class="eyebrow">SCENARIO ${index + 1}</p><h2>${escapeHtml(scenario.id)}</h2><p>${escapeHtml(scenario.description)}</p></div>${badge(scenario.status)}</header>
    <dl class="run-info"><div><dt>Run</dt><dd>${escapeHtml(scenario.run)}</dd></div><div><dt>Agent</dt><dd>${escapeHtml(scenario.agent)}</dd></div>${scenario.assessmentVersion === 2 ? "" : `<div><dt>Judge</dt><dd>${escapeHtml(scenario.judge ?? "Unavailable")}</dd></div>`}<div><dt>Duration</dt><dd>${scenario.durationMs === undefined ? "Pending" : `${(scenario.durationMs / 1000).toFixed(1)} seconds`}</dd></div></dl>
    ${renderScenarioMetrics([...scenario.steps, ...(scenario.metrics ? [{ metrics: scenario.metrics }] : [])])}
    ${scenario.assessmentVersion !== 2 && scenario.judge && scenario.agent === scenario.judge ? '<p class="model-note">Agent and Judge use the same model. The Judge uses an independent context.</p>' : ""}
    ${scenario.error ? `<div class="error-panel"><h3>Run error</h3>${textBlock(scenario.error)}</div>` : ""}
    ${scenarioFindings(scenario, index)}
    ${scenario.steps.map((step, stepIndex) => `<article class="step" id="scenario-${index}-step-${stepIndex}">
      <h3><span class="step-number">${stepIndex + 1}</span>${scenario.assessmentScope === "scenario" ? "Exchange" : "Step"} · ${escapeHtml(step.id)} ${scenario.assessmentScope === "scenario" ? "" : badge(step.status)}</h3>
      ${step.sessionId ? `<p class="muted">Pi session: <code>${escapeHtml(step.sessionId)}</code></p>` : ""}
      ${step.error ? `<div class="error-panel"><h4>Exchange incomplete</h4>${textBlock(step.error)}</div>` : ""}
      <div class="qa"><section class="question"><h4>Q · ${step.submitted ? "User question" : "Planned question (awaiting submission)"}</h4>${textBlock(step.question, "question-text", `scenario-${index}-step-${stepIndex}-input`)}</section><section class="answer"><h4>A · Agent final answer</h4>${step.answer === undefined ? `<p class="empty">${step.error ? "No final answer was produced for this exchange." : "The final answer is pending. Review the run error and recorded tool calls."}</p>` : textBlock(step.answer, "answer-text", `scenario-${index}-step-${stepIndex}-answer`)}</section></div>
      ${renderStepMetrics(step.metrics)}
      ${scenario.assessmentScope === "scenario" ? "" : `<section class="check-group"><div class="section-heading"><h4>Deterministic checks</h4><span>${step.checks.filter(row => row.status === "PASS").length} / ${step.checks.length} passed</span></div>${ruleTable(step.checks, step, `scenario-${index}-step-${stepIndex}`)}</section>
      <section class="check-group"><div class="section-heading"><h4>Judge / review Agent checks</h4><span>${step.reviews.filter(row => row.status === "PASS").length} / ${step.reviews.length} passed</span></div>${ruleTable(step.reviews, step, `scenario-${index}-step-${stepIndex}`, true)}
      <details class="review-answer" open><summary>Judge / review Agent raw answer</summary>${step.reviewAnswer === undefined ? '<p class="empty">The review Agent answer is pending.</p>' : textBlock(step.reviewAnswer, "review-text")}</details></section>`}
      ${scenario.assessmentScope === "scenario" ? ["before", "after"].map(state => `<details class="captured-files"><summary>${escapeHtml(state)} exchange snapshot</summary>${step.storage?.[state as "before" | "after"] ? textBlock(JSON.stringify(step.storage[state as "before" | "after"], null, 2), "evidence", `scenario-${index}-step-${stepIndex}-${state}`) : '<p class="empty">Snapshot was not captured.</p>'}</details>`).join("") : ""}
      ${step.dialogue ? `<details class="step-dialogue"><summary>Conversation available through this step</summary>${textBlock(JSON.stringify(step.dialogue, null, 2), "evidence", `scenario-${index}-step-${stepIndex}-dialogue`)}</details>` : ""}
      ${historicalAgents(step)}${capturedFiles(step, `scenario-${index}-step-${stepIndex}`)}
      <details class="tool-traces"><summary>Actual tool calls · ${step.tracesRecorded ? step.traces.length : "Unavailable"}</summary>${step.traces.length === 0 ? `<p class="empty">${!step.tracesRecorded ? "Execution trace is unavailable in the retained step artifacts." : step.answer === undefined ? "Tool execution results are pending." : "This step completed without tool calls."}</p>` : ""}<ol>${step.traces.map((trace, traceIndex) => `<li><div class="tool-heading"><code>${escapeHtml(trace.name)}</code>${badge(trace.end === undefined ? "PENDING" : trace.isError === false ? "PASS" : "ERROR")}</div><p class="muted">Call ID: ${escapeHtml(trace.callId)}</p>${scenario.assessmentScope === "scenario" ? `<details><summary>Observed file effects</summary>${scenario.trajectory?.effects.some(effect => effect.callId === trace.callId) ? textBlock(JSON.stringify(scenario.trajectory.effects.find(effect => effect.callId === trace.callId), null, 2), "evidence", `scenario-${index}-step-${stepIndex}-call-${traceIndex}-snapshot`) : '<p class="empty">Effect observation was not captured.</p>'}</details>` : ""}<details><summary>Arguments and execution result</summary>${textBlock(JSON.stringify({ name: trace.name, callId: trace.callId, start: trace.start, end: trace.end, isError: trace.isError, args: trace.args, result: trace.restoredResult ?? trace.result }, null, 2), "evidence", `scenario-${index}-step-${stepIndex}-call-${traceIndex}`)}</details></li>`).join("")}</ol></details>
    </article>`).join("")}
  </section>`;
}

/** Render a fixed, versioned template. No model call or runtime-generated styling. */
export function renderHtmlReport(scenarios: ReportScenario[]): string {
  if (!scenarios.length) throw new Error("HTML report requires at least one scenario");
  const template = readFileSync(new URL("../../assets/report-template.html", import.meta.url), "utf8");
  const status = scenarios.some(scenario => scenario.status === "ERROR") ? "ERROR" : scenarios.some(scenario => scenario.status === "FAIL") ? "FAIL" : scenarios.some(scenario => scenario.status === "BLOCKED") ? "BLOCKED" : scenarios.every(scenario => scenario.status === "PASS") ? "PASS" : "PENDING";
  const replacements: Record<string, string> = {
    status: badge(status),
    counts: `<div><strong>${scenarios.length}</strong><span>Scenario</span></div><div><strong>${scenarios.reduce((sum, scenario) => sum + scenario.steps.length, 0)}</strong><span>Step</span></div><div><strong>${scenarios.filter(scenario => scenario.status === "PASS").length}</strong><span>Scenarios passed</span></div>`,
    navigation: '<li><a href="#report-metrics">Model usage totals</a></li>' + scenarios.map((scenario, index) => `<li><a href="#scenario-${index}">${escapeHtml(scenario.id)} ${badge(scenario.status)}</a><ul>${scenario.steps.map((step, stepIndex) => `<li><a href="#scenario-${index}-step-${stepIndex}">Step ${stepIndex + 1} · ${escapeHtml(step.id)} ${scenario.assessmentScope === "scenario" ? "" : badge(step.status)}</a></li>`).join("")}</ul></li>`).join(""),
    scenarios: renderReportMetrics(scenarios.flatMap(scenario => [...scenario.steps, ...(scenario.metrics ? [{ metrics: scenario.metrics }] : [])])) + scenarios.map(scenarioSection).join(""),
  };
  return template.replace(/\{\{([a-z]+)\}\}/g, (_match, key: string) => {
    if (!Object.hasOwn(replacements, key)) throw new Error(`Unknown report template field: ${key}`);
    return replacements[key]!;
  });
}

export function writeHtmlReport(directories: string[], destination = join(directories[0]!, "report.html")): string {
  const html = renderHtmlReport(directories.flatMap(loadReportRun));
  writeFileSync(destination, html, { mode: 0o600 });
  return destination;
}
