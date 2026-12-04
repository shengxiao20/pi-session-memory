import { parseOntology, type OntologyGraph } from "./engine/ontology-graph.ts";
import { ontologyFilePath, publishOntologyBundle } from "./ontology-storage.ts";
import { parseConstraints, validateOntology, type OntologyConstraints, type ShaclReport } from "./engine/ontology-constraints.ts";

export interface OntologyDraft {
  revision: number;
  title: string;
  context: string;
  graph: OntologyGraph;
  constraints: OntologyConstraints;
  validation?: ShaclReport;
  savedPath?: string;
  shapesPath?: string;
}
export type OntologySaveResult = { status: "cancelled"; revision: number } |
  { status: "saved"; revision: number; path: string; shapesPath?: string };

/** Session-local revisions and approvals. Rules and file publication require separate confirmations. */
export class OntologyDrafts {
  private draft?: OntologyDraft;
  private constraints?: OntologyConstraints;
  private nextRevision = 1;
  private nextConstraintsRevision = 1;
  private generation = 0;

  current(): OntologyDraft | undefined { return this.draft && this._snapshot(this.draft); }
  currentConstraints(): OntologyConstraints | undefined { return this.constraints && this._rulesSnapshot(this.constraints); }

  async proposeConstraints(expectedRevision: number, summary: string, turtle?: string, signal?: AbortSignal): Promise<OntologyConstraints> {
    this._requireRulesRevision(expectedRevision);
    const generation = this.generation;
    if (!summary.trim() || Buffer.byteLength(summary, "utf8") > 4_000) throw new Error("Provide a rule summary with 1 to 4000 bytes");
    const graph = turtle === undefined ? undefined : parseConstraints(turtle);
    if (graph) await validateOntology("", graph, signal);
    signal?.throwIfAborted();
    if (this.generation !== generation) throw new Error("The ontology session changed during rule preparation");
    this._requireRulesRevision(expectedRevision);
    this.constraints = { revision: this.nextConstraintsRevision++, summary: summary.trim(), approved: false, graph };
    return this._rulesSnapshot(this.constraints);
  }

  async reviewConstraints(revision: number, approve: (rules: OntologyConstraints) => Promise<boolean>, signal?: AbortSignal): Promise<OntologyConstraints> {
    this._requireRulesRevision(revision);
    if (!this.constraints) throw new Error("Propose the user-provided rules before review");
    const candidate = this.constraints;
    signal?.throwIfAborted();
    const approved = await approve(this._rulesSnapshot(candidate));
    signal?.throwIfAborted();
    if (this.constraints !== candidate) throw new Error("The rules changed during review");
    candidate.approved = approved;
    return this._rulesSnapshot(candidate);
  }

  async replace(expectedRevision: number, title: string, context: string, turtle: string, signal?: AbortSignal): Promise<OntologyDraft> {
    this._requireDraftRevision(expectedRevision);
    const rules = this._approvedRules();
    if (!title.trim() || title.length > 200) throw new Error("Provide a title with 1 to 200 characters");
    if (!context.trim() || Buffer.byteLength(context, "utf8") > 4_000) throw new Error("Provide user context with 1 to 4000 bytes");
    const graph = parseOntology(turtle);
    const validation = rules.graph ? await validateOntology(graph.turtle, rules.graph, signal) : undefined;
    signal?.throwIfAborted();
    this._requireDraftRevision(expectedRevision);
    if (this._approvedRules() !== rules) throw new Error("The rules changed during validation");
    this.draft = { revision: this.nextRevision++, title: title.trim(), context, graph, constraints: this._rulesSnapshot(rules), validation };
    return this._snapshot(this.draft);
  }

  require(revision: number): OntologyDraft {
    if (!this.draft || this.draft.revision !== revision) throw new Error("The requested ontology draft revision is unavailable");
    return this._snapshot(this.draft);
  }
  reset(): void { this.generation++; this.draft = undefined; this.constraints = undefined; }
  discard(revision: number): void { this.require(revision); this.draft = undefined; }

  async save(revision: number, directory: string, filename: string,
    approve: (draft: OntologyDraft, path: string) => Promise<boolean>, signal?: AbortSignal): Promise<OntologySaveResult> {
    const draft = this.require(revision);
    this._requireValidated(draft);
    const path = ontologyFilePath(directory, filename);
    signal?.throwIfAborted();
    const approved = await approve(this._snapshot(draft), path);
    signal?.throwIfAborted();
    this._requireValidated(this.require(revision));
    if (!approved) return { status: "cancelled", revision };
    const saved = publishOntologyBundle(directory, filename, draft.graph.turtle, draft.constraints.graph?.turtle);
    this.draft!.savedPath = saved.path;
    this.draft!.shapesPath = saved.shapesPath;
    return { status: "saved", revision, ...saved };
  }

  private _approvedRules(): OntologyConstraints {
    if (!this.constraints?.approved) throw new Error("Ask about user constraints, propose the rules, and obtain explicit rule approval before building");
    return this.constraints;
  }
  private _requireValidated(draft: OntologyDraft): void {
    if (this._approvedRules().revision !== draft.constraints.revision) throw new Error("Rebuild the draft against the approved current rules");
    if (draft.validation && !draft.validation.conforms) throw new Error("SHACL validation failed; correct the draft before saving");
  }
  private _requireRulesRevision(revision: number): void {
    if (revision !== (this.constraints?.revision ?? 0)) throw new Error("Read the current constraint revision before changing the rules");
  }
  private _requireDraftRevision(revision: number): void {
    if (revision !== (this.draft?.revision ?? 0)) throw new Error("Read the current draft revision before replacing it");
  }
  private _rulesSnapshot(rules: OntologyConstraints): OntologyConstraints {
    return { ...rules, graph: rules.graph && parseOntology(rules.graph.turtle) };
  }
  private _snapshot(draft: OntologyDraft): OntologyDraft {
    return { ...draft, graph: parseOntology(draft.graph.turtle), constraints: this._rulesSnapshot(draft.constraints),
      validation: draft.validation && structuredClone(draft.validation) };
  }
}
