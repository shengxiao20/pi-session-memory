import {
  BorderedLoader,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth } from "@earendil-works/pi-tui";
import { RSI_MENU_LABEL } from "../../prompts/rsi.ts";
import {
  reviewRsiSessions,
  type ReviewSessionsResult,
} from "../rsi/reviewer.ts";
import {
  discoverRsiSessionsAsync,
  type DiscoverRsiResult,
} from "../rsi/trace-extractor.ts";

export { RSI_MENU_LABEL };

const MIN_ABORTS = 3;

export async function openRsiSuggestionMenu(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
): Promise<void> {
  const scanOutcome = await _runWithCancellableLoader<DiscoverRsiResult>(
    ctx,
    "Scanning Pi sessions (aborts >= 3)...",
    "Searching ~/.pi/agent/sessions/**/*.jsonl",
    (signal, setStatus) =>
      discoverRsiSessionsAsync({
        scope: "cross_project",
        window: "all",
        minAborts: MIN_ABORTS,
        signal,
        onProgress: (p) => {
          setStatus(
            `Scanned ${p.scanned_files}/${p.total_files} file(s) · ${p.matched} with >= ${MIN_ABORTS} aborts`,
          );
        },
      }),
  );
  if (scanOutcome.cancelled) return;

  const candidates = scanOutcome.value.selected_sessions;
  if (!candidates.length) {
    ctx.ui.notify(
      `No Pi sessions found with >= ${MIN_ABORTS} user abort events.`,
      "info",
    );
    return;
  }

  const labels = candidates.map((s) => {
    const fileName = s.path.split(/[\\/]/).pop() ?? s.session_id;
    return `[${s.signals.length} aborts] ${s.workspace_name}/${fileName} (${s.turn_count}t, ${_formatShortTime(s.updated_at)}) — ${s.first_user_preview}`;
  });

  const selected = await ctx.ui.select(
    `${RSI_MENU_LABEL} (aborts >= ${MIN_ABORTS})`,
    labels,
  );
  if (!selected) return;
  const idx = labels.indexOf(selected);
  const picked = idx >= 0 ? candidates[idx] : undefined;
  if (!picked) return;

  const pickedFile = picked.path.split(/[\\/]/).pop() ?? picked.session_id;
  const reviewOutcome = await _runWithCancellableLoader<ReviewSessionsResult>(
    ctx,
    `Evaluating ${picked.workspace_name}/${pickedFile}...`,
    `${picked.turn_count} turns · ${picked.signals.length} aborts · Full trace sent to evaluator`,
    (signal) =>
      reviewRsiSessions({
        sessions: [picked],
        context: ctx,
        signal,
      }),
  );
  if (reviewOutcome.cancelled) {
    ctx.ui.notify("Trajectory evaluation cancelled.", "info");
    return;
  }

  const result = reviewOutcome.value;
  for (const err of result.errors) {
    ctx.ui.notify(`[rsi] ${err.session_id}: ${err.error}`, "error");
  }
  const evaluation = result.evaluations[0];
  if (!evaluation) return;

  const content = [
    `## Trajectory Evaluation: ${evaluation.workspace_name}/${pickedFile}`,
    `Session: \`${evaluation.session_id}\` | Workspace: \`${evaluation.cwd}\` | Aborts: ${evaluation.abort_count}`,
    "",
    evaluation.evaluation,
  ].join("\n");

  pi.sendMessage(
    {
      customType: "pi-session-memory/rsi-evaluation",
      content,
      display: true,
    },
    { triggerTurn: false },
  );
}

async function _runWithCancellableLoader<T>(
  ctx: ExtensionCommandContext,
  title: string,
  initialStatus: string,
  task: (
    signal: AbortSignal,
    setStatus: (statusLine: string) => void,
  ) => Promise<T>,
): Promise<{ cancelled: true } | { cancelled: false; value: T }> {
  if (ctx.mode !== "tui") {
    const controller = new AbortController();
    const value = await task(controller.signal, () => {});
    return { cancelled: false, value };
  }

  const outcome = await ctx.ui.custom<
    { cancelled: true } | { cancelled: false; value?: T; error?: unknown }
  >((tui, theme, _keys, done) => {
    const loader = new BorderedLoader(tui, theme, title, {
      cancellable: true,
    });
    let statusLine = initialStatus;
    let settled = false;
    const finish = (
      res:
        | { cancelled: true }
        | { cancelled: false; value?: T; error?: unknown },
    ): void => {
      if (settled) return;
      settled = true;
      done(res);
    };

    loader.onAbort = () => finish({ cancelled: true });

    const setStatus = (next: string): void => {
      statusLine = next;
      tui.requestRender();
    };

    void task(loader.signal, setStatus)
      .then((value) => finish({ cancelled: false, value }))
      .catch((error) => {
        if (loader.signal.aborted) finish({ cancelled: true });
        else finish({ cancelled: false, error });
      })
      .finally(() => loader.dispose());

    return {
      capturesViewportInput: true,
      render(width: number) {
        const header = new Text(
          [
            theme.fg("accent", RSI_MENU_LABEL),
            theme.fg("muted", statusLine),
          ].join("\n"),
          0,
          0,
        ).render(width);
        return [...header, ...loader.render(width)]
          .slice(0, Math.max(1, tui.terminal.rows))
          .map((line) => truncateToWidth(line, width, ""));
      },
      invalidate() {
        loader.invalidate();
      },
      dispose() {
        loader.dispose();
      },
      handleInput(data: string) {
        loader.handleInput(data);
      },
    };
  });

  if (outcome.cancelled) return { cancelled: true };
  if (outcome.error !== undefined) throw outcome.error;
  return { cancelled: false, value: outcome.value as T };
}

function _formatShortTime(ms: number): string {
  if (!ms) return "unknown-time";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
