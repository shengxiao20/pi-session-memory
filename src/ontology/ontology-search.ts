import type { OntologyGraph } from "./engine/ontology-graph.ts";
import type { OntologyDraft } from "./ontology-drafts.ts";
import { readOntologies } from "./ontology-storage.ts";
import { executeSparql, type SparqlResult } from "./engine/ontology-sparql.ts";
import type { EvidenceTerm } from "./engine/ontology-constraints.ts";

interface OntologySource { id: string; name: string; path?: string; revision?: number; graph: OntologyGraph; }
export interface OntologySearchOptions {
  mode: "catalogue" | "find" | "describe" | "relations" | "query";
  entities?: string[];
  entity?: string;
  predicate?: string | null;
  direction?: "out" | "in" | "both";
  sparql?: string;
  offset?: number;
  limit: number;
}
export interface OntologySearchResult extends Omit<SparqlResult, "rows"> {
  mode: OntologySearchOptions["mode"];
  entities: string[];
  entity?: string;
  returned: number;
  offset: number;
  truncated: boolean;
  provenance: "per-row-named-graph" | "query-scope";
  source_ids: string[];
  rows?: Array<Record<string, EvidenceTerm>>;
  row_sources: string[][];
  relation_kinds?: Array<"definition" | "metadata" | "assertion">;
  sources: Array<{ id: string; name: string; named_graph: string; path?: string; revision?: number;
    prefixes: Record<string, string>; total_triples: number; validation?: { conforms: boolean; targeted_nodes: number } }>;
}
const LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
const TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const METADATA = [LABEL, "http://www.w3.org/2000/01/rdf-schema#comment", "http://www.w3.org/2000/01/rdf-schema#isDefinedBy"];
const DECLARATIONS = ["http://www.w3.org/2000/01/rdf-schema#Class", "http://www.w3.org/1999/02/22-rdf-syntax-ns#Property", "http://www.w3.org/2002/07/owl#Class", "http://www.w3.org/2002/07/owl#ObjectProperty", "http://www.w3.org/2002/07/owl#DatatypeProperty", "http://www.w3.org/2002/07/owl#AnnotationProperty"];
const DEFINITIONS = ["http://www.w3.org/2000/01/rdf-schema#domain", "http://www.w3.org/2000/01/rdf-schema#range", "http://www.w3.org/2000/01/rdf-schema#subClassOf", "http://www.w3.org/2000/01/rdf-schema#subPropertyOf"];

