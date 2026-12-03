export const ONTOLOGY_TOOL_NAME = "build_ontology";
export const ONTOLOGY_SEARCH_COMMAND = "search-ontology";
export const ONTOLOGY_PREVIEW_COMMAND = "preview-ontology";
export const ONTOLOGY_SEARCH_TOOL_NAME = "search_ontology";
export const ONTOLOGY_DIRECTORY = "ontologies";
export const ONTOLOGY_VALIDATE_TOOL = "validate_ontology";
export const ONTOLOGY_BUILD_TOOLS = {
  constraints: "propose_ontology_constraints", review: "review_ontology_constraints", draft: ONTOLOGY_TOOL_NAME,
  validate: ONTOLOGY_VALIDATE_TOOL, show: "show_ontology", save: "save_ontology", discard: "discard_ontology",
} as const;
export const ONTOLOGY_SEARCH_TOOLS = {
  catalogue: "search_ontology_catalogue", find: "search_ontology_find", describe: "search_ontology_describe",
  relations: "search_ontology_relations", query: ONTOLOGY_SEARCH_TOOL_NAME,
} as const;
