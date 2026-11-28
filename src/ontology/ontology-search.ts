import { formatTerm, graphNodes, searchGraph, type OntologyGraph } from "./ontology-graph.ts";
import type { OntologyDraft } from "./ontology-drafts.ts";
import { readOntologies } from "./ontology-storage.ts";

interface OntologySource { id: string; name: string; path?: string; revision?: number; graph: OntologyGraph; }
export interface OntologySearchOptions {
  mode: "catalogue" | "search";
  question: string;
  entities?: string[];
  source_id?: string;
  limit: number;
}
export interface OntologySearchResult {
  mode: "catalogue" | "search";
  question: string;
  entities: string[];
  total_matches: number;
  truncated: boolean;
  sources: Array<{
    id: string; name: string; path?: string; revision?: number; prefixes: Record<string, string>;
    total_triples: number; total_matches: number;
    vocabulary?: string[];
    triples: Array<{ subject: string; predicate: string; object: string }>;
  }>;
}

/** Return bounded, source-addressable RDF evidence. The Pi agent chooses terms and writes the answer. */
export function queryOntologies(directory: string, draft: OntologyDraft | undefined, options: OntologySearchOptions): OntologySearchResult {
  if (!options.question.trim()) throw new Error("Provide the complete ontology question");
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100) throw new Error("Ontology result limit must be 1 to 100");
  const entities = [...new Set(options.entities?.map(entity => entity.trim()).filter(Boolean) ?? [])];
  if (options.mode === "search" && (!entities.length || entities.length > 12)) throw new Error("Ontology search requires 1 to 12 literal query terms");
  const sources: OntologySource[] = [
    ...readOntologies(directory).map(item => ({ id: `file:${item.name}`, name: item.name, path: item.path, graph: item.graph })),
    ...(draft ? [{ id: `draft:r${draft.revision}`, name: draft.title, revision: draft.revision, graph: draft.graph }] : []),
  ];
  if (options.source_id !== undefined && !sources.some(source => source.id === options.source_id)) throw new Error("The requested ontology source is unavailable");
  let remaining = options.limit;
  let total = 0;
  const results = sources.filter(source => options.source_id === undefined || source.id === options.source_id).map(source => {
    const matching = new Set(entities.flatMap(entity => searchGraph(source.graph, entity)));
    const triples = options.mode === "catalogue" ? source.graph.quads : source.graph.quads.filter(quad => matching.has(quad));
    total += triples.length;
    const selected = triples.slice(0, remaining);
    remaining -= selected.length;
    return { id: source.id, name: source.name, path: source.path, revision: source.revision, prefixes: source.graph.prefixes,
      total_triples: source.graph.quads.length, total_matches: triples.length,
      ...(options.mode === "catalogue" ? { vocabulary: graphNodes(source.graph).slice(0, options.limit).map(term => formatTerm(term, source.graph)) } : {}),
      triples: selected.map(quad => ({ subject: formatTerm(quad.subject, source.graph), predicate: formatTerm(quad.predicate, source.graph), object: formatTerm(quad.object, source.graph) })),
    };
  });
  return { mode: options.mode, question: options.question, entities, total_matches: total, truncated: total > options.limit, sources: results };
}
