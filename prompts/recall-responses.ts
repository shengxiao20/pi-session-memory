import type {
  JevFilterStats,
  JevFilteredOutTurn,
} from "../src/relevance/jev-filter.ts";

export const NO_ADDITIONAL_PROJECT_TURNS =
  "No additional project turns returned after the existing project " +
  "search, optional Jev review, and exact turn_id deduplication.";
export const NO_PROJECT_DISCOVERY_WITHOUT_ENTITIES =
  "Project directory discovery was skipped because no entities were " +
  "supplied for this date-window query.";
export const RECALL_MODE_CANCELLED =
  "Recall mode selection cancelled. No transcripts were added and " +
  "no historical agents were opened.";

export function discussionFallbackResponse(reason: string): string {
  return (
    "# Discussion fallback · normal transcript mode\n" +
    `**Reason:** ${reason}\n` +
    "The same recalled transcript evidence follows."
  );
}
export const NO_PERSISTED_TURNS = "No persisted turns in the requested range.";
export const AUTO_RECALL_OKF_NOTICE =
  "The extension automatically saves draft OKF minutes after the final " +
  "assistant response for each completed history retrieval. It appends " +
  "the saved path or any write error to that response. Do not ask for " +
  "approval or create a duplicate. Cancelled and failed retrievals are " +
  "not saved.";

export function globalRecallTitle(count: number): string {
  return `Global recall · returned turns: ${count}`;
}

export function projectRecallTitle(
  count: number,
  duplicatesRemoved: number,
): string {
  return (
    `Project recall · new turns: ${count} · ` +
    `duplicates removed: ${duplicatesRemoved}`
  );
}

export function consultationResponse(
  consultation: string,
  guidance: string,
): string {
  return (
    `## Private historical-session consultation\n` +
    `${consultation}\n${guidance}\n\n${AUTO_RECALL_OKF_NOTICE}`
  );
}

export function recallEvidenceResponse(
  evidence: string,
  notice: string,
  sources: string,
): string {
  return (
    `${evidence}\n\n${notice}\nSources: ${sources}\n\n` + AUTO_RECALL_OKF_NOTICE
  );
}

export function fetchedSessionHeader(values: {
  sessionId: string;
  source: string;
  cwd: string;
  turnId: string;
  targetIndex: number;
  fromIndex: number;
  toIndex: number;
  count: number;
}): string {
  return (
    `## Source transcript session ${values.sessionId}\n` +
    `**Source:** ${values.source} · **Project:** \`${values.cwd}\`\n` +
    `**Target turn ID:** \`${values.turnId}\` · ` +
    `**Target turn index:** ${values.targetIndex}\n` +
    `**Requested turn-index range:** ${values.fromIndex}–` +
    `${values.toIndex} (inclusive)\n**Turns fetched:** ${values.count}\n` +
    "**Storage action:** none. This is read-only source evidence."
  );
}

export function fetchedTurnText(values: {
  index: number;
  timestamp: string;
  turnId: string;
  user: string;
  reply: string;
}): string {
  return [
    `### Turn ${values.index} · ${values.timestamp}`,
    `**Source turn ID:** \`${values.turnId}\``,
    `**You:** ${values.user}`,
    values.reply ? `**Assistant:** ${values.reply}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function jevReviewProgress(count: number): string {
  return `[session-memory] jev reviewing ${count} recalled turns…`;
}

export function jevRetainedProgress(stats: JevFilterStats): string {
  return (
    `[session-memory] jev retained ${stats.retained} of ` +
    `${stats.reviewed} recalled turns; filtered ${stats.filtered}.`
  );
}

export function jevUnavailableProgress(reason: string): string {
  return (
    "[session-memory] jev unavailable; ranked recall remains " +
    `active: ${reason}`
  );
}

/** Display excluded turns separately from normal recall evidence. */
export function formatJevFilteredOut(
  filteredOut: JevFilteredOutTurn[],
): string {
  const header =
    `# Jev filtered-out evidence\n` +
    `**Turns:** ${filteredOut.length}\n` +
    "**Interpretation:** noul relevance is Jev's probability that a turn " +
    "is directly relevant. The displayed value is the maximum noul " +
    "across this turn's segments; values below 0.5 were excluded from " +
    "normal recall.";
  const turns = filteredOut.length
    ? filteredOut
        .map(
          ({ turn, noul }) =>
            `## Filtered turn · noul relevance ${noul.toFixed(3)} · ` +
            `${new Date(turn.ts).toLocaleString()}\n` +
            `**Fetch turn ID:** \`${turn.turn_id}\` ` +
            "(pass this exact value to " +
            "`fetch_session.turn_id`)\n" +
            `**Session ID:** \`${turn.session_id}\`\n` +
            `**You:** ${turn.user_text}\n` +
            (turn.reply_text ? `**Assistant:** ${turn.reply_text}` : ""),
        )
        .join("\n\n")
    : "No turns were filtered out by Jev.";
  return `${header}\n\n${turns}`;
}

export function recallStageText(
  title: string,
  stats: JevFilterStats,
  recallText: string,
): string {
  const status = stats.status === "disabled" ? "" : ` · Jev: ${stats.status}`;
  const body =
    stats.status === "disabled"
      ? recallText
      : `${jevSummary(stats)}\n\n${recallText}`;
  return `# ${title}${status}\n\n${body}`;
}

export function jevSummary(stats: JevFilterStats): string {
  const reason = stats.reason ? `\n**Reason:** ${stats.reason}` : "";
  return (
    `# Jev result\n**Status:** ${stats.status}\n` +
    `**Model:** ${stats.model}\n` +
    `**Context window:** ${stats.contextWindow || "unavailable"} tokens\n` +
    `**Reviewed:** ${stats.reviewed}\n**Retained:** ${stats.retained}\n` +
    `**Filtered:** ${stats.filtered}\n` +
    `**Segmented turns:** ${stats.truncated}${reason}`
  );
}
