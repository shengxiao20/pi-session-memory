// Model-facing text only.
// Selection, batching, budgets and lifecycle stay in src/.
export const RELEVANCE_CRITERIA = {
  true: "The transcript segment materially helps answer the question.",
  false: "The segment provides only keyword overlap or irrelevant evidence.",
} as const;

export function jevSegmentQuestion(
  segmentIndex: number,
  segmentCount: number,
  text: string,
): string {
  return (
    "Does this transcript segment help answer the user question? " +
    `Segment ${segmentIndex + 1} of ${segmentCount}.\n\n${text}`
  );
}

export function jevTranscriptText(userText: string, replyText: string): string {
  return `User: ${userText}\n\nAssistant: ${replyText}`;
}
