# ADR 0001: FTS5 candidate search with core-first entity ranking

**Status:** Implemented in source; runtime reload and deployment are not verified
**Date:** 2026-12-06

## Decision

Use SQLite FTS5 to find candidate turns. Rank those candidates by the first entity phrase, the number of literal entity phrases found in the transcript, and recency:

```text
candidate match = OR of FTS5 terms derived from entities
score = core phrase hit × (entity count + 1) + literal entity phrase hits
order = score descending, timestamp descending, turn ID
```

The Agent must put the main subject first as a short, standalone entity. It can add distinctive components or details after that. The complete `question` remains separate; it does not become the BM25/FTS search query. The API has no separate `primary_entity` field. It gives the first entity a core-match role.

This design uses FTS5 for indexed candidate search and literal phrase matches for ranking. It does not use BM25 as the ranking score.

## Evidence

The tests used a read-only snapshot of the local database. The source had 456 sessions and 3,612 turns. The temporary copy excluded the active session's 16 turns and contained 455 sessions and 3,596 turns. Each query used manually specified entities; no model generated them.

| Query intent | Literal candidates | FTS candidates | Shared / literal-only / FTS-only | BM25 top-10 overlap with literal | FTS + literal ranking vs literal top 10 |
| --- | ---: | ---: | ---: | ---: | --- |
| History of LangGraph work | 70 | 69 | 69 / 1 / 0 | 1/10 | Same results and order |
| Legacy Agent backend | 70 | 238 | 69 / 1 / 169 | 5/10 | Same results and order |
| Payroll rule workflow | 70 | 388 | 69 / 1 / 319 | 0/10 | Same results and order |

Manual review under one relevance rubric rated the literal and hybrid top 10 as **5 direct, 4 partial, and 1 off-topic** for each query. BM25 top-10 ratings were **0/2/8**, **4/1/5**, and **2/2/6**. These ratings assess retrieval relevance; they do not verify implementation or deployment claims.

For the history query, median latency was 81.65–82.22 ms for the full literal scan, 0.232–0.239 ms for BM25, and 5.72–5.96 ms for FTS candidates with literal ranking. The hybrid search was about 14 times faster than the full scan. The other query variants were not timed.

## Implementation

- `src/history/storage/db.ts` maintains the FTS5 candidate index and registers case-insensitive text matching.
- `src/recall/retriever.ts` builds FTS5 candidates, then applies core-first entity coverage and recency ranking.
- `prompts/parameters.ts` tells the Agent to put the core subject first and avoid generic standalone terms.
- Tests verify core priority, entity phrase coverage, recency tie-breaking, Unicode case handling, FTS index maintenance, and error propagation.

The fixed `+10` `primary_entity` bonus from the earlier literal scorer is not retained. The first entity now supplies a core-match signal without adding a separate request field.

## Limits

The test used one local corpus, three manually specified queries, and one reviewer. FTS missed one literal-only candidate for each query, although it did not change the top 10. The experiment did not test model-generated entities, other corpora, Jev filtering, concurrent writes, cold-cache behavior, or a running plugin instance. The benchmark script and raw review files were kept out of the repository; this report contains no transcript text or session IDs.
