import { Type } from "typebox";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { PARAMETER_HELP } from "../../prompts/parameters.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { inspectMemoryKnowledge, readMemoryKnowledge, KNOWLEDGE_FIRST_NOTICE } from "./memory-knowledge.ts";
import { meetingConclusionSchema } from "./meeting-conclusion-schema.ts";
import { withKnowledgeMutation } from "./knowledge-publication.ts";
import { resolveKnowledgePath } from "./knowledge-storage.ts";
import { validateOkf, type OkfValidationScope } from "./okf-validation.ts";
import type { MeetingConclusion, writeTranscriptMinutes } from "./meeting-minutes.ts";
interface SavedKnowledgeOutput {
  reuse(): void;
  save(question: string, conclusion: MeetingConclusion, meetingId?: string, knowledgeRoot?: string): ReturnType<typeof writeTranscriptMinutes>;
  saveContext(question: string, context: string, conclusion: MeetingConclusion, meetingId?: string, knowledgeRoot?: string): ReturnType<typeof writeTranscriptMinutes>;
}

/** Expose metadata-first reading and OKF writing through the shared publication module. */
export function registerMemoryKnowledgeTools(registerTool: ExtensionAPI["registerTool"], output: SavedKnowledgeOutput): void {
  registerTool({
    name: TOOL_NAMES.inspectMemoryKnowledge, label: "Inspect Saved OKF Directory", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.inspectMemoryKnowledge].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.inspectMemoryKnowledge].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.inspectMemoryKnowledge].promptGuidelines,
    parameters: Type.Object({ directory: Type.Optional(Type.String({ description: PARAMETER_HELP.knowledge.directory })) }),
    async execute(_id, params) {
      const result = inspectMemoryKnowledge(params.directory);
      return { content: [{ type: "text", text: `${JSON.stringify(result, null, 2)}\n\n${KNOWLEDGE_FIRST_NOTICE}` }], details: result };
    },
  });
  registerTool({
    name: TOOL_NAMES.validateOkf, label: "Validate Saved OKF", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.validateOkf].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.validateOkf].promptSnippet,
    parameters: Type.Object({
      scope: Type.Union([Type.Literal("document"), Type.Literal("directory"), Type.Literal("catalogue")], { description: PARAMETER_HELP.knowledge.validationScope }),
      path: Type.Optional(Type.String({ description: PARAMETER_HELP.knowledge.validationPath })),
    }),
    async execute(_id, params) {
      const result = validateOkf(resolveKnowledgePath(), params.scope as OkfValidationScope, params.path);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], details: result };
    },
  });
  registerTool({
    name: TOOL_NAMES.readMemoryKnowledge, label: "Read Saved OKF Meeting", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.readMemoryKnowledge].description,
    parameters: Type.Object({ meeting_id: Type.String({ minLength: 1 }) }),
    async execute(_id, params) {
      const result = readMemoryKnowledge(params.meeting_id);
      output.reuse();
      return _documentResult(result);
    },
  });
  registerTool({
    name: TOOL_NAMES.finishMemoryRecall, label: "Save Recall OKF Conclusion", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.finishMemoryRecall].description,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.finishMemoryRecall].promptGuidelines,
    parameters: Type.Object({
      question: Type.String({ minLength: 1, description: PARAMETER_HELP.knowledge.reviewQuestion }), conclusion: meetingConclusionSchema,
      meeting_id: Type.Optional(Type.Union([
        Type.String({ minLength: 1, description: PARAMETER_HELP.knowledge.updateMeetingId }),
        Type.Null(),
      ])),
    }),
    async execute(_id, params, signal) {
      const meetingId = params.meeting_id ?? undefined;
      return _saveDocument(meetingId, root => output.save(params.question, params.conclusion, meetingId, root), signal);
    },
  });
  registerTool({
    name: TOOL_NAMES.writeOkf, label: "Save Current Context as OKF", executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.writeOkf].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.writeOkf].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.writeOkf].promptGuidelines,
    parameters: Type.Object({
      question: Type.String({ minLength: 1, description: PARAMETER_HELP.knowledge.writeQuestion }),
      context: Type.String({ minLength: 1, description: PARAMETER_HELP.knowledge.writeContext }),
      conclusion: meetingConclusionSchema,
      meeting_id: Type.Optional(Type.Union([
        Type.String({ minLength: 1, description: PARAMETER_HELP.knowledge.updateMeetingId }),
        Type.Null(),
      ])),
    }),
    async execute(_id, params, signal) {
      const meetingId = params.meeting_id ?? undefined;
      return _saveDocument(meetingId, root => output.saveContext(params.question, params.context, params.conclusion, meetingId, root), signal);
    },
  });
}

function _saveDocument<T extends { markdown: string }>(meetingId: string | undefined, operation: (root: string) => T, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const root = resolveKnowledgePath();
  return withKnowledgeMutation(root, meetingId, () => {
    signal?.throwIfAborted();
    return _documentResult(operation(root));
  });
}

function _documentResult<T extends { markdown: string }>(result: T) {
  return { content: [{ type: "text" as const, text: result.markdown }], details: result };
}
