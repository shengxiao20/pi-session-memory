import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ConsultationRuntime } from "../consultation/consultation-runtime.ts";
import { writeTurn } from "../history/import/writer.ts";
import { injectOkfContext } from "../knowledge/okf/okf-context.ts";
import type { ConsultationPresentation } from "../presentation/consultation-presentation.ts";
import type { MemoryContext } from "../presentation/memory-context.ts";
import type { MemoryOutput } from "../presentation/memory-output.ts";
import type { JevRuntime } from "../relevance/jev-runtime.ts";
import { getSessionMemoryConfig } from "../settings/config.ts";

/** Bind Pi events to the state owned by one extension instance. */
export function registerMemoryLifecycle(
  pi: ExtensionAPI,
  output: MemoryOutput,
  memory: MemoryContext,
  jevRuntime: JevRuntime,
  consultationRuntime: ConsultationRuntime,
  consultationPresentation: ConsultationPresentation,
): void {
  // Inject evidence before model calls, then finalize the assistant's reply.
  pi.on("context", (event) => ({
    messages: injectOkfContext(memory.inject(event.messages)),
  }));
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    const cleaned = memory.finalize(event.message);
    return { message: output.finalize(cleaned) };
  });
  pi.on("session_start", async (_event, ctx) => {
    output.reset();
    memory.reset();
    consultationPresentation.restore(ctx.sessionManager.getBranch());
    let config: ReturnType<typeof getSessionMemoryConfig>;
    try {
      config = getSessionMemoryConfig();
    } catch (err) {
      ctx.ui.notify(
        `[session-memory] configuration failed: ${String(err)}. Ask the agent to run setup_memory and create or repair the configuration after approval. No configuration was created and no default settings were enabled.`,
        "error",
      );
      return;
    }
    try {
      const jev = await jevRuntime.ensureReady(
        config.jevEnable,
        config.model,
        config.jevConnection,
      );
      if (jev.state === "ready")
        ctx.ui.notify(
          `[session-memory] jev is ready to review recalled turns with ${config.model}.`,
          "info",
        );
      if (jev.state === "unavailable")
        ctx.ui.notify(
          `[session-memory] jev unavailable; ranked recall remains active: ${jev.reason}`,
          "warning",
        );
    } catch (err) {
      ctx.ui.notify(
        `[session-memory] jev startup failed: ${String(err)}`,
        "error",
      );
    }
  });

  // Close historical participants before indexing the completed active turn.
  pi.on("agent_settled", async (_event, ctx) => {
    try {
      await consultationRuntime.close();
    } finally {
      output.reset();
      memory.reset();
    }
    try {
      writeTurn(ctx);
    } catch (err) {
      ctx.ui.notify(`[session-memory] write failed: ${String(err)}`, "error");
    }
  });
  // A switch releases turn-local state; only shutdown stops the Jev service.
  pi.on("session_shutdown", async () => {
    jevRuntime.shutdown();
    try {
      await consultationRuntime.close();
    } finally {
      output.reset();
      memory.reset();
    }
  });
  pi.on("session_before_switch", async () => {
    try {
      await consultationRuntime.close();
    } finally {
      output.reset();
      memory.reset();
    }
  });
}
