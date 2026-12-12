/** Shared Pi RSI domain contracts. Pure types with no storage or UI coupling. */
export type RsiScope = "project" | "global";
export type RsiScanScope =
  | "current_project"
  | "single_session"
  | "workspace"
  | "cross_project";
export type RsiWindowPreset = "today" | "7d" | "14d" | "30d" | "all";
export type RsiSignalKind = "user_abort";
export type RsiSignalSeverity = "low" | "medium" | "high";

export interface TraceToolCall {
  id: string;
  name: string;
  arguments_preview: string;
  target_path?: string;
}

export interface TraceToolResult {
  tool_call_id: string;
  tool_name: string;
  is_error: boolean;
  output_excerpt: string;
  output_chars: number;
}

export interface TraceBashExecution {
  entry_id: string;
  command: string;
  output_excerpt: string;
  exit_code?: number;
  cancelled: boolean;
  is_error: boolean;
}

export interface TraceTurn {
  turn_index: number;
  user_entry_id: string;
  ts: number;
  user_text: string;
  assistant_texts: string[];
  tool_calls: TraceToolCall[];
  tool_results: TraceToolResult[];
  bash_executions: TraceBashExecution[];
  compacted_before_turn: boolean;
  has_memory_or_rsi_tool: boolean;
  total_tokens: number;
  cost_total: number;
  stop_reasons: string[];
}

export interface TraceCompaction {
  entry_id: string;
  first_kept_entry_id: string;
  summary_excerpt: string;
  ts: number;
}

export interface SessionTrace {
  session_id: string;
  path: string;
  sha256: string;
  cwd: string;
  workspace_name: string;
  started_at: number;
  updated_at: number;
  model_id: string | null;
  turns: TraceTurn[];
  compactions: TraceCompaction[];
  total_tokens: number;
  cost_total: number;
  is_rsi_artifact: boolean;
}

export interface FrictionSignal {
  id: string;
  session_id: string;
  kind: RsiSignalKind;
  severity: RsiSignalSeverity;
  turn_index: number;
  entry_id: string;
  fingerprint: string;
  title: string;
  excerpt: string;
}

export interface DiscoveredRsiSession {
  session_id: string;
  path: string;
  sha256: string;
  cwd: string;
  workspace_name: string;
  started_at: number;
  updated_at: number;
  model_id: string | null;
  turn_count: number;
  total_tokens: number;
  cost_total: number;
  has_compaction: boolean;
  first_user_preview: string;
  signals: FrictionSignal[];
  is_rsi_artifact: boolean;
}

export interface HarnessAgentsEntry {
  path: string;
  scope: RsiScope;
  lines: number;
  bytes: number;
  headings: string[];
}

export interface HarnessSkillEntry {
  name: string;
  description: string;
  path: string;
  scope: RsiScope;
}

export interface HarnessPromptEntry {
  name: string;
  description: string;
  path: string;
  scope: RsiScope;
}

export interface HarnessInventory {
  cwd: string;
  agents_files: HarnessAgentsEntry[];
  skills: HarnessSkillEntry[];
  prompts: HarnessPromptEntry[];
  extensions: string[];
}

export interface SessionEvaluationResult {
  session_id: string;
  workspace_name: string;
  cwd: string;
  abort_count: number;
  evaluation: string;
}
