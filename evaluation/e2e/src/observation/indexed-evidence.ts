import { getDb, type TurnRow } from "../../../../src/history/storage/db.ts";

export type IndexedTurn = Pick<TurnRow, "turn_id" | "session_id" | "user_text" | "reply_text">;

/** Freeze independent database evidence before grading the observed tool results. */
export function snapshotIndexedEvidence(): IndexedTurn[] {
  return getDb().prepare("SELECT turn_id, session_id, user_text, reply_text FROM turns ORDER BY session_id, turn_index").all() as unknown as IndexedTurn[];
}
