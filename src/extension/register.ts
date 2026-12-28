import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ConsultationRuntime } from "../consultation/consultation-runtime.ts";
import { registerConsultationTools } from "../consultation/consultation-tools.ts";
import { registerCompactedHistoryTools } from "../history/compaction/compacted-history-tools.ts";
import { registerHistoryTools } from "../history/history-tools.ts";
import { registerMemoryKnowledgeTools } from "../knowledge/memory-knowledge-tools.ts";
import { registerOntologyTools } from "../ontology/ontology-tools.ts";
import { ConsultationPresentation } from "../presentation/consultation-presentation.ts";
import {
  MemoryContext,
  withMemoryContext,
} from "../presentation/memory-context.ts";
import { MemoryOutput } from "../presentation/memory-output.ts";
import { withConfigContext } from "../settings/tool-config-context.ts";
import { registerRecallTools } from "../recall/recall-tools.ts";
import { JevRuntime } from "../relevance/jev-runtime.ts";
import { registerRsiTools } from "../rsi/rsi-tools.ts";
import { registerSetupTools } from "../setup/setup-tools.ts";
import { registerSubagentFeature } from "../subagents/index.ts";
import { registerTaskFeature } from "../tasks/index.ts";
import { registerMemoryCommand } from "./command.ts";
import { registerMemoryLifecycle } from "./lifecycle.ts";

/** Assemble one extension instance. Feature modules own their execution. */
export function registerMemoryExtension(
  pi: ExtensionAPI,
  consultationRuntime: ConsultationRuntime,
): void {
  const output = new MemoryOutput();
  const memory = new MemoryContext();
  const jevRuntime = new JevRuntime();
  const consultationPresentation = new ConsultationPresentation();
  registerMemoryLifecycle(
    pi,
    output,
    memory,
    jevRuntime,
    consultationRuntime,
    consultationPresentation,
  );

  // Validate configuration for indexed tools; expose runtime state only where the Agent needs it.
  const registerTool: ExtensionAPI["registerTool"] = (tool) =>
    pi.registerTool(withMemoryContext(withConfigContext(tool), memory));
  registerConsultationTools(
    registerTool,
    consultationRuntime,
    consultationPresentation,
    output,
  );
  // Setup and ontology use evidence context; compaction reads the active branch.
  registerSetupTools((tool) =>
    pi.registerTool(withMemoryContext(tool, memory)),
  );
  registerMemoryKnowledgeTools(registerTool);
  registerCompactedHistoryTools((tool) => pi.registerTool(tool));
  const ontology = registerOntologyTools(pi, (tool) =>
    pi.registerTool(withMemoryContext(tool, memory)),
  );
  registerMemoryCommand(pi, ontology);
  registerRecallTools(
    registerTool,
    output,
    jevRuntime,
    consultationRuntime,
    consultationPresentation,
  );
  registerHistoryTools(registerTool);
  registerRsiTools((tool) => pi.registerTool(tool));
  const taskStore = registerTaskFeature(pi);
  registerSubagentFeature(pi, { taskStore });
}
