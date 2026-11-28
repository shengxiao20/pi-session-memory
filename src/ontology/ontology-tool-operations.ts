import { Type, type Static, type TSchema } from "typebox";
import { ONTOLOGY_OPERATION_DESCRIPTIONS, ONTOLOGY_PARAMETER_HELP } from "../../prompts/ontology.ts";
import { ONTOLOGY_BUILD_TOOLS, ONTOLOGY_SEARCH_TOOLS } from "./ontology-names.ts";

interface Operation { name: string; label: string; description: string; parameters: TSchema; }
const ruleRevision = Type.Integer({ minimum: 0, description: ONTOLOGY_PARAMETER_HELP.ruleRevision });
const draftRevision = Type.Integer({ minimum: 0, description: ONTOLOGY_PARAMETER_HELP.draftRevision });
const currentRuleRevision = Type.Integer({ minimum: 1, description: ONTOLOGY_PARAMETER_HELP.currentRuleRevision });
const currentDraftRevision = Type.Integer({ minimum: 1, description: ONTOLOGY_PARAMETER_HELP.currentDraftRevision });
const question = Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.question });
const limit = Type.Integer({ minimum: 1, maximum: 100, description: ONTOLOGY_PARAMETER_HELP.limit });
const offset = Type.Integer({ minimum: 0, maximum: 1_000_000, description: ONTOLOGY_PARAMETER_HELP.offset });
const entity = Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.entity });
const objectOptions = { additionalProperties: false } as const;

/** Each public tool has only its own parameters. Nullable values represent two real domain choices. */
export const BUILD_OPERATIONS = {
  constraints: { name: ONTOLOGY_BUILD_TOOLS.constraints, label: "Propose ontology rules", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.constraints,
    parameters: Type.Object({ revision: ruleRevision, summary: Type.String({ minLength: 1 }), shapes: Type.Union([Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.shapes }), Type.Null()]) }, objectOptions) },
  review: { name: ONTOLOGY_BUILD_TOOLS.review, label: "Review ontology rules", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.review,
    parameters: Type.Object({ revision: currentRuleRevision }, objectOptions) },
  draft: { name: ONTOLOGY_BUILD_TOOLS.draft, label: "Build ontology", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.draft,
    parameters: Type.Object({ revision: draftRevision, title: Type.String({ minLength: 1, maxLength: 200 }), context: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.context }), turtle: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.turtle }) }, objectOptions) },
  validate: { name: ONTOLOGY_BUILD_TOOLS.validate, label: "Validate ontology", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.validate,
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
  show: { name: ONTOLOGY_BUILD_TOOLS.show, label: "Preview ontology draft", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.show,
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
  save: { name: ONTOLOGY_BUILD_TOOLS.save, label: "Save ontology", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.save,
    parameters: Type.Object({ revision: currentDraftRevision, filename: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.filename }) }, objectOptions) },
  discard: { name: ONTOLOGY_BUILD_TOOLS.discard, label: "Discard ontology draft", description: ONTOLOGY_OPERATION_DESCRIPTIONS.build.discard,
    parameters: Type.Object({ revision: currentDraftRevision }, objectOptions) },
} satisfies Record<string, Operation>;

export const SEARCH_OPERATIONS = {
  catalogue: { name: ONTOLOGY_SEARCH_TOOLS.catalogue, label: "Catalogue ontologies", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.catalogue,
    parameters: Type.Object({ question, offset, limit }, objectOptions) },
  find: { name: ONTOLOGY_SEARCH_TOOLS.find, label: "Find ontology resources", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.find,
    parameters: Type.Object({ question, entities: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 12 }), offset, limit }, objectOptions) },
  describe: { name: ONTOLOGY_SEARCH_TOOLS.describe, label: "Describe ontology resource", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.describe,
    parameters: Type.Object({ question, entity, offset, limit }, objectOptions) },
  relations: { name: ONTOLOGY_SEARCH_TOOLS.relations, label: "Read ontology relations", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.relations,
    parameters: Type.Object({ question, entity, direction: Type.Union([Type.Literal("out"), Type.Literal("in"), Type.Literal("both")]), predicate: Type.Union([Type.String({ minLength: 1 }), Type.Null()]), offset, limit }, objectOptions) },
  query: { name: ONTOLOGY_SEARCH_TOOLS.query, label: "Query ontology", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.query,
    parameters: Type.Object({ question, sparql: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.sparql }), limit }, objectOptions) },
} satisfies Record<string, Operation>;

type BuildOperations = typeof BUILD_OPERATIONS;
export type OntologyBuildArgs = { [K in keyof BuildOperations]: Static<BuildOperations[K]["parameters"]> & { action: K } }[keyof BuildOperations];
