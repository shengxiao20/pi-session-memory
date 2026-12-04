import { Type } from "typebox";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { PARAMETER_HELP } from "../../prompts/parameters.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { validateOkf, type OkfValidationScope } from "./okf/okf-validation.ts";
import { resolveKnowledgePath } from "./publication/knowledge-storage.ts";

/** Expose read-only OKF validation; native Pi tools edit the selected files. */
export function registerMemoryKnowledgeTools(registerTool: ExtensionAPI["registerTool"]): void {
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
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], details: result };
    },
  });
}
