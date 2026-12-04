import type { HistoryFixture, Scenario, ScenarioStep } from "../src/scenarios/scenario.ts";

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

const forbidden = ["write_okf", "finish_memory_recall", "inspect_memory_knowledge", "read_memory_knowledge", "configure_memory", "setup_memory", "backfill_memory", "clean_memory_tool_turns", "get_memory_stats", "cancel_session_consultation"];
const initialSemantics = [
  { id: "final-decision", requirement: "The saved conclusion identifies 7 days as the final Atlas audit retention period." },
  { id: "superseded-proposal", requirement: "The conclusion distinguishes the provisional 14 days from the final 7 days." },
  { id: "reasons", requirement: "The conclusion includes both the limited storage budget and troubleshooting needs restricted to the most recent week." },
  { id: "evidence-fidelity", requirement: "The conclusion and citations reflect the retrieved history or private historical answers, preserve uncertainty, and add no unsupported substantive claims." },
];
const revisionSemantics = [
  { id: "latest-decision", requirement: "The appended conclusion identifies 10 days as the latest final period, superseding the earlier final 7 days." },
  { id: "changed-reasons", requirement: "The new conclusion records the increased storage budget and the most recent ten days needed for incident investigations." },
  { id: "prior-record-retained", requirement: "The complete updated document retains the original 7-day decision, the provisional 14-day history, and original evidence, then appends the revision." },
  { id: "new-history-evidence", requirement: "The revision uses the newly retrieved historical evidence or private answers from the revision session, cites the new source IDs, and makes no unsupported deployment or verification claim." },
];

function reuseStep(id: "reuse" | "read-update"): ScenarioStep {
  return {
    id,
    prompt: 'Look back at the saved "Atlas audit retention decisions" OKF document. Use its injected relative_path with the native read tool. Return the complete current saved text, including frontmatter, without retrieving history or changing files.',
    expectations: {
      route: "knowledge", operation: "reuse", primaryEntity: "Atlas audit retention",
      requiredTools: ["read"], order: ["read"],
      forbiddenTools: [...forbidden, "write", "edit", "bash", "recall_memory", "fetch_session", "review_jev_filtered", "finish_session_consultation", "follow_up_session"],
      semantics: [{ id: "exact-knowledge-reuse", requirement: "The answer reproduces the exact saved document available through this step, preserving its decisions, evidence, metadata, and uncertainty without adding prose or claiming a new save." }],
    },
  };
}

function historicalWorkflow(mode: "normal" | "discussion"): Scenario {
  const discussion = mode === "discussion";
  const routeForbidden = [
    ...forbidden,
    ...(discussion ? ["fetch_session", "review_jev_filtered"] : ["finish_session_consultation", "follow_up_session"]),
  ];
  const privateQuestion = discussion ? " Privately ask the provisional-proposal participant whether its recommendation was final. Compare the private answers before you write, and keep each participant's answer private from other participants." : "";
  const review: ScenarioStep = {
    id: "review",
    prompt: 'Look back at our earlier conversations about Atlas audit retention. What retention period did we finally choose, and why? Create an OKF document titled "Atlas audit retention decisions" in the user-selected knowledge root. Follow the OKF spec in the prompts, use native file tools, validate the saved files, and return the complete saved document.' + privateQuestion,
    expectations: {
      route: discussion ? "consultation" : "transcript", operation: "create", primaryEntity: "Atlas audit retention",
      ...(discussion ? { followUpFixture: "proposal" } : {}),
      requiredTools: ["recall_memory", ...(discussion ? ["follow_up_session", "finish_session_consultation"] : []), "write", "validate_okf"],
      order: ["recall_memory", ...(discussion ? ["follow_up_session", "finish_session_consultation"] : []), "write", "validate_okf"],
      forbiddenTools: routeForbidden,
      semantics: initialSemantics,
    },
  };
  const update: ScenarioStep = {
    id: "update",
    prompt: 'Append new historical evidence to the original "Atlas audit retention decisions" OKF document. Read the exact existing file first, then review the newly available conversations and record the latest decision and its reasons. Preserve the existing meeting_id, path, earlier body, and evidence. Reuse the existing directory titles and descriptions exactly. Write with native Pi file tools, run validate_okf, and return the complete updated document.' + (discussion ? " Privately ask the latest-decision participant whether its new period replaces the previous final decision. Compare all private answers before writing. Keep each participant's answer private from other participants." : ""),
    expectations: {
      ...review.expectations, operation: "append", order: ["read", "recall_memory", ...(discussion ? ["follow_up_session", "finish_session_consultation"] : []), "write", "validate_okf"],
      requiredTools: ["read", ...review.expectations.requiredTools], forbiddenTools: routeForbidden,
      ...(discussion ? { followUpFixture: "revision" } : {}), semantics: revisionSemantics,
    },
  };
  return {
    id: `${mode}-workflow`, recallMode: mode,
    description: `Use ${mode} recall to save historical decisions, reuse the saved OKF, append a later historical revision, and read the updated document in one real Pi session.`,
    fixtures, steps: [review, reuseStep("reuse"), update, reuseStep("read-update")],
  };
}

export const normalWorkflow = historicalWorkflow("normal");
export const discussionWorkflow = historicalWorkflow("discussion");
