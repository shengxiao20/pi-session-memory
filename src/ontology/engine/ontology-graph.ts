import { Parser, Store, type Quad, type Term } from "n3";

export interface OntologyGraph {
  turtle: string;
  quads: Quad[];
  prefixes: Record<string, string>;
}

/** Parse local Turtle only. IRIs identify resources; parsing never fetches them. */
export function parseOntology(turtle: string): OntologyGraph {
  if (!turtle.trim()) throw new Error("Provide a non-empty Turtle ontology");
  if (Buffer.byteLength(turtle, "utf8") > 40_000 || turtle.split("\n").length > 1_500) {
    throw new Error("Ontology drafts support at most 40 KB and 1500 lines");
  }
  const prefixes: Record<string, string> = {};
  const parsed = new Parser({ format: "Turtle", blankNodePrefix: "ontology_" }).parse(turtle, null, (prefix, iri) => {
    prefixes[prefix] = iri.value;
  });
  for (const quad of parsed) {
    if (quad.graph.termType !== "DefaultGraph" || quad.predicate.termType !== "NamedNode" ||
        !["NamedNode", "BlankNode"].includes(quad.subject.termType) ||
        !["NamedNode", "BlankNode", "Literal"].includes(quad.object.termType)) {
      throw new Error("Use RDF triples in a Turtle default graph");
    }
    for (const term of [quad.subject, quad.predicate, quad.object]) {
      if (term.termType === "NamedNode" && !/^[a-z][a-z0-9+.-]*:/i.test(term.value)) {
        throw new Error("Use absolute IRIs or declare an absolute @base in Turtle");
      }
      if (term.termType === "Literal" && !/^[a-z][a-z0-9+.-]*:/i.test(term.datatype.value)) {
        throw new Error("Use an absolute datatype IRI");
      }
    }
  }
  const quads = new Store(parsed).getQuads(null, null, null, null);
  if (!quads.length) throw new Error("Provide at least one RDF triple");
  return { turtle, quads, prefixes };
}

export function termKey(term: Term): string {
  return JSON.stringify([term.termType, term.value, term.termType === "Literal" ? term.language : "",
    term.termType === "Literal" ? term.datatype.value : ""]);
}

export function formatTerm(term: Term, graph: OntologyGraph): string {
  if (term.termType === "BlankNode") return `_:${term.value}`;
  if (term.termType === "Literal") {
    const suffix = term.language ? `@${term.language}` : term.datatype.value === "http://www.w3.org/2001/XMLSchema#string"
      ? "" : `^^<${term.datatype.value}>`;
    return `${JSON.stringify(term.value)}${suffix}`;
  }
  const prefix = Object.entries(graph.prefixes).filter(([, iri]) => term.value.startsWith(iri))
    .sort((a, b) => b[1].length - a[1].length)[0];
  return prefix ? `${prefix[0]}:${term.value.slice(prefix[1].length)}` : `<${term.value}>`;
}

export function graphNodes(graph: OntologyGraph): Term[] {
  const nodes = new Map<string, Term>();
  for (const quad of graph.quads) {
    for (const term of [quad.subject, quad.predicate, quad.object]) {
      if (term.termType !== "Literal") nodes.set(termKey(term), term);
    }
  }
  return [...nodes.values()];
}

/** Literal phrase matching, with neighboring triples for matched resources and labels. No inference. */
export function searchGraph(graph: OntologyGraph, query: string): Quad[] {
  const phrase = query.trim().toLowerCase();
  if (!phrase) throw new Error("Provide an ontology search phrase");
  const resources = new Set<string>();
  const direct = new Set<Quad>();
  for (const quad of graph.quads) {
    for (const term of [quad.subject, quad.predicate, quad.object]) {
      if (term.value.toLowerCase().includes(phrase) || formatTerm(term, graph).toLowerCase().includes(phrase)) {
        direct.add(quad);
        if (term.termType !== "Literal") resources.add(termKey(term));
        else resources.add(termKey(quad.subject));
      }
    }
  }
  return graph.quads.filter(quad => direct.has(quad) ||
    [quad.subject, quad.predicate, quad.object].some(term => resources.has(termKey(term))));
}

/** Finite adjacency view: cycles and blank nodes require no recursive traversal. */
export function nodeRelations(graph: OntologyGraph, node: Term): string[] {
  const lines = [`Node: ${formatTerm(node, graph)}`, `Identifier: ${node.termType === "BlankNode" ? "_:" : ""}${node.value}`];
  for (const quad of graph.quads) {
    if (quad.subject.equals(node)) lines.push(`OUT  ${formatTerm(node, graph)} -- ${formatTerm(quad.predicate, graph)} --> ${formatTerm(quad.object, graph)}`);
    if (quad.object.equals(node)) lines.push(`IN   ${formatTerm(quad.subject, graph)} -- ${formatTerm(quad.predicate, graph)} --> ${formatTerm(node, graph)}`);
    if (quad.predicate.equals(node)) lines.push(`USE  ${formatTerm(quad.subject, graph)} -- ${formatTerm(node, graph)} --> ${formatTerm(quad.object, graph)}`);
  }
  return lines;
}
