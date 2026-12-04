import { parseOntology, type OntologyGraph } from "./ontology-graph.ts";
import { runOntologyWorker } from "./ontology-worker.ts";

export interface EvidenceTerm { type: string; value: string; language?: string; datatype?: string; }
export interface ShaclReport {
  conforms: boolean;
  targeted_nodes: number;
  truncated: boolean;
  results: Array<{ focus: EvidenceTerm; path?: EvidenceTerm; value?: EvidenceTerm; shape: EvidenceTerm;
    constraint: EvidenceTerm; severity: EvidenceTerm; messages: string[] }>;
}
export interface OntologyConstraints { revision: number; summary: string; approved: boolean; graph?: OntologyGraph; }
const SH = "http://www.w3.org/ns/shacl#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const CORE_PROPERTIES = new Set(("targetClass targetNode targetSubjectsOf targetObjectsOf path property minCount maxCount datatype class nodeKind " +
  "severity message deactivated name description order group closed ignoredProperties and or not xone node qualifiedValueShape qualifiedMinCount " +
  "qualifiedMaxCount qualifiedValueShapesDisjoint equals disjoint lessThan lessThanOrEquals in hasValue uniqueLang languageIn pattern flags " +
  "minLength maxLength minExclusive maxExclusive minInclusive maxInclusive alternativePath inversePath zeroOrMorePath oneOrMorePath zeroOrOnePath").split(" "));
const COUNTS = new Set("minCount maxCount minLength maxLength qualifiedMinCount qualifiedMaxCount".split(" "));
const PROPERTY_ONLY = new Set("minCount maxCount uniqueLang qualifiedMinCount qualifiedMaxCount".split(" "));
const STRINGS = new Set("pattern flags".split(" "));
const BOOLEANS = new Set("deactivated closed uniqueLang qualifiedValueShapesDisjoint".split(" "));
const IRIS = new Set("targetClass targetSubjectsOf targetObjectsOf datatype class nodeKind severity equals disjoint lessThan lessThanOrEquals".split(" "));

/** Reject unsupported extensions and invalid Core parameter values instead of silently dropping rules. */
export function parseConstraints(turtle: string): OntologyGraph {
  const graph = parseOntology(turtle);
  for (const quad of graph.quads) {
    if (quad.predicate.value === "http://www.w3.org/2002/07/owl#imports") throw new Error("SHACL imports are unavailable in local validation");
    if (quad.predicate.value === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type" && quad.object.value.startsWith(SH) &&
      !["NodeShape", "PropertyShape", "PropertyGroup"].some(name => quad.object.value === SH + name)) throw new Error("Use SHACL Core shapes, without extension components or targets");
    if (!quad.predicate.value.startsWith(SH)) continue;
    const property = quad.predicate.value.slice(SH.length);
    if (!CORE_PROPERTIES.has(property)) throw new Error(`Unsupported SHACL property: ${property}; use SHACL Core constraints`);
    const object = quad.object;
    if (COUNTS.has(property) && (object.termType !== "Literal" || object.datatype.value !== XSD + "integer" ||
      !/^\+?\d+$/.test(object.value) || !Number.isSafeInteger(Number(object.value)))) throw new Error(`${property} requires a nonnegative integer`);
    if (BOOLEANS.has(property) && (object.termType !== "Literal" || object.datatype.value !== XSD + "boolean" ||
      !["true", "false", "0", "1"].includes(object.value))) throw new Error(`${property} requires a boolean`);
    if (IRIS.has(property) && object.termType !== "NamedNode") throw new Error(`${property} requires an IRI`);
    if (PROPERTY_ONLY.has(property) && !graph.quads.some(candidate => candidate.subject.equals(quad.subject) && candidate.predicate.value === SH + "path")) throw new Error(`${property} requires a property shape with sh:path`);
    if (STRINGS.has(property) && (object.termType !== "Literal" || object.datatype.value !== XSD + "string")) throw new Error(`${property} requires a string`);
    if (property === "flags" && !/^[imsx]*$/.test(object.value)) throw new Error("Pattern flags support i, m, s and x");
    if (property === "nodeKind" && !["IRI", "BlankNode", "Literal", "BlankNodeOrIRI", "BlankNodeOrLiteral", "IRIOrLiteral"].some(name => object.value === SH + name)) throw new Error("Use a SHACL Core node kind");
  }
  return graph;
}

export async function validateOntology(turtle: string, shapes: OntologyGraph, signal?: AbortSignal): Promise<ShaclReport> {
  return runOntologyWorker<ShaclReport>({ kind: "shacl", turtle, shapes: shapes.turtle }, signal);
}
