import sparqljs from "sparqljs";
import { runOntologyWorker } from "./ontology-worker.ts";
import type { EvidenceTerm } from "./ontology-constraints.ts";

export interface SparqlSource { graph: string; turtle: string; }
export interface SparqlResult {
  kind: "select" | "ask" | "construct";
  rows?: Array<Record<string, EvidenceTerm>>;
  triples?: Array<{ subject: EvidenceTerm; predicate: EvidenceTerm; object: EvidenceTerm }>;
  answer?: boolean;
  has_more?: boolean;
}

/** Parse before execution. Updates, dataset loading, federation and extension functions are unavailable. */
export function controlledSparql(sparql: string, limit: number): { sparql: string; queryType: string } {
  if (!sparql.trim() || Buffer.byteLength(sparql, "utf8") > 12_000) throw new Error("Provide a SPARQL query within 12 KB");
  const parsed = new sparqljs.Parser({ sparqlStar: false }).parse(sparql);
  if (parsed.type !== "query" || !["SELECT", "ASK", "CONSTRUCT"].includes(parsed.queryType)) throw new Error("Use read-only SELECT, ASK or CONSTRUCT queries");
  let nodes = 0;
  const inspect = (value: unknown): void => {
    if (++nodes > 3_000) throw new Error("SPARQL query exceeds the syntax complexity limit");
    if (value === null || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (node.type === "service" || node.from !== undefined) throw new Error("SERVICE and FROM are unavailable; query the local named graphs");
    if (node.type === "functionCall") {
      const functionIri = (node.function as { value?: string })?.value;
      if (!["string", "boolean", "decimal", "integer", "double", "float", "dateTime"].some(name => functionIri === `http://www.w3.org/2001/XMLSchema#${name}`)) throw new Error("SPARQL extension functions are unavailable");
    }
    if (node.termType === "Quad") throw new Error("SPARQL extensions are unavailable");
    if (node.type === "query" && !["SELECT", "ASK", "CONSTRUCT"].includes(String(node.queryType))) throw new Error("Unsupported nested query form");
    if (node.offset !== undefined && (!Number.isSafeInteger(node.offset) || Number(node.offset) < 0 || Number(node.offset) > 1_000_000)) throw new Error("SPARQL offset must be 0 to 1000000");
    for (const child of Object.values(node)) inspect(child);
  };
  inspect(parsed);
  if (parsed.queryType === "CONSTRUCT" && (parsed.template?.length ?? 0) > 100) throw new Error("CONSTRUCT templates allow at most 100 triples");
  const bounded = parsed as typeof parsed & { limit?: number };
  bounded.limit = Math.min(bounded.limit ?? limit + 1, limit + 1);
  return { sparql: new sparqljs.Generator().stringify(parsed), queryType: parsed.queryType };
}

export async function executeSparql(sources: SparqlSource[], sparql: string, limit: number, signal?: AbortSignal): Promise<SparqlResult> {
  const query = controlledSparql(sparql, limit);
  return runOntologyWorker<SparqlResult>({ kind: "sparql", sources, ...query, limit }, signal);
}
