import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { ONTOLOGY_SEARCH_TOOLS } from "../../../src/ontology/ontology-names.ts";
import type { OntologySearchResult } from "../../../src/ontology/ontology-search.ts";
import type { CheckAdder, ToolTrace } from "./checks.ts";
import type { ScenarioStep } from "./scenario.ts";

const evidenceTools: readonly string[] = [
  ONTOLOGY_SEARCH_TOOLS.describe, ONTOLOGY_SEARCH_TOOLS.relations,
  ONTOLOGY_SEARCH_TOOLS.query,
];

/** Check model-visible query evidence without prescribing an Agent query plan. */
export function checkOntology(step: ScenarioStep, traces: ToolTrace[], answer: string, add: CheckAdder): void {
  const source = step.expectations.ontologySource;
  const queries = traces.filter(trace => evidenceTools.includes(trace.name) && trace.end !== undefined && trace.isError === false);
  const evidence = queries.filter(trace => {
    const content = trace.restoredResult?.content as AgentToolResult<unknown>["content"] | undefined;
    const results = content?.filter(block => block.type === "text")
      .map(block => JSON.parse(block.text) as OntologySearchResult) ?? [];
    return results.some(result => !!source && result.source_ids.includes(source) && result.sources.some(item => item.id === source) &&
      (result.kind === "ask" ? result.answer === true : (result.rows?.length ?? 0) + (result.triples?.length ?? 0) > 0));
  });
  add("ontology-query-evidence", evidence.length > 0, { source, queries });
  add("ontology-source-citation", !!source && evidence.length > 0 && answer.includes(`[${source}]`), { source, answer, queryCallIds: evidence.map(trace => trace.callId) });
}
