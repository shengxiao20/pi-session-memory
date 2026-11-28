import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { knowledgePath, readKnowledgeText } from "../knowledge/knowledge-layout.ts";
import { parseOntology, type OntologyGraph } from "./ontology-graph.ts";
import { ONTOLOGY_DIRECTORY } from "./ontology-names.ts";

export interface StoredOntology { name: string; path: string; graph: OntologyGraph; }

export function ontologyFilePath(root: string, filename: string): string {
  if (!isAbsolute(root)) throw new Error("The knowledge root must be absolute");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.ttl$/.test(filename)) {
    throw new Error("Use a lowercase kebab-case .ttl filename, without directories");
  }
  return knowledgePath(root, `${ONTOLOGY_DIRECTORY}/${filename}`);
}

/** Called only inside an approved save. Publish complete bytes exclusively; preserve existing files. */
export function publishOntology(root: string, filename: string, turtle: string): string {
  const path = ontologyFilePath(root, filename);
  const directory = knowledgePath(root, ONTOLOGY_DIRECTORY);
  _checkDirectory(directory);
  mkdirSync(directory, { recursive: true });
  _checkDirectory(directory);
  const temporary = join(directory, `.ontology-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, turtle, { encoding: "utf8", flag: "wx", mode: 0o600 });
    linkSync(temporary, path);
  } finally {
    // Cleanup is limited to this publication's temporary file; cleanup errors surface.
    if (_entry(temporary)) unlinkSync(temporary);
  }
  return path;
}

/** Read only regular .ttl files from the explicit ontology directory. Missing directories are empty libraries. */
export function readOntologies(root: string): StoredOntology[] {
  if (!isAbsolute(root)) throw new Error("The knowledge root must be absolute");
  const directory = knowledgePath(root, ONTOLOGY_DIRECTORY);
  if (!_checkDirectory(directory)) return [];
  return readdirSync(directory).filter(name => name.endsWith(".ttl")).sort().map(name => {
    const path = join(directory, name);
    const entry = lstatSync(path);
    if (!entry.isFile() || entry.isSymbolicLink()) throw new Error(`Use a regular ontology file: ${path}`);
    return { name, path, graph: parseOntology(readKnowledgeText(path)) };
  });
}

function _entry(path: string): ReturnType<typeof lstatSync> | undefined {
  try { return lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function _checkDirectory(directory: string): boolean {
  const entry = _entry(directory);
  if (!entry) return false;
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`Use a regular ontology directory: ${directory}`);
  return true;
}
