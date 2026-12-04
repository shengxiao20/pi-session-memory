// Render saved usage for each role, keeping currencies and partial data separate.
import { summarizeUsage, type StepMetrics, type UsageRequest, type UsageRole, type UsageTotals } from "../observation/metrics.ts";
import { escapeHtml } from "./report-html.ts";

const roles: { role: UsageRole; label: string }[] = [
  { role: "agent", label: "Main Agent" },
  { role: "consultation", label: "Consultation participants" },
  { role: "judge", label: "Judge" },
];
const count = (value: number): string => value.toLocaleString("en-US");
const money = (value: number): string => value.toLocaleString("en-US", { minimumFractionDigits: 6, maximumFractionDigits: 12 });
function cost(totals: UsageTotals): string {
  const amounts = (["USD", "CNY"] as const).filter(currency => totals.pricedRequests[currency] > 0).map(currency => `${currency} ${money(totals.estimatedCost[currency])}`);
  if (totals.unpricedRequests) amounts.push(`${count(totals.unpricedRequests)} unpriced`);
  if (totals.missingUsage) amounts.push(`${count(totals.missingUsage)} usage unavailable`);
  return amounts.length ? amounts.join("<br>") : "—";
}
function row(label: string, totals: UsageTotals): string {
  return `<tr><td data-label="Role">${escapeHtml(label)}</td><td data-label="Model requests">${count(totals.requests)}</td><td data-label="Token breakdown">Input ${count(totals.input)}<br>Output ${count(totals.output)}<br>Cache read ${count(totals.cacheRead)}<br>Cache write ${count(totals.cacheWrite)}</td><td data-label="Total tokens">${count(totals.totalTokens)}</td><td data-label="Estimated cost">${cost(totals)}</td></tr>`;
}
function table(requests: UsageRequest[], incomplete: boolean): string {
  const total = summarizeUsage(requests);
  const warning = incomplete || total.failedRequests || total.pendingRequests || total.missingUsage;
  const visibleRoles = roles.filter(({ role }) => role !== "judge" || requests.some(request => request.role === role));
  return `${warning ? `<p class="metrics-warning">Metrics are incomplete or partial · ${count(total.pendingRequests)} pending requests · ${count(total.failedRequests)} failed requests · ${count(total.missingUsage)} requests without usage. Failed or interrupted requests can have unreported consumption.</p>` : ""}<div class="table-scroll"><table class="metrics-table"><thead><tr><th>Role</th><th>Model requests</th><th>Token breakdown</th><th>Total tokens</th><th>Estimated cost</th></tr></thead><tbody>${visibleRoles.map(({ role, label }) => row(label, summarizeUsage(requests.filter(request => request.role === role)))).join("")}${row("Total", total)}</tbody></table></div><p class="muted">SDK-recorded usage across all model rounds. Total tokens use the SDK totalTokens field. Token categories use the SDK-reported input, output, cache-read, and cache-write fields. Thinking tokens are included in output. Costs use saved per-request estimates from the project price table, with currencies kept separate. Actual bills can differ.</p>`;
}
export function renderStepMetrics(metrics?: StepMetrics): string {
  if (!metrics) return '<section class="model-metrics"><h4>Model usage</h4><p class="empty">Usage records are unavailable for this step.</p></section>';
  return `<section class="model-metrics"><div class="section-heading"><h4>Model usage</h4><span>${metrics.complete ? "Step complete" : "Step incomplete"}</span></div>${table(metrics.requests, !metrics.complete)}<details class="metrics-records"><summary>Raw SDK usage and per-request estimates · ${count(metrics.requests.length)} requests</summary><pre class="evidence">${escapeHtml(JSON.stringify(metrics, null, 2))}</pre></details></section>`;
}
function totals(steps: { metrics?: StepMetrics }[], id: string, title: string): string {
  const recorded = steps.flatMap(step => step.metrics ? [step.metrics] : []);
  const missing = steps.length - recorded.length;
  return `<section class="report-metrics"${id ? ` id="${escapeHtml(id)}"` : ""}><div class="section-heading"><h2>${escapeHtml(title)}</h2><span>${count(recorded.length)} / ${count(steps.length)} steps with records</span></div>${recorded.length ? `${missing ? `<p class="metrics-warning">${count(missing)} steps have unavailable usage records. Totals cover recorded steps only.</p>` : ""}${table(recorded.flatMap(metrics => metrics.requests), missing > 0 || recorded.some(metrics => !metrics.complete))}` : '<p class="empty">Usage records are unavailable for these steps.</p>'}</section>`;
}
export function renderScenarioMetrics(steps: { metrics?: StepMetrics }[]): string { return totals(steps, "", "Run model usage"); }
export function renderReportMetrics(steps: { metrics?: StepMetrics }[]): string { return totals(steps, "report-metrics", "Report model usage"); }
