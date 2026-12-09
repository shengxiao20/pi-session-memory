import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { toAgentConsultationStart } from "../contracts/agent/consultation.ts";
import { RUNTIME_CONTEXT_PREFIX } from "../settings/tool-config-context.ts";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { fetchTurnContext } from "../history/fetch-turn-context.ts";
import { formatRecallResults, recallTurns } from "./retriever.ts";
import { selectRecallMode } from "./recall-mode.ts";
import {
  MemoryOutput,
  OKF_OUTPUT_NOTICE,
} from "../presentation/memory-output.ts";
import { recallSequentially } from "./recall-workflow.ts";
import {
  formatProjectRecallResults,
  recallProjectMemory,
} from "./project-retriever.ts";
import { validateRecallQuery } from "./recall-query.ts";
import {
  getSessionMemoryConfig,
  getDiscussionConfiguration,
} from "../settings/config.ts";
import type { ConsultationRuntime } from "../consultation/consultation-runtime.ts";
import type { ConsultationPresentation } from "../presentation/consultation-presentation.ts";
import { consultationGuidance } from "../presentation/consultation-guidance.ts";
import type { JevRuntime } from "../relevance/jev-runtime.ts";
import { reviewRecallWithJev } from "../relevance/recall-review.ts";
import {
  consultationResponse,
  discussionFallbackResponse,
  fetchedSessionHeader,
  fetchedTurnText,
  formatJevFilteredOut,
  globalRecallTitle,
  jevSummary,
  NO_ADDITIONAL_PROJECT_TURNS,
  NO_PERSISTED_TURNS,
  NO_PROJECT_DISCOVERY_WITHOUT_ENTITIES,
  projectRecallTitle,
  recallEvidenceResponse,
  RECALL_MODE_CANCELLED,
  recallStageText,
} from "../../prompts/recall-responses.ts";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { PARAMETER_HELP } from "../../prompts/parameters.ts";

