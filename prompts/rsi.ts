import type { HarnessInventory } from "../src/contracts/domain/rsi.ts";

export const RSI_MENU_LABEL = "Trajectory evaluation「RSI :D」";

export const RSI_REVIEWER_SYSTEM_PROMPT =
  "You are a candid Pi coding-agent trajectory evaluator. Inspect one " +
  "Pi session where the user actively aborted multiple times, and give " +
  "direct, honest, unformatted feedback in the user's language (no rigid " +
  "template needed). Explain plainly: what the user was trying to do, " +
  "how Pi approached it, why the user aborted, what went well or poorly, " +
  "and—only if the trace genuinely warrants it—concrete suggestions for " +
  "AGENTS.md, skills, prompts, or extensions. Cite specific turn numbers " +
  "and tool calls from the trace; never invent facts or force generic " +
  "advice when nothing needs changing.";

export function rsiReviewPrompt(params: {
  sessionId: string;
  cwd: string;
  workspaceName: string;
  traceText: string;
  signalsText: string;
  inventory: HarnessInventory;
}): string {
  const agents =
    params.inventory.agents_files
      .map(
        (entry) =>
          `- [${entry.scope}] ${entry.path} (${entry.lines} lines): ` +
          `${entry.headings.join(", ") || "no headings"}`,
      )
      .join("\n") || "- none";
  const skills =
    params.inventory.skills
      .map(
        (entry) =>
          `- [${entry.scope}] ${entry.name} (${entry.path}): ` +
          `${entry.description}`,
      )
      .join("\n") || "- none";
  const prompts =
    params.inventory.prompts
      .map(
        (entry) =>
          `- [${entry.scope}] /${entry.name} (${entry.path}): ` +
          `${entry.description}`,
      )
      .join("\n") || "- none";
  const extensions = params.inventory.extensions.join(", ") || "none";

  return [
    `Evaluate session ${params.sessionId} in workspace ` +
      `${params.workspaceName} (${params.cwd}).`,
    "",
    "Current Pi Harness Inventory:",
    "AGENTS.md files:",
    agents,
    "Skills:",
    skills,
    "Prompt templates:",
    prompts,
    `Extensions: ${extensions}`,
    "",
    "User abort events in this session:",
    params.signalsText || "- none",
    "",
    "Full session trace:",
    params.traceText,
    "",
    "Write a direct, concise Markdown evaluation directly for the user " +
      "and main Pi agent (no JSON, no rigid template, say what matters).",
  ].join("\n");
}
