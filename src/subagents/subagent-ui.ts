import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { SUBAGENT_CALLBACK_MESSAGE_TYPE } from "./subagent-types.ts";

const STATUS_KEY = "pi-session-memory:subagents";

export function updateSubagentStatusBar(
  ctx: ExtensionContext | null,
  activeCount: number,
  queuedCount: number,
): void {
  if (!ctx?.hasUI) return;
  if (activeCount === 0 && queuedCount === 0) {
    ctx.ui.setStatus(STATUS_KEY, undefined);
    return;
  }
  const parts: string[] = [`⏳ ${activeCount} subagent${activeCount === 1 ? "" : "s"} running`];
  if (queuedCount > 0) parts.push(`${queuedCount} queued`);
  ctx.ui.setStatus(STATUS_KEY, parts.join(" · "));
}

export function registerSubagentMessageRenderer(pi: ExtensionAPI): void {
  if (typeof pi.registerMessageRenderer !== "function") return;
  pi.registerMessageRenderer(
    SUBAGENT_CALLBACK_MESSAGE_TYPE,
    (message, options, theme) => {
      const details = (message.details ?? {}) as {
        jobId?: string;
        label?: string;
        linkedTaskId?: string;
        status?: string;
        durationSeconds?: number;
        branch?: string;
      };
      const ok = details.status === "completed";
      const icon = ok ? theme.fg("success", "✓") : theme.fg("error", "✗");
      const titleParts = [
        `${icon} ${theme.fg("accent", `Subagent ${details.jobId ?? ""}`)}`,
      ];
      if (details.label) titleParts.push(theme.fg("muted", `(${details.label})`));
      if (details.linkedTaskId) {
        titleParts.push(theme.fg("dim", `[${details.linkedTaskId}]`));
      }
      if (typeof details.durationSeconds === "number") {
        titleParts.push(theme.fg("dim", `${details.durationSeconds.toFixed(1)}s`));
      }
      if (details.branch) {
        titleParts.push(theme.fg("dim", `branch:${details.branch}`));
      }

      if (!options.expanded) {
        return new Text(titleParts.join(" "), 0, 0);
      }
      const body =
        typeof message.content === "string"
          ? message.content
          : JSON.stringify(message.content);
      return new Text(`${titleParts.join(" ")}\n${theme.fg("dim", body)}`, 0, 0);
    },
  );
}