/** Progressive discovery and local SPARQL. Provenance is explicit; raw queries cite their complete input scope. */
export async function queryOntologies(directory: string, draft: OntologyDraft | undefined, options: OntologySearchOptions, signal?: AbortSignal): Promise<OntologySearchResult> {
  signal?.throwIfAborted();
  if ("source_id" in options) throw new Error("Source IDs are returned citations; use GRAPH in query mode to select a named graph");
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 100) throw new Error("Ontology result limit must be 1 to 100");
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) throw new Error("Ontology offset must be 0 to 1000000");
  const entities = [...new Set(options.entities?.map(entity => entity.trim()).filter(Boolean) ?? [])];
  if (options.mode === "find" && (!entities.length || entities.length > 12 || entities.some(entity => entity.length > 200))) throw new Error("Find requires 1 to 12 English terms or exact identifiers, each within 200 characters");
  const library = readOntologies(directory);
  const sources: OntologySource[] = [
    ...library.map(item => ({ id: `file:${item.name}`, name: item.name, path: item.path, graph: item.graph })),
    ...(draft ? [{ id: `draft:r${draft.revision}`, name: draft.title, revision: draft.revision, graph: draft.graph }] : []),
  ];
  if (sources.reduce((bytes, source) => bytes + Buffer.byteLength(source.graph.turtle, "utf8"), 0) > 1_000_000) throw new Error("The ontology query library exceeds the 1 MB local input limit");
  // Keep file identity in named graphs so generated queries can cite each row.
  const metadata = sources.map(source => ({ id: source.id, name: source.name, path: source.path, revision: source.revision,
    named_graph: _namedGraph(source.id), prefixes: source.graph.prefixes, total_triples: source.graph.quads.length,
    ...(source.revision !== undefined && draft?.validation ? { validation: { conforms: draft.validation.conforms, targeted_nodes: draft.validation.targeted_nodes } } : {}) }));
  let sparql: string;
  const resources = `{ ?entity ?p ?o } UNION { ?s ?entity ?o } UNION { ?s ?p ?entity FILTER(isIRI(?entity) || isBlank(?entity)) }`;
  const discovery = `${resources} OPTIONAL { ?entity <${LABEL}> ?label } OPTIONAL { ?entity <${TYPE}> ?type }`;
  switch (options.mode) {
    case "catalogue":
      sparql = `SELECT DISTINCT ?source ?entity ?label ?type WHERE { GRAPH ?source { ${discovery} } } ORDER BY ?source ?entity ?label ?type LIMIT ${options.limit + 1} OFFSET ${offset}`;
      break;
    case "find": {
      const tests = entities.map(entity => `(CONTAINS(LCASE(STR(?entity)), LCASE(${JSON.stringify(entity)})) || CONTAINS(LCASE(STR(?label)), LCASE(${JSON.stringify(entity)})))`);
      const exact = entities.flatMap(entity => _identifiers(entity, sources, false));
      if (exact.length) tests.push(`?entity IN (${[...new Set(exact)].map(_iri).join(", ")})`);
      sparql = `SELECT DISTINCT ?source ?entity ?label ?type WHERE { GRAPH ?source { ${discovery} FILTER(${tests.join(" || ")}) } } ORDER BY ?source ?entity ?label ?type LIMIT ${options.limit + 1} OFFSET ${offset}`;
      break;
    }
    case "describe":
    case "relations": {
      if (!options.entity?.trim()) throw new Error("Provide an exact resource IRI or a catalogue-prefixed identifier");
      _identifiers(options.entity, sources, true);
      const pairs = sources.flatMap(source => _identifiers(options.entity!, [source], false).map(entity => `(${_iri(_namedGraph(source.id))} ${_iri(entity)})`));
      const direction = options.direction ?? "both";
      if (!["out", "in", "both"].includes(direction)) throw new Error("Direction must be out, in or both");
      const touching = options.mode === "describe" ? "?s = ?entity || ?p = ?entity || ?o = ?entity" :
        direction === "out" ? "?s = ?entity" : direction === "in" ? "?o = ?entity" : "?s = ?entity || ?o = ?entity";
      let filter = `(${touching})`;
      if (options.mode === "relations") filter = `(${filter}) && ?p NOT IN (${METADATA.map(_iri).join(",")}) && !STRSTARTS(STR(?p), "http://purl.org/dc/")`;
      if (options.predicate) filter += ` && ?p IN (${_identifiers(options.predicate, sources, true).map(_iri).join(",")})`;
      sparql = `SELECT DISTINCT ?source ?s ?p ?o WHERE { VALUES (?source ?entity) { ${pairs.join(" ")} } GRAPH ?source { ?s ?p ?o } FILTER(${filter}) } ORDER BY ?source ?s ?p ?o LIMIT ${options.limit + 1} OFFSET ${offset}`;
      break;
    }
    case "query":
      if (!options.sparql) throw new Error("Query mode requires a local read-only SPARQL query");
      if (options.offset !== undefined) throw new Error("Use OFFSET inside the SPARQL query in query mode");
      sparql = options.sparql;
      break;
    default: throw new Error("Use catalogue, find, describe, relations or query mode");
  }
  const result = await executeSparql(sources.map(source => ({ graph: _namedGraph(source.id), turtle: source.graph.turtle })), sparql, options.limit, signal);
  const scope = sources.map(source => source.id);
  const rows = result.rows ?? [];
  // Raw SPARQL reports input scope; generated queries retain per-row sources.
  const rowSources = rows.map(row => options.mode === "query" ? scope : metadata.filter(source => source.named_graph === row.source?.value).map(source => source.id));
  const kinds = rows.filter(row => row.p).map(row => DEFINITIONS.includes(row.p.value) || (row.p.value === TYPE && DECLARATIONS.includes(row.o.value)) ? "definition" as const :
    METADATA.includes(row.p.value) || row.p.value.startsWith("http://purl.org/dc/") ? "metadata" as const : "assertion" as const);
  const evidence: OntologySearchResult = { ...result, mode: options.mode, entities, entity: options.entity, sources: metadata,
    source_ids: options.mode === "query" ? scope : [...new Set(rowSources.flat())], row_sources: rowSources,
    provenance: options.mode === "query" ? "query-scope" : "per-row-named-graph", relation_kinds: kinds,
    returned: result.kind === "ask" ? 1 : rows.length + (result.triples?.length ?? 0), offset, truncated: result.has_more ?? false };
  if (Buffer.byteLength(JSON.stringify(evidence), "utf8") > 200_000) throw new Error("Ontology evidence exceeds 200 KB, including source metadata; reduce the library or result size");
  signal?.throwIfAborted();
  return evidence;
}

function _namedGraph(id: string): string { return `urn:pi-session-memory:ontology:${encodeURIComponent(id)}`; }
function _iri(value: string): string {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value) || /[\s<>"{}|^`\\\x00-\x1f]/u.test(value)) throw new Error("Use an absolute, safe RDF IRI");
  return `<${value}>`;
}
function _identifiers(identifier: string, sources: OntologySource[], required: boolean): string[] {
  const value = identifier.trim();
  if (value.startsWith("<") && value.endsWith(">")) { _iri(value.slice(1, -1)); return [value.slice(1, -1)]; }
  if (/^(https?:\/\/|urn:)/i.test(value)) { _iri(value); return [value]; }
  const colon = value.indexOf(":");
  const prefix = value.slice(0, colon);
  const resolved = colon < 0 ? [] : [...new Set(sources.filter(source => Object.hasOwn(source.graph.prefixes, prefix)).map(source => source.graph.prefixes[prefix] + value.slice(colon + 1)))];
  resolved.forEach(_iri);
  if (!resolved.length && required) throw new Error("Use an absolute IRI or a prefix returned by catalogue");
  return resolved;
}
