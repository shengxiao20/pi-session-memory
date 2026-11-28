import { Type, type Static, type TSchema } from "typebox";
import { ONTOLOGY_BUILD_TOOLS, ONTOLOGY_SEARCH_TOOLS } from "./ontology-names.ts";

interface Operation { name: string; label: string; description: string; parameters: TSchema; }
const ruleRevision = Type.Integer({ minimum: 0, description: "Exact current rule proposal revision. Use 0 before the first proposal." });
const draftRevision = Type.Integer({ minimum: 0, description: "Exact current draft revision. Use 0 before the first draft; approved rules are still required." });
const currentRuleRevision = Type.Integer({ minimum: 1, description: "Exact current rule proposal revision returned by propose_ontology_constraints." });
const currentDraftRevision = Type.Integer({ minimum: 1, description: "Exact current draft revision returned by build_ontology or validate_ontology." });
const question = Type.String({ minLength: 1, description: "Complete user's ontology question in its original language." });
const limit = Type.Integer({ minimum: 1, maximum: 100, description: "Maximum returned rows or constructed triples, separate from file totals." });
const offset = Type.Integer({ minimum: 0, maximum: 1_000_000, description: "Skip this many generated-query rows. Use 0 for the first page." });
const entity = Type.String({ minLength: 1, description: "Exact absolute resource IRI or a prefix returned by catalogue." });
const objectOptions = { additionalProperties: false } as const;

/** Each public tool has only its own parameters. Nullable values represent two real domain choices. */
export const BUILD_OPERATIONS = {
  constraints: { name: ONTOLOGY_BUILD_TOOLS.constraints, label: "Propose ontology rules", description: "Propose user-supplied English SHACL Core constraints for separate native review. Ask about constraints first. Pass shapes=null only for an explicit no-rules proposal. Writes no files.",
    parameters: Type.Object({ revision: ruleRevision, summary: Type.String({ minLength: 1 }), shapes: Type.Union([Type.String({ minLength: 1, description: "Complete English SHACL Core Turtle." }), Type.Null()]) }, objectOptions) },
  review: { name: ONTOLOGY_BUILD_TOOLS.review, label: "Review ontology rules", description: "Ask for native user approval of the exact current rule proposal, including no-rules proposals. Requires interactive UI. Writes no files and does not approve publication.",
    parameters: Type.Object({ revision: currentRuleRevision }, objectOptions) },
  draft: { name: ONTOLOGY_BUILD_TOOLS.draft, label: "Build ontology", description: "Create or replace English RDF/Turtle from user context after native rule approval. Run approved SHACL constraints; retain editable failures and block their publication.",
    parameters: Type.Object({ revision: draftRevision, title: Type.String({ minLength: 1, maxLength: 200 }), context: Type.String({ minLength: 1, description: "Faithful English user context, at most 4000 UTF-8 bytes." }), turtle: Type.String({ minLength: 1, description: "Complete Turtle, at most 40 KB and 1500 lines." }) }, objectOptions) },
  validate: { name: ONTOLOGY_BUILD_TOOLS.validate, label: "Validate ontology", description: "Revalidate the current draft against approved current rules. Return a new draft revision and validation report; write no files. Zero targets means no data nodes were checked.",
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
  show: { name: ONTOLOGY_BUILD_TOOLS.show, label: "Preview ontology draft", description: "Open the current draft's read-only interactive browser graph. Requires TUI mode. Writes no ontology files and does not approve saving.",
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
  save: { name: ONTOLOGY_BUILD_TOOLS.save, label: "Save ontology", description: "Only after an explicit user save request, obtain separate native confirmation for the exact current conforming draft and destination. Publish new graph/rule files without overwriting existing files.",
    parameters: Type.Object({ revision: currentDraftRevision, filename: Type.String({ minLength: 1, description: "New lowercase kebab-case .ttl filename, without directories." }) }, objectOptions) },
  discard: { name: ONTOLOGY_BUILD_TOOLS.discard, label: "Discard ontology draft", description: "Discard the exact current draft only when requested. Close its preview; preserve approved rules, saved files and independent saved-file previews.",
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
} satisfies Record<string, Operation>;

export const SEARCH_OPERATIONS = {
  catalogue: { name: ONTOLOGY_SEARCH_TOOLS.catalogue, label: "Catalogue ontologies", description: "Discover local ontology files, prefixes, named graphs and a bounded resource catalogue. Return per-row sources and separate file triple totals. Read-only; no history recall, file writes or inference.",
    parameters: Type.Object({ question, offset, limit }, objectOptions) },
  find: { name: ONTOLOGY_SEARCH_TOOLS.find, label: "Find ontology resources", description: "Find resources with 1 to 12 English terms or exact identifiers. Return per-row named-graph provenance. Blank-node labels are scoped to this query. Read-only.",
    parameters: Type.Object({ question, entities: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 12 }), offset, limit }, objectOptions) },
  describe: { name: ONTOLOGY_SEARCH_TOOLS.describe, label: "Describe ontology resource", description: "Read recorded statements touching one exact resource IRI or catalogue-prefixed identifier. Return per-row sources. Use SPARQL for predicate filters or anchored blank-node inspection. Read-only.",
    parameters: Type.Object({ question, entity, offset, limit }, objectOptions) },
  relations: { name: ONTOLOGY_SEARCH_TOOLS.relations, label: "Read ontology relations", description: "Follow incoming/outgoing assertions and class definitions for one resource. Pass predicate=null for all relation predicates, or an exact predicate IRI/prefixed identifier to filter. Return per-row sources. Read-only.",
    parameters: Type.Object({ question, entity, direction: Type.Union([Type.Literal("out"), Type.Literal("in"), Type.Literal("both")]), predicate: Type.Union([Type.String({ minLength: 1 }), Type.Null()]), offset, limit }, objectOptions) },
  query: { name: ONTOLOGY_SEARCH_TOOLS.query, label: "Query ontology", description: "Execute local read-only SPARQL SELECT, ASK or CONSTRUCT. Put pagination inside SPARQL; limit caps returned evidence. Use returned named_graph values in GRAPH clauses for deliberate file scope. Sources describe the complete input scope, not per-row proof. Expression values and CONSTRUCT graphs are query-derived. No updates, SERVICE, FROM, unsupported extensions, remote requests, SHACL execution, history recall, file writes or RDF/OWL inference. Input: 1 MB; query: 12 KB; complete evidence: 200 KB; cancellable worker deadline: 5 seconds.",
    parameters: Type.Object({ question, sparql: Type.String({ minLength: 1, description: "Complete local SELECT, ASK or CONSTRUCT query; use LIMIT/OFFSET inside this query." }), limit }, objectOptions) },
} satisfies Record<string, Operation>;

type BuildOperations = typeof BUILD_OPERATIONS;
export type OntologyBuildArgs = { [K in keyof BuildOperations]: Static<BuildOperations[K]["parameters"]> & { action: K } }[keyof BuildOperations];
