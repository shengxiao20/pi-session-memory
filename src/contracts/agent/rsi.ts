import type {
  DiscoveredRsiSession,
  RsiScanScope,
  RsiWindowPreset,
  SessionEvaluationResult,
} from "../domain/rsi.ts";

/** Agent-facing RSI DTO projections without UI presentation formatting. */
export interface RsiScanSummaryDto {
  scope: RsiScanScope;
  window: RsiWindowPreset;
  cwd?: string;
  total_scanned: number;
  skipped_clean: number;
  skipped_rsi_artifacts: number;
  selected_sessions: Array<
    Pick<
      DiscoveredRsiSession,
      | "session_id"
      | "workspace_name"
      | "cwd"
      | "started_at"
      | "updated_at"
      | "turn_count"
      | "has_compaction"
      | "first_user_preview"
    > & {
      abort_count: number;
    }
  >;
}

export interface RsiReviewBatchDto {
  reviewed_count: number;
  evaluations: SessionEvaluationResult[];
}
