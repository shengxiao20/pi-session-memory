import type { Term } from "n3";
import { formatTerm as rdfTerm, termKey as rdfKey, type OntologyGraph } from "../engine/ontology-graph.ts";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const METADATA = [RDF, RDFS, OWL, "http://purl.org/dc/terms/", "http://purl.org/dc/elements/1.1/", "http://www.w3.org/ns/prov#"];
export interface GraphAttribute { predicate: string; value: string; metadata: boolean; }
export interface GraphNode {
  id: string; label: string; term: string; kind: "resource" | "class" | "blank";
  types: string[]; attributes: GraphAttribute[];
}
export interface GraphEvidence { subject: string; predicate: string; object: string; }
export interface GraphEdge {
  id: string; source: string; target: string; label: string; predicate: string;
  kind: "triple" | "definition" | "hierarchy"; evidence: GraphEvidence[];
}
export interface OntologyProjection { nodes: GraphNode[]; edges: GraphEdge[]; totalTriples: number; }

/** Project RDF for display. Metadata stays in details; domain/range edges are explicitly synthetic. */
export function projectOntology(graph: OntologyGraph): OntologyProjection {
  // N3 allocates fresh anonymous labels on each parse. Display-local aliases keep refresh identities stable.
  const blanks = new Map<string, string>();
  for (const quad of graph.quads) for (const term of [quad.subject, quad.object]) {
    if (term.termType === "BlankNode" && !blanks.has(term.value)) blanks.set(term.value, `b${blanks.size}`);
  }
  const termKey = (term: Term): string => term.termType === "BlankNode" ? JSON.stringify(["BlankNode", blanks.get(term.value), "", ""]) : rdfKey(term);
  const formatTerm = (term: Term, source: OntologyGraph): string => term.termType === "BlankNode" ? `_:${blanks.get(term.value)}` : rdfTerm(term, source);
  const nodes = new Map<string, GraphNode>();
  const labels = new Map<string, string>();
  const properties = new Set<string>();
  for (const quad of graph.quads) {
    if (quad.predicate.value === `${RDFS}label` && quad.object.termType === "Literal" && !labels.has(termKey(quad.subject))) labels.set(termKey(quad.subject), quad.object.value);
    if (quad.predicate.value === `${RDF}type` && [`${RDF}Property`, `${OWL}ObjectProperty`, `${OWL}DatatypeProperty`, `${OWL}AnnotationProperty`].includes(quad.object.value)) properties.add(termKey(quad.subject));
    if ([`${RDFS}domain`, `${RDFS}range`].includes(quad.predicate.value)) properties.add(termKey(quad.subject));
  }
  const node = (term: Term): GraphNode => {
    const id = termKey(term);
    if (!nodes.has(id)) nodes.set(id, { id, label: labels.get(id) ?? formatTerm(term, graph), term: formatTerm(term, graph), kind: term.termType === "BlankNode" ? "blank" : "resource", types: [], attributes: [] });
    return nodes.get(id)!;
  };
  const evidence = (subject: Term, predicate: Term, object: Term): GraphEvidence => ({ subject: formatTerm(subject, graph), predicate: formatTerm(predicate, graph), object: formatTerm(object, graph) });
  const edges: GraphEdge[] = [];
  const asserted = new Set<string>();
  graph.quads.forEach((quad, index) => {
    const subject = node(quad.subject);
    const meta = METADATA.some(prefix => quad.predicate.value.startsWith(prefix));
    subject.attributes.push({ predicate: formatTerm(quad.predicate, graph), value: formatTerm(quad.object, graph), metadata: meta });
    if (quad.predicate.value === `${RDF}type`) {
      subject.types.push(formatTerm(quad.object, graph));
      if ([`${RDFS}Class`, `${OWL}Class`].includes(quad.object.value)) subject.kind = "class";
    }
    const hierarchy = quad.predicate.value === `${RDFS}subClassOf`;
    if (quad.object.termType !== "Literal" && (!meta || hierarchy) && !_builtin(quad.object) && !properties.has(subject.id)) {
      const target = node(quad.object);
      edges.push({ id: `triple:${index}`, source: subject.id, target: target.id, label: labels.get(termKey(quad.predicate)) ?? formatTerm(quad.predicate, graph), predicate: formatTerm(quad.predicate, graph), kind: hierarchy ? "hierarchy" : "triple", evidence: [evidence(quad.subject, quad.predicate, quad.object)] });
      asserted.add(termKey(quad.predicate));
    }
  });
  for (const property of properties) {
    // Keep type categories out of the default graph when this property already has data edges.
    if (asserted.has(property)) continue;
    const domains = graph.quads.filter(quad => termKey(quad.subject) === property && quad.predicate.value === `${RDFS}domain`);
    const ranges = graph.quads.filter(quad => termKey(quad.subject) === property && quad.predicate.value === `${RDFS}range`);
    for (const domain of domains) for (const range of ranges) {
      if (domain.object.termType === "Literal" || range.object.termType === "Literal" || _builtin(domain.object) || _builtin(range.object)) continue;
      const source = node(domain.object); const target = node(range.object);
      edges.push({ id: `definition:${edges.length}`, source: source.id, target: target.id, label: labels.get(property) ?? formatTerm(domain.subject, graph), predicate: formatTerm(domain.subject, graph), kind: "definition", evidence: [evidence(domain.subject, domain.predicate, domain.object), evidence(range.subject, range.predicate, range.object)] });
    }
  }
  const endpoints = new Set(edges.flatMap(edge => [edge.source, edge.target]));
  return { nodes: [...nodes.values()].filter(item => !properties.has(item.id) || endpoints.has(item.id)), edges, totalTriples: graph.quads.length };
}

function _builtin(term: Term): boolean {
  return term.termType === "NamedNode" && [RDF, RDFS, OWL].some(prefix => term.value.startsWith(prefix));
}
