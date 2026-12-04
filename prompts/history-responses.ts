import type { BackfillStats } from "../src/history/import/backfill.ts";
import type { getHistoryStats } from "../src/history/storage/db.ts";

/** Format stored index totals for the statistics tool. */
export function historyStatsSummary(
  stats: ReturnType<typeof getHistoryStats>,
): string {
  const sources = stats.sources.length
    ? stats.sources
        .map(
          (source) =>
            `${source.source}: ${source.turns} turns / ` +
            `${source.sessions} sessions`,
        )
        .join(", ")
    : "no imported sources";
  const newest = stats.newestTs
    ? new Date(stats.newestTs).toLocaleString()
    : "n/a";
  return (
    `[session-memory] ${stats.turns} turns across ` +
    `${stats.sessions} sessions; ${sources}; newest: ${newest}`
  );
}

/** Use the same import result in the tool and the command menu. */
export function backfillSummary(stats: BackfillStats, action: string): string {
  return (
    `[session-memory] ${action} ${stats.turns} turns from ` +
    `${stats.scannedFiles} files: ${stats.pi} Pi sessions`
  );
}
