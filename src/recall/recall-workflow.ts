import {
  validateRecallQuery,
  type RecallDateWindow,
  type RecallQuery,
} from "./recall-query.ts";
import { recallTurns } from "./retriever.ts";
import { recallProjectMemory, type ProjectRecallResult } from "./project-retriever.ts";
import type { JevFilterResult } from "../relevance/jev-filter.ts";

export interface RecallWorkflowProgress {
  stage: "global" | "project";
  message: string;
}
export interface RecallWorkflowResult {
  dateWindow: RecallDateWindow;
  global: JevFilterResult;
  project: ProjectRecallResult & Omit<JevFilterResult, "results"> & { duplicatesRemoved: number };
}
export type RecallReviewer = (
  question: string,
  results: JevFilterResult["results"],
  progress: (message: string) => void,
) => Promise<JevFilterResult>;

/** Run the existing global and project searches sequentially, then deduplicate only final project output. */
export async function recallSequentially(
  options: RecallQuery,
  review: RecallReviewer,
  progress: (update: RecallWorkflowProgress) => void,
): Promise<RecallWorkflowResult> {
  const resolved = validateRecallQuery(options);
  const dateWindow: RecallDateWindow = {
    fromDate: resolved.fromDate,
    toDate: resolved.toDate,
    fromTs: resolved.fromTs,
    toTs: resolved.toTs,
  };
  const hasEntities = resolved.entities.length > 0;
  const globalProgress = (message: string) => progress({
    stage: "global",
    message: hasEntities
      ? `Global recall: ${message}\nProject recall: waiting for global recall.`
      : `Global recall: ${message}`,
  });
  globalProgress("searching all indexed turns…");
  const global = await review(
    resolved.question,
    recallTurns({
      entities: resolved.entities,
      fromTs: resolved.fromTs,
      toTs: resolved.toTs,
    }),
    globalProgress,
  );

  if (!hasEntities) {
    return {
      dateWindow,
      global,
      project: {
        sessions: [],
        results: [],
        filteredOut: [],
        duplicatesRemoved: 0,
        stats: {
          status: "disabled",
          model: "",
          contextWindow: 0,
          reviewed: 0,
          retained: 0,
          filtered: 0,
          truncated: 0,
        },
      },
    };
  }

  const projectProgress = (message: string) => progress({
    stage: "project",
    message: `Global recall: complete — ${global.results.length} turns returned.\nProject recall: ${message}`,
  });
  projectProgress("searching entity-discovered project sessions…");
  const projectCandidates = recallProjectMemory({
    entities: resolved.entities,
    fromTs: resolved.fromTs,
    toTs: resolved.toTs,
  });
  const reviewedProject = await review(resolved.question, projectCandidates.results, projectProgress);

  const globalTurnIds = new Set(global.results.map((turn) => turn.turn_id));
  const results = reviewedProject.results.filter((turn) => !globalTurnIds.has(turn.turn_id));
  const retainedSessionIds = new Set(results.map((turn) => turn.session_id));
  return {
    dateWindow,
    global,
    project: {
      ...reviewedProject,
      results,
      sessions: projectCandidates.sessions.filter((session) => retainedSessionIds.has(session.session_id)),
      duplicatesRemoved: reviewedProject.results.length - results.length,
    },
  };
}
