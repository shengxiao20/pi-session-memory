import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { knowledgePath, readKnowledgeText } from "../knowledge/catalogue/knowledge-layout.ts";
import { parseOntology, type OntologyGraph } from "./engine/ontology-graph.ts";

export interface StoredOntology { name: string; path: string; graph: OntologyGraph; shapes?: OntologyGraph; }
interface Publication { path: string; ino: number; dev: number; }

export function ontologyShapesPath(directory: string, filename: string): string {
  return ontologyFilePath(knowledgePath(ontologyDirectoryPath(directory), "shapes"), filename);
}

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
  return _publish(directory, filename, turtle).path;
}

/** Publish rules first and the data graph last. Roll back only this call's own rule file on failure. */
export function publishOntologyBundle(directory: string, filename: string, turtle: string, shapes?: string): { path: string; shapesPath?: string } {
  const rulePath = ontologyShapesPath(directory, filename);
  if (_entry(rulePath)) throw new Error(`An ontology rule file already exists: ${rulePath}`);
  let rules: Publication | undefined;
  try {
    if (shapes) rules = _publish(knowledgePath(directory, "shapes"), filename, shapes);
    return { path: _publish(directory, filename, turtle).path, ...(rules ? { shapesPath: rules.path } : {}) };
  } catch (error) {
    if (rules) {
      try { _rollback(rules); }
      catch (cleanup) { throw new AggregateError([error, cleanup], "Ontology publication and rollback failed"); }
    }
    throw error;
  }
}

function _publish(directory: string, filename: string, turtle: string): Publication {
  const path = ontologyFilePath(directory, filename);
  mkdirSync(directory, { recursive: true });
  _checkDirectory(directory);
  const temporary = join(directory, `.ontology-${randomUUID()}.tmp`);
  let published: Publication | undefined;
  try {
    writeFileSync(temporary, turtle, { encoding: "utf8", flag: "wx", mode: 0o600 });
    const { ino, dev } = lstatSync(temporary);
    linkSync(temporary, path);
    published = { path, ino, dev };
    unlinkSync(temporary);
    return published;
  } catch (error) {
    try {
      if (published) _rollback(published);
      if (_entry(temporary)) unlinkSync(temporary);
    } catch (cleanup) { throw new AggregateError([error, cleanup], "Ontology publication cleanup failed"); }
    throw error;
  }
}

function _rollback(receipt: Publication): void {
  const entry = lstatSync(receipt.path);
  if (entry.ino !== receipt.ino || entry.dev !== receipt.dev) throw new Error("Published ontology changed before rollback");
  unlinkSync(receipt.path);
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
  const shapesPath = knowledgePath(ontologyDirectoryPath(directory), `shapes/${name}`);
  const shapesEntry = _entry(shapesPath);
  if (shapesEntry && (!shapesEntry.isFile() || shapesEntry.isSymbolicLink())) throw new Error(`Use a regular ontology rule file: ${shapesPath}`);
  return { name, path, graph: parseOntology(readKnowledgeText(path)),
    ...(shapesEntry ? { shapes: parseOntology(readKnowledgeText(shapesPath)) } : {}) };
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
