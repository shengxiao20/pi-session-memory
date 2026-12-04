import {
  jevReviewProgress,
  jevRetainedProgress,
  jevUnavailableProgress,
} from "../../prompts/recall-responses.ts";
import { getSessionMemoryConfig } from "../settings/config.ts";
import type { RecallTurnResult } from "../contracts/recall.ts";
import type { JevRuntime } from "./jev-runtime.ts";
import {
  filterRecallWithJev,
  type JevFilterStats,
  type JevFilteredOutTurn,
} from "./jev-filter.ts";

/** Apply configured Jev review to one recall stage and report its outcome. */
export async function reviewRecallWithJev(
  runtime: JevRuntime,
  question: string,
  results: RecallTurnResult[],
  progress: (message: string) => void,
): Promise<{
  results: RecallTurnResult[];
  filteredOut: JevFilteredOutTurn[];
  stats: JevFilterStats;
}> {
  const config = getSessionMemoryConfig();
  if (!config.jevEnable)
    return {
      results,
      filteredOut: [],
      stats: {
        status: "disabled",
        model: config.model,
        contextWindow: 0,
        reviewed: 0,
        retained: results.length,
        filtered: 0,
        truncated: 0,
        reason: "jevEnable is false",
      },
    };
  const status = await runtime.ensureReady(
    true,
    config.model,
    config.jevConnection,
  );
  if (status.state !== "ready")
    return {
      results,
      filteredOut: [],
      stats: {
        status: "unavailable",
        model: config.model,
        contextWindow: 0,
        reviewed: 0,
        retained: results.length,
        filtered: 0,
        truncated: 0,
        reason: status.reason ?? "Jev runtime is not ready",
      },
    };
  progress(jevReviewProgress(results.length));
  try {
    const filtered = await filterRecallWithJev(runtime, question, results);
    progress(jevRetainedProgress(filtered.stats));
    return filtered;
  } catch (error) {
    // Preserve the existing literal-recall behavior when review is unavailable.
    runtime.markUnavailable(error);
    const reason = String(error);
    progress(jevUnavailableProgress(reason));
    return {
      results,
      filteredOut: [],
      stats: {
        status: "unavailable",
        model: config.model,
        contextWindow: 0,
        reviewed: 0,
        retained: results.length,
        filtered: 0,
        truncated: 0,
        reason,
      },
    };
  }
}
