import {
  createAgentSession,
  createExtensionRuntime,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ExtensionContext,
  type ResourceLoader,
} from "@earendil-works/pi-coding-agent";
import type {
  DiscoveredRsiSession,
  HarnessInventory,
  SessionEvaluationResult,
  SessionTrace,
} from "../contracts/domain/rsi.ts";
import { RSI_REVIEWER_SYSTEM_PROMPT, rsiReviewPrompt } from "../../prompts/rsi.ts";
import { collectHarnessInventory } from "./harness-inventory.ts";
import { formatTraceForReview, parsePiSessionTrace } from "./trace-extractor.ts";

export type RsiJudgeFn = (input: {
  trace: SessionTrace;
  inventory: HarnessInventory;
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
}) => Promise<string>;

export interface ReviewSessionsOptions {
  sessions: DiscoveredRsiSession[];
  context?: ExtensionContext;
  judge?: RsiJudgeFn;
  signal?: AbortSignal;
  onProgress?: (index: number, total: number, session: DiscoveredRsiSession) => void;
}

export interface ReviewSessionsResult {
  evaluations: SessionEvaluationResult[];
  errors: Array<{ session_id: string; error: string }>;
}

/** Run isolated LLM-as-a-Judge evaluations over selected Pi JSONL sessions. */
export async function reviewRsiSessions(
  options: ReviewSessionsOptions,
): Promise<ReviewSessionsResult> {
  const judge: RsiJudgeFn =
    options.judge ?? _createSdkJudge(options.context);

  const inventoryCache = new Map<string, HarnessInventory>();
  const evaluations: SessionEvaluationResult[] = [];
  const errors: ReviewSessionsResult["errors"] = [];

  for (let i = 0; i < options.sessions.length; i++) {
    options.signal?.throwIfAborted();
    const discovered = options.sessions[i];
    options.onProgress?.(i, options.sessions.length, discovered);

    try {
      const trace = parsePiSessionTrace(discovered.path);
      if (!trace || !trace.turns.length) {
        throw new Error(`Unable to parse turns from ${discovered.path}`);
      }
      let inventory = inventoryCache.get(trace.cwd);
      if (!inventory) {
        inventory = collectHarnessInventory(trace.cwd);
        inventoryCache.set(trace.cwd, inventory);
      }

      const traceText = formatTraceForReview(trace);
      const signalsText = discovered.signals.length
        ? discovered.signals
            .map(
              (s) =>
                `- [${s.kind}] turn ${s.turn_index} (${s.entry_id}): ${s.title} — ${s.excerpt}`,
            )
            .join("\n")
        : "- none";

      const userPrompt = rsiReviewPrompt({
        sessionId: trace.session_id,
        cwd: trace.cwd,
        workspaceName: trace.workspace_name,
        traceText,
        signalsText,
        inventory,
      });

      const rawOutput = await judge({
        trace,
        inventory,
        systemPrompt: RSI_REVIEWER_SYSTEM_PROMPT,
        userPrompt,
        signal: options.signal,
      });

      evaluations.push({
        session_id: trace.session_id,
        workspace_name: trace.workspace_name,
        cwd: trace.cwd,
        abort_count: discovered.signals.length,
        evaluation: rawOutput.trim(),
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      errors.push({
        session_id: discovered.session_id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { evaluations, errors };
}

function _createSdkJudge(context: ExtensionContext | undefined): RsiJudgeFn {
  if (!context || !context.model) {
    throw new Error("Trajectory evaluation requires an active Pi model in context.");
  }
  const activeModel = context.model;
  const registry = context.modelRegistry;
  const thinkingLevel = context.thinkingLevel;

  return async ({ trace, systemPrompt, userPrompt, signal }) => {
    signal?.throwIfAborted();
    const loader: ResourceLoader = {
      getExtensions: () => ({
        extensions: [],
        errors: [],
        runtime: createExtensionRuntime(),
      }),
      getSkills: () => ({ skills: [], diagnostics: [] }),
      getPrompts: () => ({ prompts: [], diagnostics: [] }),
      getThemes: () => ({ themes: [], diagnostics: [] }),
      getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => systemPrompt,
      getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [],
      getAppendSystemPromptSources: () => [],
      extendResources: () => {},
      reload: async () => {},
    };

    const runtime = await ModelRuntime.create({ refreshOnCreate: false });
    const provider = registry.getProvider(activeModel.provider);
    if (!provider) {
      throw new Error(`Model provider not found: ${activeModel.provider}`);
    }
    runtime.registerNativeProvider(provider);
    const providerConfig = registry.getRegisteredProviderConfig(
      activeModel.provider,
    );
    if (providerConfig) {
      runtime.registerProvider(activeModel.provider, providerConfig);
    }

    const { session, modelFallbackMessage } = await createAgentSession({
      cwd: trace.cwd,
      model: activeModel,
      modelRuntime: runtime,
      sessionManager: SessionManager.inMemory(trace.cwd),
      resourceLoader: loader,
      tools: [],
      noTools: "builtin",
      thinkingLevel,
      settingsManager: SettingsManager.inMemory({
        retry: { enabled: false, provider: { maxRetries: 0 } },
        compaction: { enabled: false },
      }),
    });

    if (modelFallbackMessage) {
      session.dispose();
      throw new Error(modelFallbackMessage);
    }

    const onAbort = (): void => {
      void session.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await session.prompt(userPrompt, { expandPromptTemplates: false });
      signal?.throwIfAborted();
      const message = [...session.messages]
        .reverse()
        .find((m) => m.role === "assistant");
      if (
        !message ||
        message.role !== "assistant" ||
        ["error", "aborted", "length"].includes(message.stopReason)
      ) {
        const detail =
          message?.role === "assistant"
            ? (message.errorMessage ?? message.stopReason)
            : "no assistant response";
        throw new Error(`Trajectory evaluator failed: ${detail}`);
      }
      const text = session.getLastAssistantText();
      if (!text?.trim()) {
        throw new Error("Trajectory evaluator returned empty output.");
      }
      return text;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      session.dispose();
    }
  };
}
