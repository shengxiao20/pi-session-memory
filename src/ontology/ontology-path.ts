import { knowledgePath } from "../knowledge/catalogue/knowledge-layout.ts";
import { resolveKnowledgePath } from "../knowledge/publication/knowledge-storage.ts";
import { getSessionMemoryConfig, type SessionMemoryConfig } from "../settings/config.ts";
import { ONTOLOGY_DIRECTORY } from "./ontology-names.ts";
import { ontologyDirectoryPath } from "./ontology-storage.ts";

/** Resolve shared TTL storage without creating directories or changing existing files. */
export function resolveOntologyPath(config: SessionMemoryConfig = getSessionMemoryConfig()): string {
  const directory = config.ontologyPath ?? knowledgePath(resolveKnowledgePath(config), ONTOLOGY_DIRECTORY);
  return ontologyDirectoryPath(directory);
}
