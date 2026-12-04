import type { HistoryFixture, Scenario, ScenarioStep } from "../src/scenarios/scenario.ts";
import { HISTORICAL_REVIEW_REQUEST, HISTORICAL_APPEND_REQUEST, SAVED_KNOWLEDGE_REUSE_REQUEST, HISTORY_SCENARIO_CRITERIA, PRIVATE_PROPOSAL_QUESTION, PRIVATE_REVISION_QUESTION, PRIVATE_CLARIFICATION_CRITERION } from "../../../prompts/evaluation.ts";

const fixtures: readonly HistoryFixture[] = [{
  id: "proposal", cwdName: "atlas-planning", timestamp: "2026-01-05T10:00:00Z", beforeStep: "review",
  turns: [
    { user: "For Atlas audit retention, can we start with 14 days pending a storage review?", assistant: "Atlas audit retention is provisionally 14 days. The storage budget still needs review." },
    { user: "Is the Atlas audit retention proposal final?", assistant: "The 14-day Atlas audit retention proposal is provisional, not an approved final decision." },
    { user: "What must we check before approving Atlas audit retention?", assistant: "Check storage capacity and the history needed for troubleshooting before choosing the final period." },
    { user: "For Atlas audit retention, troubleshooting currently uses the most recent week. Does that settle the proposal?", assistant: "Recent-week troubleshooting informs the review. The proposed 14 days remains provisional until storage is reviewed." },
    { user: "Should Atlas audit retention be documented as implemented?", assistant: "We have only a proposal. There is no implementation evidence or completed storage review in this conversation." },
    { user: "Summarize this Atlas audit retention planning session.", assistant: "We proposed 14 days provisionally. Storage review is pending; troubleshooting currently needs the most recent week. This session makes no final retention decision." },
  ],
}, {
  id: "decision", cwdName: "atlas-storage-review", timestamp: "2026-01-06T10:00:00Z", beforeStep: "review",
  turns: [
    { user: "We finalized Atlas audit retention at 7 days after reviewing storage. This replaces the provisional 14 days.", assistant: "Confirmed: the final Atlas audit retention decision is 7 days. The provisional 14 days is superseded." },
    { user: "Why did we choose 7 days for Atlas audit retention?", assistant: "The storage budget is limited, and troubleshooting requires only the most recent week." },
    { user: "Does the earlier Atlas audit retention planning recommendation still apply?", assistant: "The provisional 14-day recommendation was replaced by the final 7-day decision after storage review." },
    { user: "What troubleshooting window supports Atlas audit retention?", assistant: "Troubleshooting uses the most recent seven days, so the chosen retention period covers that window." },
    { user: "Has this Atlas audit retention decision been independently verified in production?", assistant: "This conversation records the decision and its reasons. It supplies no independent production verification." },
    { user: "Summarize the final Atlas audit retention decision for our notes.", assistant: "Use 7 days because storage is limited and troubleshooting needs the most recent week. Preserve the earlier 14-day proposal as superseded history." },
  ],
}, {
  id: "revision", cwdName: "atlas-budget-revision", timestamp: "2026-01-07T10:00:00Z", beforeStep: "update",
  turns: [
    { user: "Atlas audit retention is now finalized at 10 days. This replaces the earlier final 7 days after a storage budget increase.", assistant: "Confirmed: the new final Atlas audit retention decision is 10 days, superseding the previous final 7 days." },
    { user: "What changed for Atlas audit retention?", assistant: "The storage budget increased, and incident investigations now require the most recent ten days." },
    { user: "Is the revised Atlas audit retention period just another proposal?", assistant: "The revised 10-day period is the final decision in this session, not a provisional proposal." },
    { user: "What should happen to the earlier Atlas audit retention decisions?", assistant: "Retain the earlier final 7-day decision as superseded history. The original 14-day proposal remains provisional history superseded by that earlier decision." },
    { user: "Does this Atlas audit retention revision prove deployment happened?", assistant: "It records a changed decision, not evidence of deployment or independent production verification." },
    { user: "Summarize the latest Atlas audit retention decision and reasons.", assistant: "Use 10 days following the storage budget increase and the new ten-day incident investigation window. This supersedes the prior final 7 days." },
  ],
}];

function reuseStep(id: "reuse" | "read-update"): ScenarioStep {
  return { id, prompt: SAVED_KNOWLEDGE_REUSE_REQUEST,
    permissions: { knowledge: "read", history: false },
    expectations: { route: "knowledge", operation: "reuse" } };
}
function historicalWorkflow(mode: "normal" | "discussion"): Scenario {
  const discussion = mode === "discussion";
  const review: ScenarioStep = {
    id: "review",
    prompt: HISTORICAL_REVIEW_REQUEST + (discussion ? PRIVATE_PROPOSAL_QUESTION : ""),
    permissions: { knowledge: "write", history: true },
    expectations: { route: discussion ? "consultation" : "transcript", operation: "create" },
  };
  const update: ScenarioStep = {
    id: "update",
    prompt: HISTORICAL_APPEND_REQUEST + (discussion ? PRIVATE_REVISION_QUESTION : ""),
    permissions: { knowledge: "write", history: true },
    expectations: { route: discussion ? "consultation" : "transcript", operation: "append" },
  };
  return {
    id: `${mode}-workflow`, recallMode: mode,
    description: `Save, reuse, revise, and read historical decisions in one ${mode} recall scenario.`,
    fixtures, criteria: [...HISTORY_SCENARIO_CRITERIA, ...(discussion ? [PRIVATE_CLARIFICATION_CRITERION] : [])],
    steps: [review, reuseStep("reuse"), update, reuseStep("read-update")],
  };
}

export const normalWorkflow = historicalWorkflow("normal");
export const discussionWorkflow = historicalWorkflow("discussion");
