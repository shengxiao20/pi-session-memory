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
