import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerCompactedHistoryTools } from "../history/compaction/compacted-history-tools.ts";
import { registerHistoryTools } from "../history/history-tools.ts";
import {
  MemoryContext,
  withMemoryContext,
} from "../presentation/memory-context.ts";
import { withConfigContext } from "../settings/tool-config-context.ts";
import { registerRecallTools } from "../recall/recall-tools.ts";
import { JevRuntime } from "../relevance/jev-runtime.ts";
import { registerSubagentFeature } from "../subagents/index.ts";
import { registerTaskFeature } from "../tasks/index.ts";
import { registerMemoryCommand } from "./command.ts";
import { registerMemoryLifecycle } from "./lifecycle.ts";

/** Assemble one extension instance. Feature modules own their execution. */
export function registerMemoryExtension(pi: ExtensionAPI): void {
  const memory = new MemoryContext();
  const jevRuntime = new JevRuntime();
  registerMemoryLifecycle(pi, memory, jevRuntime);

  // Validate configuration for indexed tools; expose runtime state only where the Agent needs it.
  const registerTool: ExtensionAPI["registerTool"] = (tool) =>
    pi.registerTool(withMemoryContext(withConfigContext(tool), memory));
  registerCompactedHistoryTools((tool) => pi.registerTool(tool));
  registerMemoryCommand(pi);
  registerRecallTools(registerTool, jevRuntime);
  registerHistoryTools(registerTool);
  const taskStore = registerTaskFeature(pi);
  registerSubagentFeature(pi, { taskStore });
}
