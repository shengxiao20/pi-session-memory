import {
  defineTool,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { PARAMETER_HELP } from "../../prompts/parameters.ts";
import { TOOL_NAMES } from "../../prompts/tool-names.ts";
import { TOOL_PROMPTS } from "../../prompts/tools.ts";
import type {
  RsiReviewBatchDto,
  RsiScanSummaryDto,
} from "../contracts/agent/rsi.ts";
import type { RsiScanScope, RsiWindowPreset } from "../contracts/domain/rsi.ts";
import { reviewRsiSessions, type RsiJudgeFn } from "./reviewer.ts";
import { discoverRsiSessionsAsync } from "./trace-extractor.ts";

const help = PARAMETER_HELP.rsi;

export interface RsiToolsOptions {
  sessionsRoot?: string;
  judge?: RsiJudgeFn;
}

export function createRsiTools(options: RsiToolsOptions = {}): ToolDefinition[] {
  return [
    defineTool({
      name: TOOL_NAMES.rsiScanSessions,
      label: "RSI scan sessions",
      ...TOOL_PROMPTS[TOOL_NAMES.rsiScanSessions],
      executionMode: "sequential",
      parameters: Type.Object({
        scope: Type.Optional(
          Type.Union(
            [
              Type.Literal("current_project"),
              Type.Literal("single_session"),
              Type.Literal("workspace"),
              Type.Literal("cross_project"),
            ],
            { default: "current_project", description: help.scope },
          ),
        ),
        window: Type.Optional(
          Type.Union(
            [
              Type.Literal("today"),
              Type.Literal("7d"),
              Type.Literal("14d"),
              Type.Literal("30d"),
              Type.Literal("all"),
            ],
            { default: "7d", description: help.window },
          ),
        ),
        cwd: Type.Optional(Type.String({ description: help.cwd })),
        sessionId: Type.Optional(Type.String({ description: help.sessionId })),
        includeClean: Type.Optional(
          Type.Boolean({ default: false, description: help.includeClean }),
        ),
      }),
      async execute(_id, params, signal, _update, ctx) {
        const scope = (params.scope ?? "current_project") as RsiScanScope;
        const window = (params.window ?? "7d") as RsiWindowPreset;
        const scan = await discoverRsiSessionsAsync({
          sessionsRoot: options.sessionsRoot,
          scope,
          window,
          currentCwd: ctx.sessionManager.getCwd(),
          targetCwd: params.cwd,
          sessionId: params.sessionId,
          includeClean: params.includeClean,
          signal,
        });

        const dto: RsiScanSummaryDto = {
          scope,
          window,
          cwd: params.cwd ?? ctx.sessionManager.getCwd(),
          total_scanned: scan.total_scanned,
          skipped_clean: scan.skipped_clean,
          skipped_rsi_artifacts: scan.skipped_rsi_artifacts,
          selected_sessions: scan.selected_sessions.map((s) => ({
            session_id: s.session_id,
            workspace_name: s.workspace_name,
            cwd: s.cwd,
            started_at: s.started_at,
            updated_at: s.updated_at,
            turn_count: s.turn_count,
            has_compaction: s.has_compaction,
            first_user_preview: s.first_user_preview,
            abort_count: s.signals.length,
          })),
        };
        return {
          content: [{ type: "text", text: JSON.stringify(dto) }],
          details: dto,
        };
      },
    }),

    defineTool({
      name: TOOL_NAMES.rsiReviewSessions,
      label: "RSI review sessions",
      ...TOOL_PROMPTS[TOOL_NAMES.rsiReviewSessions],
      executionMode: "sequential",
      parameters: Type.Object({
        scope: Type.Optional(
          Type.Union(
            [
              Type.Literal("current_project"),
              Type.Literal("single_session"),
              Type.Literal("workspace"),
              Type.Literal("cross_project"),
            ],
            { default: "current_project", description: help.scope },
          ),
        ),
        window: Type.Optional(
          Type.Union(
            [
              Type.Literal("today"),
              Type.Literal("7d"),
              Type.Literal("14d"),
              Type.Literal("30d"),
              Type.Literal("all"),
            ],
            { default: "7d", description: help.window },
          ),
        ),
        cwd: Type.Optional(Type.String({ description: help.cwd })),
        sessionIds: Type.Optional(
          Type.Array(Type.String(), { description: help.sessionIds }),
        ),
        includeClean: Type.Optional(
          Type.Boolean({ default: false, description: help.includeClean }),
        ),
      }),
      async execute(_id, params, signal, _update, ctx) {
        const scope = (params.scope ?? "current_project") as RsiScanScope;
        const window = (params.window ?? "7d") as RsiWindowPreset;
        const requestedIds = new Set(params.sessionIds ?? []);
        const scan = await discoverRsiSessionsAsync({
          sessionsRoot: options.sessionsRoot,
          scope: requestedIds.size === 1 ? "single_session" : scope,
          window: requestedIds.size ? "all" : window,
          currentCwd: ctx.sessionManager.getCwd(),
          targetCwd: params.cwd,
          sessionId:
            requestedIds.size === 1 ? [...requestedIds][0] : undefined,
          includeClean: params.includeClean || requestedIds.size > 0,
          signal,
        });

        const targets = requestedIds.size
          ? scan.selected_sessions.filter((s) => requestedIds.has(s.session_id))
          : scan.selected_sessions.slice(0, 5);

        const result = await reviewRsiSessions({
          sessions: targets,
          context: ctx,
          judge: options.judge,
          signal,
        });

        const dto: RsiReviewBatchDto = {
          reviewed_count: result.evaluations.length,
          evaluations: result.evaluations,
        };
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ...dto, errors: result.errors }),
            },
          ],
          details: dto,
        };
      },
    }),
  ];
}

export function registerRsiTools(
  registerTool: ExtensionAPI["registerTool"],
  options: RsiToolsOptions = {},
): void {
  for (const tool of createRsiTools(options)) {
    registerTool(tool);
  }
}
