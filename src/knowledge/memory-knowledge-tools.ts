import { Type } from "typebox";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { PARAMETER_HELP } from "../../prompts/parameters.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { renderDirectoryIndex } from "./catalogue/knowledge-index.ts";
import { renderGeneratedFrontmatter } from "./okf/okf-frontmatter.ts";
import { validateOkf, type OkfValidationScope } from "./okf/okf-validation.ts";
import { resolveKnowledgePath } from "./publication/knowledge-storage.ts";
import { renderValidationToolResult } from "../presentation/validation-result.ts";
import { toOkfValidationViewModel } from "../presentation/view-models/validation.ts";

/** Generate OKF structure and validate saved files; native Pi tools write files. */
export function registerMemoryKnowledgeTools(registerTool: ExtensionAPI["registerTool"]): void {
  registerTool({
    name: TOOL_NAMES.generateOkfFrontmatter,
    label: "Generate OKF Frontmatter",
    executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.generateOkfFrontmatter].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.generateOkfFrontmatter].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.generateOkfFrontmatter].promptGuidelines,
    parameters: Type.Object({
      metadata: Type.Record(Type.String(), Type.Any(), {
        description: PARAMETER_HELP.knowledge.frontmatterMetadata,
      }),
    }),
    async execute(_id, params) {
      const frontmatter = renderGeneratedFrontmatter(params.metadata);
      return {
        content: [{ type: "text", text: frontmatter }],
        details: undefined,
      };
    },
  });
  registerTool({
    name: TOOL_NAMES.generateOkfDirectoryIndex,
    label: "Generate OKF Directory Index",
    executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.generateOkfDirectoryIndex].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.generateOkfDirectoryIndex].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.generateOkfDirectoryIndex].promptGuidelines,
    parameters: Type.Object({
      title: Type.String({ description: PARAMETER_HELP.knowledge.directoryIndexTitle }),
      root: Type.Boolean({ description: PARAMETER_HELP.knowledge.directoryIndexRoot }),
      entries: Type.Array(Type.Object({
        target: Type.String(),
        title: Type.String(),
        description: Type.String(),
      }), { description: PARAMETER_HELP.knowledge.directoryIndexEntries }),
    }),
    async execute(_id, params) {
      const markdown = renderDirectoryIndex(
        { title: params.title, entries: params.entries },
        params.root,
      );
      return {
        content: [{ type: "text", text: markdown }],
        details: undefined,
      };
    },
  });
  registerTool({
    name: TOOL_NAMES.validateOkf, label: "Validate Saved OKF", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.validateOkf].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.validateOkf].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.validateOkf].promptGuidelines,
    parameters: Type.Object({
      scope: Type.Union([Type.Literal("document"), Type.Literal("directory"), Type.Literal("catalogue")], { description: PARAMETER_HELP.knowledge.validationScope }),
      path: Type.Optional(Type.String({ description: PARAMETER_HELP.knowledge.validationPath })),
    }),
    async execute(_id, params) {
      const result = validateOkf(resolveKnowledgePath(), params.scope as OkfValidationScope, params.path);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        details: toOkfValidationViewModel(result),
      };
    },
    renderResult: renderValidationToolResult,
  });
}
