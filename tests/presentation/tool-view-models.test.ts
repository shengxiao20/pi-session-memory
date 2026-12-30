import assert from "node:assert/strict";
import {
  toCompactedHistoryReadViewModel,
  toCompactedHistorySearchViewModel,
} from "../../src/presentation/view-models/compacted-history.ts";

const searchView = toCompactedHistorySearchViewModel({
  session_id: "session-1",
  compaction_id: "compaction-1",
  query: "needle",
  offset: 0,
  total_matches: 3,
  next_offset: 2,
  matches: [
    { entry_id: "entry-1", role: "user", timestamp: "2026-01-01", view: "original", excerpt: "needle" },
    { entry_id: "entry-2", role: "assistant", timestamp: "2026-01-02", view: "original", excerpt: "needle" },
  ],
});
assert.deepEqual(searchView, {
  kind: "search",
  total_matches: 3,
  returned: 2,
  next_offset: 2,
});
const readView = toCompactedHistoryReadViewModel({
  session_id: "session-1",
  compaction_id: "compaction-1",
  entry_id: "entry-1",
  before: 0,
  after: 0,
  offset: 0,
  total_chars: 9000,
  next_offset: 8000,
  entries: [{ entry_id: "entry-1", role: "user", timestamp: "2026-01-01", view: "original" }],
  text: "large retrieved history text",
});
assert.equal(readView.total_chars, 9000);
assert.equal(readView.next_offset, 8000);
assert.equal("text" in readView, false, "tool details do not duplicate retrieved history text");
console.log("tool-view-models.test.ts: compact details passed");
