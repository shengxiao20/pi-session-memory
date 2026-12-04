// Grade semantic requirements with a model using only this step's evidence.
// Input is frozen before the request; future revisions stay outside its scope.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { E2E_JUDGE_SYSTEM_PROMPT } from "../../../../prompts/e2e.ts";
import { parseJudge, type SavedArtifact, type StorageState, type ToolTrace } from "./checks.ts";
import { isHistorical, type Scenario, type ScenarioStep } from "../scenarios/scenario.ts";
import type { ConsultationObservation } from "../observation/consultation-observer.ts";
import type { ConversationTurn } from "../execution/steps.ts";
import type { MetricsCollector } from "../observation/metrics.ts";

export interface JudgeEvidence {
  fixtures: Scenario["fixtures"];
  consultation?: ConsultationObservation;
  dialogue: readonly ConversationTurn[];
  executions: ToolTrace[];
  priorArtifact?: SavedArtifact;
  savedArtifact?: SavedArtifact;
  storage: StorageState;
  finalAnswer: string;
}

export function buildJudgeInput(step: ScenarioStep, evidence: JudgeEvidence) {
  const current = evidence.dialogue.at(-1);
  assert(current?.stepId === step.id && current.question === step.prompt && current.answer === evidence.finalAnswer, "Judge dialogue must end at the evaluated exchange");
  return structuredClone({
    ...evidence, prompt: step.prompt, criteria: step.expectations.semantics,
    fixtures: isHistorical(step) ? evidence.fixtures.filter(fixture => evidence.dialogue.some(turn => turn.stepId === fixture.beforeStep)) : [],
    consultation: step.expectations.route === "consultation" ? evidence.consultation : undefined,
    executions: evidence.executions.filter(trace => trace.stepId === step.id),
  });
}

export async function judgeStep(runtime: ModelRuntime, identity: string, step: ScenarioStep, evidence: JudgeEvidence, output: string, timeoutMs: number, metrics: MetricsCollector) {
  const separator = identity.indexOf("/");
  const model = runtime.getModel(identity.slice(0, separator), identity.slice(separator + 1));
  if (!model) throw new Error(`Judge model unavailable: ${identity}`);
  const systemPrompt = E2E_JUDGE_SYSTEM_PROMPT;
  const input = buildJudgeInput(step, evidence);
  const response = await metrics.observeResponse("judge", model, () => runtime.completeSimple(model, { systemPrompt, messages: [{ role: "user", content: JSON.stringify(input), timestamp: Date.now() }] }, { reasoning: "low", maxTokens: 4096, signal: AbortSignal.timeout(timeoutMs) }));
  writeFileSync(join(output, "judge-response.json"), JSON.stringify({ response }, null, 2));
  if (response.stopReason !== "stop") throw new Error(`Judge did not complete: ${response.stopReason}; ${response.errorMessage ?? ""}`);
  const text = response.content.filter(part => part.type === "text").map(part => part.text).join("\n");
  return { criteria: parseJudge(text, step.expectations.semantics.map(criterion => criterion.id)) };
}
