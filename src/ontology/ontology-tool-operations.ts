import { Type, type TSchema } from "typebox";
import { ONTOLOGY_OPERATION_DESCRIPTIONS, ONTOLOGY_PARAMETER_HELP } from "../../prompts/ontology.ts";
import { ONTOLOGY_SEARCH_TOOLS, ONTOLOGY_VALIDATE_TOOL } from "./ontology-names.ts";

interface Operation { name: string; label: string; description: string; parameters: TSchema; }
const limit = Type.Integer({ minimum: 1, maximum: 100, description: ONTOLOGY_PARAMETER_HELP.limit });
const offset = Type.Integer({ minimum: 0, maximum: 1_000_000, description: ONTOLOGY_PARAMETER_HELP.offset });
const entity = Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.entity });
const objectOptions = { additionalProperties: false } as const;

/** Each public tool has only its own parameters. Nullable values represent two real domain choices. */
export const VALIDATE_OPERATION = {
  name: ONTOLOGY_VALIDATE_TOOL,
  label: "Validate Turtle files",
  description: ONTOLOGY_OPERATION_DESCRIPTIONS.validate,
  parameters: Type.Object({
    files: Type.Array(Type.Object({
      path: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.filePath }),
      shapes: Type.Union([Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.shapesPath }), Type.Null()]),
    }, objectOptions), { minItems: 1 }),
  }, objectOptions),
} satisfies Operation;

export const SEARCH_OPERATIONS = {
  catalogue: { name: ONTOLOGY_SEARCH_TOOLS.catalogue, label: "Catalogue ontologies", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.catalogue,
    parameters: Type.Object({ offset, limit }, objectOptions) },
  find: { name: ONTOLOGY_SEARCH_TOOLS.find, label: "Find ontology resources", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.find,
    parameters: Type.Object({ entities: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 12 }), offset, limit }, objectOptions) },
  describe: { name: ONTOLOGY_SEARCH_TOOLS.describe, label: "Describe ontology resource", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.describe,
    parameters: Type.Object({ entity, offset, limit }, objectOptions) },
  relations: { name: ONTOLOGY_SEARCH_TOOLS.relations, label: "Read ontology relations", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.relations,
    parameters: Type.Object({ entity, direction: Type.Union([Type.Literal("out"), Type.Literal("in"), Type.Literal("both")]), predicate: Type.Union([Type.String({ minLength: 1 }), Type.Null()]), offset, limit }, objectOptions) },
  query: { name: ONTOLOGY_SEARCH_TOOLS.query, label: "Query ontology", description: ONTOLOGY_OPERATION_DESCRIPTIONS.search.query,
    parameters: Type.Object({ sparql: Type.String({ minLength: 1, description: ONTOLOGY_PARAMETER_HELP.sparql }), limit }, objectOptions) },
} satisfies Record<string, Operation>;
