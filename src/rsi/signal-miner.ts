import type { FrictionSignal, SessionTrace } from "../contracts/domain/rsi.ts";

/** Extract strictly objective user-abort signals from a lossless Pi SessionTrace. */
export function mineFrictionSignals(trace: SessionTrace): FrictionSignal[] {
  const signals: FrictionSignal[] = [];

  for (const turn of trace.turns) {
    const assistantAborted = turn.stop_reasons.includes("aborted");
    const cancelledBash = turn.bash_executions.find((b) => b.cancelled);
    if (!assistantAborted && !cancelledBash) continue;

    const fingerprint = cancelledBash ? "user-abort:bash" : "user-abort:turn";
    const title = cancelledBash
      ? "User cancelled bash execution"
      : "User aborted Pi turn";
    const excerptSource = cancelledBash
      ? `${cancelledBash.command} | ${turn.user_text}`
      : turn.user_text;

    signals.push({
      id: `${trace.session_id}:t${turn.turn_index}:${fingerprint}`,
      session_id: trace.session_id,
      kind: "user_abort",
      severity: "high",
      turn_index: turn.turn_index,
      entry_id: turn.user_entry_id,
      fingerprint,
      title,
      excerpt: _clip(excerptSource, 220),
    });
  }

  return signals;
}

function _clip(value: string, maxChars: number): string {
  const single = value.replace(/\s+/g, " ").trim();
  return single.length <= maxChars ? single : `${single.slice(0, maxChars)}…`;
}
