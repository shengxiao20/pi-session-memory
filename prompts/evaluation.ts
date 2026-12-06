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
  "call generate_okf_frontmatter for each concept header and " +
  "generate_okf_directory_index for each index. Use native file tools to " +
  "write the returned blocks, and validate the saved files. " +
  "Answer the question directly and cite the saved file path.";

export const HISTORICAL_APPEND_REQUEST =
  'Append new historical evidence to the original "Atlas audit retention ' +
  'decisions" OKF document. Read the exact existing file first, then review ' +
  "the newly available conversations and record the latest decision and " +
  "its reasons. Preserve the existing meeting_id, path, earlier body, " +
  "and evidence. Reuse the existing directory titles and descriptions " +
  "exactly. Regenerate each concept header with " +
  "generate_okf_frontmatter, omitting only generated from the preserved " +
  "metadata mapping. Regenerate changed indexes with " +
  "generate_okf_directory_index and preserve all other entries. Write with " +
  "native Pi file tools, run validate_okf, " +
  "and answer directly with the latest decision and the updated file path.";

export const CURRENT_CONTEXT_SAVE_REQUEST =
  "Save the complete Borealis rollout plan we have discussed in this " +
  "conversation as OKF now. Use our current conversation only, without " +
  "retrieving earlier conversations. Generate each concept header with " +
  "generate_okf_frontmatter and each index with " +
  "generate_okf_directory_index. Write them with native file tools. " +
  "Summarize the saved plan " +
  "and cite the saved file path.";

export const CURRENT_CONTEXT_CREATE_REQUEST =
  'Save this current-context plan as Meeting Minutes titled "Borealis ' +
  'rollout notes" under ' +
  "meetings/deployments/borealis/<meeting_id>/minutes.md. " +
  "Add a title and description for each directory segment: a 10% canary " +
  "for 30 minutes; Priya owns go/no-go; abort if the error rate exceeds 2%. " +
  "Use this current conversation only, without retrieving history. " +
  "Generate each concept header with generate_okf_frontmatter and each " +
  "index with generate_okf_directory_index. Write both with native file " +
  "tools. Summarize the saved plan and cite the saved " +
  "file path.";

export const CURRENT_CONTEXT_APPEND_REQUEST =
  'Append the revised plan we just confirmed to the original "Borealis ' +
  'rollout notes" OKF document now. Preserve its path, meeting_id, earlier ' +
  "content, and evidence. Use this current conversation only, without " +
  "retrieving historical conversations. Regenerate the updated header with " +
  "generate_okf_frontmatter after preserving its metadata except generated. " +
  "Regenerate changed indexes with generate_okf_directory_index. " +
  "Summarize the revision and cite " +
  "the updated file path.";
