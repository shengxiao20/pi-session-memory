import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knowledgePath, readKnowledgeText } from "../knowledge/knowledge-layout.ts";
import { parseOntology, type OntologyGraph } from "./ontology-graph.ts";

export interface StoredOntology { name: string; path: string; graph: OntologyGraph; }

/** Validate an absolute managed directory without creating it. */
export function ontologyDirectoryPath(directory: string): string {
  const path = knowledgePath(directory, "");
  _checkDirectory(path);
  return path;
}

export function ontologyFilePath(directory: string, filename: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.ttl$/.test(filename)) {
    throw new Error("Use a lowercase kebab-case .ttl filename, without directories");
  }
  return knowledgePath(ontologyDirectoryPath(directory), filename);
}

/** Called only inside an approved save. Publish complete bytes exclusively; preserve existing files. */
export function publishOntology(directory: string, filename: string, turtle: string): string {
  const path = ontologyFilePath(directory, filename);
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
export function readOntologies(directory: string): StoredOntology[] {
  const path = knowledgePath(directory, "");
  if (!_checkDirectory(path)) return [];
  return readdirSync(path).filter(name => name.endsWith(".ttl")).sort().map(name => readOntology(path, name));
}

/** Re-read a selected file inside its managed directory. File and parsing errors surface. */
export function readOntology(directory: string, name: string): StoredOntology {
  if (!name.endsWith(".ttl")) throw new Error("Select a .ttl ontology file");
  const path = knowledgePath(ontologyDirectoryPath(directory), name);
  const entry = lstatSync(path);
  if (!entry.isFile() || entry.isSymbolicLink()) throw new Error(`Use a regular ontology file: ${path}`);
  return { name, path, graph: parseOntology(readKnowledgeText(path)) };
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
