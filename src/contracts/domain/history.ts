/** Shared transcript shapes. Import these types without loading retrieval or storage implementations. */
export type HistorySource = "pi" | "claude" | "codex";
export interface RecallOptions { entities?: string[]; sources?: HistorySource[]; cwd?: string; sessionIds?: string[]; fromTs?: number; toTs?: number; }
export interface RecallTurnResult { turn_id: string; session_id: string; turn_index: number; source: HistorySource; cwd: string; ts: number; user_text: string; reply_text: string; /** Higher scores mean a core phrase match and greater entity phrase coverage. */ score: number; }
