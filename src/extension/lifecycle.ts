import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { writeTurn } from "../history/import/writer.ts";
import type { MemoryContext } from "../presentation/memory-context.ts";
import type { JevRuntime } from "../relevance/jev-runtime.ts";
import { getMemoryConfigPath, loadSessionMemoryConfig } from "../settings/config.ts";
import { reclaimMenuTools, syncDynamicTools } from "./tool-activation.ts";

/** Bind Pi events to the state owned by one extension instance. */
export function registerMemoryLifecycle(
  pi: ExtensionAPI,
  memory: MemoryContext,
  jevRuntime: JevRuntime,
): void {
  // Inject evidence before model calls, then finalize the assistant's reply.
  pi.on("context", (event) => ({
    messages: memory.inject(event.messages),
  }));
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    return { message: memory.finalize(event.message) };
  });
  pi.on("session_start", async (_event, ctx) => {
    memory.reset();
    syncDynamicTools(pi, ctx);
    let loaded: ReturnType<typeof loadSessionMemoryConfig>;
    try {
      loaded = loadSessionMemoryConfig();
    } catch (err) {
      ctx.ui.notify(
        `[session-memory] configuration failed: ${String(err)}. Fix ${getMemoryConfigPath()} or remove it and run /pi-session-memory -> Edit configuration.`,
        "error",
      );
      return;
    }
    const { config, usingDefaults, path } = loaded;
    if (usingDefaults) {
      ctx.ui.notify(
        `[session-memory] no config found at ${path}; using default settings. Run /pi-session-memory -> Edit configuration to customize.`,
        "info",
      );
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

  // Index the completed active turn after the agent settles.
  pi.on("agent_settled", async (_event, ctx) => {
    memory.reset();
    try {
      writeTurn(ctx);
    } catch (err) {
      ctx.ui.notify(`[session-memory] write failed: ${String(err)}`, "error");
    }
  });
  // A switch releases turn-local state; only shutdown stops the Jev service.
  pi.on("session_shutdown", async () => {
    jevRuntime.shutdown();
    memory.reset();
  });
  pi.on("session_compact", (_event, ctx) => {
    syncDynamicTools(pi, ctx);
  });
  pi.on("session_tree", (_event, ctx) => {
    syncDynamicTools(pi, ctx);
  });
  pi.on("session_before_switch", async () => {
    memory.reset();
    reclaimMenuTools(pi);
  });
}
