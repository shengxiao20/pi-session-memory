import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseOntology } from "./engine/ontology-graph.ts";
import { parseConstraints, validateOntology, type ShaclReport } from "./engine/ontology-constraints.ts";

export interface OntologyFileTarget { path: string; shapes?: string | null; }
export interface OntologyFileResult {
  path: string;
  valid: boolean;
  triples?: number;
  shapes?: string;
  validation?: ShaclReport;
  error?: string;
}
export interface OntologyFilesReport {
  checked: number;
  valid: boolean;
  results: OntologyFileResult[];
}

/** Validate caller-selected Turtle files without writing or imposing a storage root. */
export async function validateOntologyFiles(
  files: OntologyFileTarget[],
  signal?: AbortSignal,
): Promise<OntologyFilesReport> {
  if (!files.length) throw new Error("Provide at least one Turtle file");
  const results: OntologyFileResult[] = [];
  for (const target of files) {
    signal?.throwIfAborted();
    const path = resolve(target.path);
    try {
      if (!path.toLowerCase().endsWith(".ttl")) throw new Error("Target must be a .ttl file");
      const stat = statSync(path);
      if (!stat.isFile()) throw new Error("Target is not a file");
      const graph = parseOntology(readFileSync(path, "utf8"));
      const result: OntologyFileResult = { path, valid: true, triples: graph.quads.length };
      if (target.shapes) {
        const shapes = resolve(target.shapes);
        if (!statSync(shapes).isFile()) throw new Error(`SHACL target is not a file: ${shapes}`);
        const shapeGraph = parseConstraints(readFileSync(shapes, "utf8"));
        result.shapes = shapes;
        result.validation = await validateOntology(graph.turtle, shapeGraph, signal);
        result.valid = result.validation.conforms;
      }
      results.push(result);
    } catch (error) {
      results.push({ path, valid: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { checked: results.length, valid: results.every(result => result.valid), results };
}
