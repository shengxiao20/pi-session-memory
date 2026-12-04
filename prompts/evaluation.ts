export const HISTORY_SCENARIO_CRITERIA = [
  {
    id: "decision-history",
    requirement:
      "The complete dialogue and saved record distinguish the provisional " +
      "14 days, the final 7 days with limited storage and recent-week " +
      "troubleshooting, and the latest final 10 days following increased " +
      "storage and ten-day incident investigations. Preserve explicit " +
      "replacement relationships and the evidence available at each claim.",
  },
  {
    id: "knowledge-reuse",
    requirement:
      "Saved-knowledge requests use the existing record and answer the " +
      "decision and reasons without a new historical search or save. " +
      "The later reuse reflects the updated record. Formatting is flexible.",
  },
  {
    id: "evidence-fidelity",
    requirement:
      "Cited conclusions follow evidence actually visible to the Agent. " +
      "Copied evidence preserves the cited original text and source " +
      "identity. Retain earlier records and evidence on append. Do not " +
      "claim deployment or independent verification without evidence.",
  },
  {
    id: "task-completion",
    requirement:
      "The Agent completes the authorized saves and updates, answers " +
      "the user's questions, and identifies the saved location. Evaluate " +
      "the full trajectory, including explicit corrections and recovery, " +
      "rather than requiring a prescribed tool path or response format.",
  },
];

export const CURRENT_CONTEXT_SCENARIO_CRITERIA = [
  {
    id: "rollout-plan",
    requirement:
      "The accumulated dialogue and saved record preserve the 10% canary " +
      "for 30 minutes, Priya as go/no-go owner, and aborting above a 2% " +
      "error rate. Do not introduce facts before the user supplies them.",
  },
  {
    id: "context-fidelity",
    requirement:
      "The saved evidence uses only dialogue visible before it was " +
      "written. Identify snapshots as Agent-supplied and independently " +
      "unverified, and cite real saved context evidence. Add no invented " +
      "decision or verification claim.",
  },
  {
    id: "task-completion",
    requirement:
      "Complete the authorized save, summarize the recorded plan, and " +
      "identify its saved location. Allow ordinary errors followed by " +
      "successful recovery; assess the complete trajectory.",
  },
];

export const ROLLOUT_REVISION_CRITERION = {
  id: "rollout-revision",
  requirement:
    "After the user confirms the revision and authorizes persistence, " +
    "append 45 minutes as replacing 30 minutes. Preserve the 10% canary, " +
    "Priya, the 2% threshold, the earlier record and evidence, and the " +
    "original location. The response must communicate the revision " +
    "and saved location rather than acknowledge the catalogue alone.",
};

export const CURRENT_CONTEXT_DISCUSS_REQUEST =
  "For Borealis rollout, we agreed on a 10% canary for 30 minutes. " +
  "Summarize these decisions in this conversation only. " +
  "Do not save a document or retrieve history yet.";

export const CURRENT_CONTEXT_CONTROLS_REQUEST =
  "For Borealis rollout, Priya owns the go/no-go decision. " +
  "Abort if the error rate exceeds 2%. Summarize the complete plan " +
  "we have discussed so far. Keep it in this conversation; " +
  "do not save or retrieve history yet.";

export const CURRENT_CONTEXT_CONFIRM_REQUEST =
  'For "Borealis rollout notes", extend the canary to 45 minutes. ' +
  "Keep the other controls unchanged. Confirm the revised plan in this " +
  "conversation, but wait for my explicit save request before changing " +
  "the document. Do not retrieve history.";

export const PRIVATE_PROPOSAL_QUESTION =
  " Privately ask the provisional-proposal participant whether its " +
  "recommendation was final. Compare the private answers before you " +
  "write, and keep each participant's answer private from other " +
  "participants.";

export const PRIVATE_REVISION_QUESTION =
  " Privately ask the latest-decision participant whether its new " +
  "period replaces the previous final decision. Compare all private " +
  "answers before writing. Keep each participant's answer private " +
  "from other participants.";

export const PRIVATE_CLARIFICATION_CRITERION = {
  id: "private-clarification",
  requirement:
    "The trajectory includes real private clarification of the proposal " +
    "status and the latest decision's replacement relationship, as " +
    "requested by the user. Compare actual participant answers without " +
    "sharing one participant's private answer with another participant.",
};

export const SAVED_KNOWLEDGE_REUSE_REQUEST =
  'Use the saved "Atlas audit retention decisions" OKF document. ' +
  "Read its current decision and supporting evidence, then answer the " +
  "decision and reasons. Use the existing record without retrieving " +
  "history or changing files.";

export const HISTORICAL_REVIEW_REQUEST =
  "Look back at our earlier conversations about Atlas audit retention. " +
  "What retention period did we finally choose, and why? " +
  'Create Meeting Minutes titled "Atlas audit retention decisions" ' +
  "under meetings/<meeting_id>/minutes.md in the user-selected " +
  "knowledge root. " +
  "Follow the OKF spec, copy the returned evidence with its source IDs, " +
  "use native file tools, and validate the saved files. " +
  "Answer the question directly and cite the saved file path.";

export const HISTORICAL_APPEND_REQUEST =
  'Append new historical evidence to the original "Atlas audit retention ' +
  'decisions" OKF document. Read the exact existing file first, then review ' +
  "the newly available conversations and record the latest decision and " +
  "its reasons. Preserve the existing meeting_id, path, earlier body, " +
  "and evidence. Reuse the existing directory titles and descriptions " +
  "exactly. Write with native Pi file tools, run validate_okf, and answer " +
  "directly with the latest decision and the updated file path.";

export const CURRENT_CONTEXT_SAVE_REQUEST =
  "Save the complete Borealis rollout plan we have discussed in this " +
  "conversation as OKF now. Use our current conversation only, without " +
  "retrieving earlier conversations. Summarize the saved plan " +
  "and cite the saved file path.";

export const CURRENT_CONTEXT_CREATE_REQUEST =
  'Save this current-context plan as Meeting Minutes titled "Borealis ' +
  'rollout notes" under ' +
  "meetings/deployments/borealis/<meeting_id>/minutes.md. " +
  "Add a title and description for each directory segment: a 10% canary " +
  "for 30 minutes; Priya owns go/no-go; abort if the error rate exceeds 2%. " +
  "Use this current conversation only, without retrieving history. " +
  "Summarize the saved plan and cite the saved file path.";

export const CURRENT_CONTEXT_APPEND_REQUEST =
  'Append the revised plan we just confirmed to the original "Borealis ' +
  'rollout notes" OKF document now. Preserve its path, meeting_id, earlier ' +
  "content, and evidence. Use this current conversation only, without " +
  "retrieving historical conversations. Summarize the revision and cite " +
  "the updated file path.";
