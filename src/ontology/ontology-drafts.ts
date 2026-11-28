import { parseOntology, type OntologyGraph } from "./ontology-graph.ts";
import { ontologyFilePath, publishOntology } from "./ontology-storage.ts";

export interface OntologyDraft {
  revision: number;
  title: string;
  context: string;
  graph: OntologyGraph;
  savedPath?: string;
}

export type OntologySaveResult = { status: "cancelled"; revision: number } | { status: "saved"; revision: number; path: string };

/** One in-memory draft per active session. Neither revisions nor approval are restored from transcripts. */
export class OntologyDrafts {
  private draft?: OntologyDraft;
  private nextRevision = 1;

  current(): OntologyDraft | undefined { return this.draft && this._snapshot(this.draft); }

  replace(expectedRevision: number, title: string, context: string, turtle: string): OntologyDraft {
    if (expectedRevision !== (this.draft?.revision ?? 0)) throw new Error("Read the current draft revision before replacing it");
    if (!title.trim() || title.length > 200) throw new Error("Provide a title with 1 to 200 characters");
    if (!context.trim() || Buffer.byteLength(context, "utf8") > 4_000) throw new Error("Provide user context with 1 to 4000 bytes");
    const graph = parseOntology(turtle);
    this.draft = { revision: this.nextRevision++, title: title.trim(), context, graph };
    return this._snapshot(this.draft);
  }

  require(revision: number): OntologyDraft {
    if (!this.draft || this.draft.revision !== revision) throw new Error("The requested ontology draft revision is unavailable");
    return this._snapshot(this.draft);
  }

  reset(): void { this.draft = undefined; }

  discard(revision: number): void { this.require(revision); this.reset(); }

  async save(revision: number, directory: string, filename: string,
    approve: (draft: OntologyDraft, path: string) => Promise<boolean>, signal?: AbortSignal): Promise<OntologySaveResult> {
    const draft = this.require(revision);
    const path = ontologyFilePath(directory, filename);
    signal?.throwIfAborted();
    const approved = await approve(this._snapshot(draft), path);
    signal?.throwIfAborted();
    this.require(revision);
    if (!approved) return { status: "cancelled", revision };
    const saved = publishOntology(directory, filename, draft.graph.turtle);
    this.draft!.savedPath = saved;
    return { status: "saved", revision, path: saved };
  }

  private _snapshot(draft: OntologyDraft): OntologyDraft {
    // N3 terms have methods. Parse independent copies rather than cloning their prototypes away.
    return { ...draft, graph: parseOntology(draft.graph.turtle) };
  }
}
