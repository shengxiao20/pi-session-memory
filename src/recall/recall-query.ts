export interface RecallQuery {
  entities: string[];
  question: string;
}

/** Validate the search terms and complete request used by recall. */
export function validateRecallQuery(query: RecallQuery): void {
  if (!Array.isArray(query.entities)
    || query.entities.length === 0
    || query.entities.some(entity => typeof entity !== "string" || !entity.trim())) {
    throw new Error("entities must contain at least one non-empty search phrase");
  }
  if (!(query.entities[0]!.match(/[\p{L}\p{N}]+/gu) ?? []).length) {
    throw new Error("the first entity must be a searchable core phrase");
  }
  if (typeof query.question !== "string" || !query.question.trim()) {
    throw new Error("question must be a non-empty string");
  }
}
