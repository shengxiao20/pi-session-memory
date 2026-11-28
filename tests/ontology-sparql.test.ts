import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queryOntologies, type OntologySearchOptions } from "../src/ontology/ontology-search.ts";

const directory = mkdtempSync(join(tmpdir(), "pi-sparql-"));
const people = `@prefix ex: <https://example.org/> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
ex:Alice ex:age 42 ; ex:knows ex:Bob ; rdfs:label "Alice" ; ex:note _:same . _:same ex:text "one" . ex:Bob ex:knows ex:Carol .`;
const other = `@prefix ex: <https://example.org/> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
ex:Carol ex:age 24 ; ex:note _:same . _:same ex:text "two" . ex:Bob ex:knows ex:Alice . ex:knows rdfs:domain ex:Person ; rdfs:range ex:Person .`;
writeFileSync(join(directory, "people.ttl"), people); writeFileSync(join(directory, "other.ttl"), other);
const run = (options: Partial<OntologySearchOptions> & Pick<OntologySearchOptions, "mode">) => queryOntologies(directory, undefined, { question: "What relationships are recorded?", limit: 100, ...options });
const raw = (sparql: string) => run({ mode: "query", sparql: `PREFIX ex: <https://example.org/> ${sparql}` });
try {
  // Required: discovery, details, directional relations and paging execute the real local engine with source provenance.
  // Production: queryOntologies/executeSparql + Oxigraph worker. Detect whole-file sampling as facts, wrong direction or source loss.
  const catalogue = await run({ mode: "catalogue", limit: 2 });
  assert.equal(catalogue.returned, 2); assert.equal(catalogue.truncated, true);
  assert.equal(catalogue.sources.length, 2);
  assert.equal(catalogue.sources.find(source => source.id === "file:people.ttl")!.total_triples, 6);
  assert.ok(catalogue.sources.every(source => source.named_graph.startsWith("urn:pi-session-memory:ontology:") && source.prefixes.ex === "https://example.org/"));
  const page = await run({ mode: "catalogue", limit: 2, offset: 2 });
  assert.notDeepEqual(page.rows, catalogue.rows);
  const found = await run({ mode: "find", entities: ["ALICE"] });
  assert.ok(found.rows!.every(row => row.entity.value === "https://example.org/Alice"));
  assert.deepEqual(new Set(found.row_sources.flat()), new Set(["file:other.ttl", "file:people.ttl"]));
  assert.equal((await run({ mode: "find", entities: ["ex:Alice"] })).rows!.length, found.rows!.length);
  assert.equal((await run({ mode: "find", entities: ["not-present"] })).returned, 0);
  const details = await run({ mode: "describe", entity: "ex:Alice" });
  assert.ok(details.rows!.some(row => row.p.value.endsWith("age") && row.o.value === "42"));
  assert.ok(details.rows!.some(row => row.s.value.endsWith("Bob") && row.o.value.endsWith("Alice")));
  assert.ok((await run({ mode: "describe", entity: "ex:Alice", predicate: "ex:knows" })).rows!.every(row => row.p.value === "https://example.org/knows"));
  const incoming = await run({ mode: "relations", entity: "ex:Alice", direction: "in", predicate: "ex:knows" });
  assert.equal(incoming.returned, 1); assert.equal(incoming.rows![0].s.value, "https://example.org/Bob");
  assert.deepEqual(incoming.row_sources, [["file:other.ttl"]]);
  const outgoing = await run({ mode: "relations", entity: "ex:Alice", direction: "out", predicate: "ex:knows" });
  assert.equal(outgoing.rows![0].o.value, "https://example.org/Bob");
  const definitions = await run({ mode: "relations", entity: "ex:Person", direction: "in" });
  assert.deepEqual(definitions.relation_kinds, ["definition", "definition"]);

  // Required: exact joins, filters, aggregates, paths, ASK and CONSTRUCT retain standard RDF semantics across file graphs.
  // Detect keyword matching in place of SPARQL, leaked blank-node identity or fabricated ASK/CONSTRUCT evidence.
  const filtered = await raw("SELECT ?person ?age WHERE { ?person ex:age ?age FILTER(?age > 30) }");
  assert.equal(filtered.rows![0].person.value, "https://example.org/Alice"); assert.equal(filtered.rows![0].age.value, "42");
  assert.equal((await raw("SELECT ?end WHERE { ex:Alice ex:knows/ex:knows ?end FILTER(?end = ex:Carol) }")).rows![0].end.value, "https://example.org/Carol");
  assert.equal((await raw("SELECT ?person WHERE { ex:Carol ^ex:knows ?person }")).rows![0].person.value, "https://example.org/Bob");
  assert.equal((await raw("ASK { ex:Alice ex:knows+ ex:Carol }")).answer, true);
  assert.equal((await raw("ASK { ex:Alice ex:missing ex:Carol }")).answer, false);
  const count = await raw("SELECT (COUNT(DISTINCT ?note) AS ?count) WHERE { ?person ex:note ?note }");
  assert.equal(count.rows![0].count.value, "2");
  const constructed = await raw("CONSTRUCT { ex:Alice ex:retrievedAge ?age } WHERE { ex:Alice ex:age ?age }");
  assert.equal(constructed.triples![0].predicate.value, "https://example.org/retrievedAge");
  assert.equal(constructed.triples![0].object.value, "42");
  assert.equal(constructed.provenance, "query-scope");
  assert.deepEqual(new Set(constructed.source_ids), new Set(["file:other.ttl", "file:people.ttl"]));
  const graph = catalogue.sources.find(source => source.id === "file:people.ttl")!.named_graph;
  const scoped = await raw(`SELECT ?person WHERE { GRAPH <${graph}> { ?person ex:age ?age } }`);
  assert.deepEqual(scoped.rows!.map(row => row.person.value), ["https://example.org/Alice"]);
  const bounded = await run({ mode: "query", sparql: "SELECT * WHERE { ?s ?p ?o }", limit: 1 });
  assert.equal(bounded.returned, 1); assert.equal(bounded.truncated, true);
  assert.equal((await raw('SELECT ("SERVICE FROM INSERT" AS ?text) WHERE {}')).rows![0].text.value, "SERVICE FROM INSERT");
  assert.equal((await raw('PREFIX xsd: <http://www.w3.org/2001/XMLSchema#> SELECT (xsd:integer("42") AS ?age) WHERE {}')).rows![0].age.value, "42");
  writeFileSync(join(directory, "types.ttl"), '@prefix ex: <https://example.org/> . @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> . ex:Alice a ex:Person . ex:Person a rdfs:Class .');
  const membership = await run({ mode: "relations", entity: "ex:Alice", direction: "out" });
  const typeIndex = membership.rows!.findIndex(row => row.p.value.endsWith("#type"));
  assert.equal(membership.rows![typeIndex].o.value, "https://example.org/Person");
  assert.equal(membership.relation_kinds![typeIndex], "assertion");
  const declaration = await run({ mode: "relations", entity: "ex:Person", direction: "out" });
  assert.deepEqual(declaration.relation_kinds, ["definition"]);
  rmSync(join(directory, "types.ttl"));

  // Required: local-only read-only execution rejects federation, updates, unsupported extensions and unsafe input.
  // Production: AST enforcement, managed file reads, worker cancellation/output limits. Detect writes, fetching or unbounded evidence.
  for (const sparql of ["INSERT DATA { ex:a ex:p ex:b }", "DESCRIBE ex:Alice", "SELECT * FROM <https://example.org/remote> WHERE {?s ?p ?o}",
    "SELECT * WHERE { SERVICE <https://example.org/remote> {?s ?p ?o} }", "SELECT * WHERE { { SELECT * WHERE { SERVICE SILENT <https://example.org/remote> {?s ?p ?o} } } }",
    "SELECT (<https://example.org/function>(1) AS ?x) WHERE {}", "SELECT * WHERE { <<ex:a ex:p ex:b>> ex:p ?o }"]) await assert.rejects(raw(sparql));
  await assert.rejects(run({ mode: "find", entities: [] }));
  await assert.rejects(run({ mode: "describe", entity: 'ex:Alice> } UNION { ?s ?p ?o' }));
  await assert.rejects(run({ mode: "describe", entity: "unknown:Alice" }));
  await assert.rejects(run({ mode: "catalogue", limit: 0 }));
  await assert.rejects(run({ mode: "catalogue", ...{ source_id: "file:people.ttl" } }));
  const abort = new AbortController();
  const cancelled = queryOntologies(directory, undefined, { mode: "query", question: "Question", sparql: "SELECT * WHERE {?s ?p ?o}", limit: 100 }, abort.signal);
  abort.abort(); await assert.rejects(cancelled);
  writeFileSync(join(directory, "large.ttl"), `<https://example.org/large> <https://example.org/value> "${"x".repeat(9_000)}" .`);
  await assert.rejects(raw(`SELECT ?value ?index WHERE { ex:large ex:value ?value VALUES ?index { ${Array.from({ length: 30 }, (_, index) => index).join(" ")} } }`));
  rmSync(join(directory, "large.ttl"));
  const metadata = Array.from({ length: 20 }, (_, index) => `@prefix p${index}: <https://example.org/${"x".repeat(1_200)}> .`).join("\n") + "\n<https://example.org/a> <https://example.org/p> <https://example.org/o> .";
  for (let index = 0; index < 9; index++) writeFileSync(join(directory, `metadata-${index}.ttl`), metadata);
  await assert.rejects(run({ mode: "catalogue", limit: 1 }));
  for (let index = 0; index < 9; index++) rmSync(join(directory, `metadata-${index}.ttl`));
  assert.equal(readFileSync(join(directory, "people.ttl"), "utf8"), people);
  assert.equal(readFileSync(join(directory, "other.ttl"), "utf8"), other);
  assert.deepEqual(readdirSync(directory).sort(), ["other.ttl", "people.ttl"]);
  console.log("SPARQL behavior passed: progressive discovery, exact joins, paths, aggregates, provenance, paging, local-only safety and bounded cancellation");
} finally { rmSync(directory, { recursive: true, force: true }); }
