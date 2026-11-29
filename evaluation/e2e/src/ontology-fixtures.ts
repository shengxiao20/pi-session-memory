import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtureRoot = fileURLToPath(new URL("../fixtures/ontologies/", import.meta.url));

/** Copy declared ontology inputs into the isolated knowledge directory. */
export function prepareOntologyFixtures(files: readonly string[], directory: string): void {
  for (const file of files) {
    if (!/^[a-z0-9][a-z0-9-]*\.ttl$/.test(file)) throw new Error("Ontology fixtures require a local TTL filename");
  }
  mkdirSync(directory, { recursive: true });
  for (const file of files) copyFileSync(join(fixtureRoot, file), join(directory, file));
}
