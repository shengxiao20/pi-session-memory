// One immutable model assessment receives the entire observed scenario.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { SCENARIO_JUDGE_SYSTEM_PROMPT } from "../../../../prompts/e2e.ts";
import type { Scenario } from "../scenarios/scenario.ts";
import type { MetricsCollector } from "../observation/metrics.ts";
import { assertTrajectoryIdentity, trajectoryRefs, snapshotRefs, type ScenarioTrajectory, type ScenarioFinding } from "./trajectory.ts";

export function buildScenarioJudgeInput(scenario: Scenario, trajectory: ScenarioTrajectory) {
  assertTrajectoryIdentity(scenario, trajectory);
  return structuredClone({ scenario, trajectory, eventRefs: [...trajectoryRefs(trajectory)], snapshotRefs: [...snapshotRefs(trajectory)] });
}
export function parseScenarioJudge(text: string, scenario: Scenario, trajectory: ScenarioTrajectory): ScenarioFinding[] {
  const result = JSON.parse(text) as { criteria: ScenarioFinding[] };
  assert.deepEqual(Object.keys(result), ["criteria"]);
  assert(Array.isArray(result.criteria));
  assert.deepEqual(result.criteria.map(item => item.id).sort(), scenario.criteria.map(item => item.id).sort(), "Judge must assess each scenario criterion exactly once");
  const events = trajectoryRefs(trajectory), snapshots = snapshotRefs(trajectory);
  for (const item of result.criteria) {
    assert.deepEqual(Object.keys(item).sort(), ["id", "status", "evidence", "eventRefs", "snapshotRefs"].sort());
    assert(["PASS", "FAIL", "BLOCKED"].includes(item.status));
    assert(typeof item.evidence === "string" && item.evidence.trim());
    assert(Array.isArray(item.eventRefs) && item.eventRefs.every(ref => events.has(ref)), "Judge cited an unknown event");
    assert(Array.isArray(item.snapshotRefs) && item.snapshotRefs.every(ref => snapshots.has(ref)), "Judge cited an unknown snapshot");
  }
  return result.criteria;
}
export async function judgeScenario(runtime: ModelRuntime, identity: string, scenario: Scenario, trajectory: ScenarioTrajectory, output: string, timeoutMs: number, metrics: MetricsCollector) {
  const separator = identity.indexOf("/");
  const model = runtime.getModel(identity.slice(0, separator), identity.slice(separator + 1));
  if (!model) throw new Error(`Judge model unavailable: ${identity}`);
  const input = buildScenarioJudgeInput(scenario, trajectory);
  writeFileSync(join(output, "judge-input.json"), JSON.stringify(input, null, 2));
  const response = await metrics.observeResponse("judge", model, () => runtime.completeSimple(model, { systemPrompt: SCENARIO_JUDGE_SYSTEM_PROMPT, messages: [{ role: "user", content: JSON.stringify(input), timestamp: Date.now() }] }, { reasoning: "low", maxTokens: 8192, signal: AbortSignal.timeout(timeoutMs) }));
  writeFileSync(join(output, "judge-response.json"), JSON.stringify({ response }, null, 2));
  if (response.stopReason !== "stop") throw new Error(`Judge did not complete: ${response.stopReason}; ${response.errorMessage ?? ""}`);
  return parseScenarioJudge(response.content.filter(part => part.type === "text").map(part => part.text).join("\n"), scenario, trajectory);
}