/** Register indexed-history recall, filtered-evidence review, and turn fetching. */
export function registerRecallTools(
  registerTool: ExtensionAPI["registerTool"],
  output: MemoryOutput,
  jevRuntime: JevRuntime,
  consultationRuntime: ConsultationRuntime,
  consultationPresentation: ConsultationPresentation,
): void {
  registerTool({
    name: TOOL_NAMES.recallMemory,
    label: "Recall History · Global → Project",
    executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.recallMemory].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.recallMemory].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.recallMemory].promptGuidelines,
    parameters: Type.Object({
      entities: Type.Optional(
        Type.Array(
          Type.String({
            minLength: 1,
            description: PARAMETER_HELP.recall.entities,
          }),
          { minItems: 1 },
        ),
      ),
      from_date: Type.Optional(
        Type.String({
          minLength: 1,
          description: PARAMETER_HELP.recall.fromDate,
        }),
      ),
      to_date: Type.Optional(
        Type.String({
          minLength: 1,
          description: PARAMETER_HELP.recall.toDate,
        }),
      ),
      question: Type.String({
        minLength: 1,
        description: PARAMETER_HELP.recall.question,
      }),
    }),
    async execute(_id, options, signal, update, ctx) {
      const configuredMode = getSessionMemoryConfig().recallMode;
      // The workflow owns stage order, review, and exact turn-ID deduplication.
      const { dateWindow, global, project } = await recallSequentially(
        options,
        (question, results, progress) =>
          reviewRecallWithJev(jevRuntime, question, results, progress),
        (progress) =>
          update?.({
            content: [{ type: "text", text: progress.message }],
            details: progress,
          }),
      );
      const formatOptions = {
        entities: options.entities,
        ...dateWindow,
      };
      const globalText = recallStageText(
        globalRecallTitle(global.results.length),
        global.stats,
        formatRecallResults(global.results, formatOptions),
      );
      const projectResultsText = !options.entities?.length
        ? NO_PROJECT_DISCOVERY_WITHOUT_ENTITIES
        : project.results.length
          ? formatProjectRecallResults(project, formatOptions)
          : NO_ADDITIONAL_PROJECT_TURNS;
      const projectText = recallStageText(
        projectRecallTitle(project.results.length, project.duplicatesRemoved),
        project.stats,
        projectResultsText,
      );
      let mode = await selectRecallMode(
        configuredMode,
        { global: global.results.length, project: project.results.length },
        ctx,
        signal,
      );
      let fallbackReason: string | undefined;
      if (mode === undefined)
        return {
          content: [{ type: "text", text: RECALL_MODE_CANCELLED }],
          details: { mode: "cancelled", configuredMode, returnedResults: 0 },
        };
      // Participants receive historical sessions; transcript mode exposes rows.
      if (mode === "discussion") {
        const consultation = await consultationRuntime.start(
          [...global.results, ...project.results],
          options.question,
          ctx,
          signal,
        );
        if (consultation.status === "no_eligible_sessions") {
          mode = "normal";
          fallbackReason = consultation.reason;
        } else {
          if (consultation.status === "active") {
            output.startDiscussion(options.question);
          }
          consultationPresentation.remember(consultation);
          return {
            content: [
              {
                type: "text" as const,
                text: consultationResponse(
                  JSON.stringify(toAgentConsultationStart(consultation), null, 2),
                  consultationGuidance(consultation.consultation_id),
                ),
              },
            ],
            details: {
              mode: "consultation",
              configuredMode,
              recallMode: mode,
              consultation,
            },
          };
        }
      }
      output.addTranscript(
        [...global.results, ...project.results],
        options.question,
      );
      const fallbackNotice = fallbackReason
        ? discussionFallbackResponse(fallbackReason)
        : undefined;
      if (fallbackNotice && ctx.mode === "tui" && ctx.hasUI) {
        ctx.ui.notify(
          "Discussion found no eligible historical sessions; showing transcript results.",
          "warning",
        );
      }
      return {
        content: [
          ...(fallbackNotice
            ? [{ type: "text" as const, text: fallbackNotice }]
            : []),
          { type: "text" as const, text: globalText },
          {
            type: "text" as const,
            text: recallEvidenceResponse(
              projectText,
              OKF_OUTPUT_NOTICE,
              JSON.stringify(output.sourceIds()),
            ),
          },
        ],
        details: {
          mode: "transcript",
          configuredMode,
          recallMode: mode,
          fallbackReason,
          dateWindow:
            dateWindow.fromDate || dateWindow.toDate ? dateWindow : undefined,
          returnedResults: global.results.length + project.results.length,
          global: {
            returnedResults: global.results.length,
            results: global.results,
            jev: global.stats,
            jevFilteredOut: global.filteredOut,
          },
          project: {
            totalSessions: project.sessions.length,
            returnedResults: project.results.length,
            sessions: project.sessions,
            results: project.results,
            duplicatesRemoved: project.duplicatesRemoved,
            jev: project.stats,
            jevFilteredOut: project.filteredOut,
          },
        },
      };
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const { isError } = context;
      if (
        (result.details as { mode?: string } | undefined)?.mode ===
          "consultation" ||
        (isError && getDiscussionConfiguration())
      ) {
        return consultationPresentation.render(
          "recall_memory",
          result,
          { expanded, isPartial },
          theme,
          {},
          isError,
        );
      }
      const text = result.content
        .filter((block) => block.type === "text")
        .map((block) => block.type === "text" ? block.text : "")
        .filter((block) => !block.startsWith(RUNTIME_CONTEXT_PREFIX))
        .map((block) =>
          expanded ||
          isPartial ||
          isError
            ? block
            : block.split("\n")[0].replace(/^# /, ""),
        )
        .join("\n\n");
      // Style each line so terminal default colors cannot obscure the tool result.
      return new Text(
        text
          .split("\n")
          .map((line) => theme.fg("toolOutput", line))
          .join("\n"),
        0,
        0,
      );
    },
  });
  registerTool({
    name: TOOL_NAMES.reviewRetrievedResults,
    label: "Review Retrieved Results",
    executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.reviewRetrievedResults].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.reviewRetrievedResults].promptSnippet,
    parameters: Type.Object({
      entities: Type.Optional(
        Type.Array(
          Type.String({
            minLength: 1,
            description: PARAMETER_HELP.recall.reviewEntities,
          }),
          { minItems: 1 },
        ),
      ),
      from_date: Type.Optional(
        Type.String({
          minLength: 1,
          description: PARAMETER_HELP.recall.reviewFromDate,
        }),
      ),
      to_date: Type.Optional(
        Type.String({
          minLength: 1,
          description: PARAMETER_HELP.recall.reviewToDate,
        }),
      ),
      question: Type.String({
        minLength: 1,
        description: PARAMETER_HELP.recall.reviewQuestion,
      }),
    }),
    async execute(_id, options, _signal, update) {
      const resolved = validateRecallQuery(options);
      const globalCandidates = recallTurns({
        entities: resolved.entities,
        fromTs: resolved.fromTs,
        toTs: resolved.toTs,
      });
      const projectCandidates = resolved.entities.length
        ? recallProjectMemory({
            entities: resolved.entities,
            fromTs: resolved.fromTs,
            toTs: resolved.toTs,
          }).results
        : [];
      const candidates = [
        ...new Map(
          [...globalCandidates, ...projectCandidates].map((turn) => [
            turn.turn_id,
            turn,
          ]),
        ).values(),
      ];
      const reviewed = await reviewRecallWithJev(
        jevRuntime,
        options.question,
        candidates,
        (message) =>
          update?.({
            content: [{ type: "text", text: message }],
            details: { message },
          }),
      );
      const text = `${jevSummary(reviewed.stats)}\n\n${formatJevFilteredOut(reviewed.filteredOut)}`;
      output.addTranscript(
        reviewed.filteredOut.map(({ turn }) => turn),
        options.question,
      );
      return {
        content: [
          {
            type: "text" as const,
            text: recallEvidenceResponse(
              text,
              OKF_OUTPUT_NOTICE,
              JSON.stringify(output.sourceIds()),
            ),
          },
        ],
        details: {
          returnedResults: reviewed.filteredOut.length,
          results: reviewed.filteredOut,
          jev: reviewed.stats,
        },
      };
    },
  });
  registerTool({
    name: TOOL_NAMES.fetchSession,
    label: "Fetch Session",
    executionMode: "sequential",
    description: TOOL_PROMPTS[TOOL_NAMES.fetchSession].description,
    promptSnippet: TOOL_PROMPTS[TOOL_NAMES.fetchSession].promptSnippet,
    promptGuidelines: TOOL_PROMPTS[TOOL_NAMES.fetchSession].promptGuidelines,
    parameters: Type.Object({
      turn_id: Type.String({
        minLength: 1,
        description: PARAMETER_HELP.recall.fetchTurnId,
      }),
      turns_before: Type.Integer({
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
        description: PARAMETER_HELP.recall.fetchTurnsBefore,
      }),
      turns_after: Type.Integer({
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
        description: PARAMETER_HELP.recall.fetchTurnsAfter,
      }),
    }),
    async execute(_id, { turn_id, turns_before, turns_after }) {
      const { stored, target, fromTurnIndex, toTurnIndex } = fetchTurnContext(
        turn_id,
        turns_before,
        turns_after,
      );
      output.addTranscript(
        stored.turns.map((turn) => ({
          ...turn,
          source: stored.session.source,
          cwd: stored.session.cwd,
          score: 0,
        })),
        `Fetch historical context for turn ${turn_id}`,
      );
      const header = fetchedSessionHeader({
        sessionId: stored.session.session_id,
        source: stored.session.source,
        cwd: stored.session.cwd,
        turnId: turn_id,
        targetIndex: target.turn_index,
        fromIndex: fromTurnIndex,
        toIndex: toTurnIndex,
        count: stored.turns.length,
      });
      const turns = stored.turns.length
        ? stored.turns
            .map((turn) =>
              fetchedTurnText({
                index: turn.turn_index,
                timestamp: new Date(turn.ts).toLocaleString(),
                turnId: turn.turn_id,
                user: turn.user_text,
                reply: turn.reply_text,
              }),
            )
            .join("\n\n")
        : NO_PERSISTED_TURNS;
      return {
        content: [
          {
            type: "text" as const,
            text: recallEvidenceResponse(
              `${header}\n\n${turns}`,
              OKF_OUTPUT_NOTICE,
              JSON.stringify(output.sourceIds()),
            ),
          },
        ],
        details: {
          turn_id,
          turns_before,
          turns_after,
          session_id: stored.session.session_id,
          target_turn_index: target.turn_index,
          from_turn_index: fromTurnIndex,
          to_turn_index: toTurnIndex,
          turnCount: stored.turns.length,
          fetchedTurnIds: stored.turns.map((turn) => turn.turn_id),
        },
      };
    },
  });
}
