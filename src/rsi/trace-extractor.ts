import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import type {
  DiscoveredRsiSession,
  RsiScanScope,
  RsiWindowPreset,
  SessionTrace,
  TraceBashExecution,
  TraceCompaction,
  TraceToolCall,
  TraceToolResult,
  TraceTurn,
} from "../contracts/domain/rsi.ts";
import { isMemoryToolTurn } from "../history/storage/memory-index-policy.ts";
import { getUserHomeDirectory } from "../settings/user-home.ts";
import { mineFrictionSignals } from "./signal-miner.ts";

const OKF_CONTEXT_TYPE = "pi-session-memory/okf-catalogue";
const TRANSIENT_CONTEXT_TYPE = "pi-session-memory/transient";
const RSI_EVAL_CONTEXT_TYPE = "pi-session-memory/rsi-evaluation";
const RSI_TOOL_PREFIX = "rsi_";
const RAW_ABORT_HINT_RE = /"stopReason"\s*:\s*"aborted"|"cancelled"\s*:\s*true/g;

const MAX_ARG_CHARS = 240;
const MAX_OUTPUT_CHARS = 500;
const MAX_PREVIEW_CHARS = 140;

export function getDefaultSessionsRoot(): string {
  return join(getUserHomeDirectory(), ".pi", "agent", "sessions");
}

export interface DiscoverRsiOptions {
  sessionsRoot?: string;
  scope: RsiScanScope;
  window: RsiWindowPreset;
  currentCwd?: string;
  targetCwd?: string;
  sessionId?: string;
  includeClean?: boolean;
  minAborts?: number;
  nowMs?: number;
  maxAll?: number;
  maxSelected?: number;
  signal?: AbortSignal;
  onProgress?: (progress: {
    scanned_files: number;
    total_files: number;
    matched: number;
    current_path: string;
  }) => void;
}

export interface WorkspaceSummary {
  cwd: string;
  workspace_name: string;
  session_count: number;
  latest_mtime_ms: number;
}

export interface DiscoverRsiResult {
  total_scanned: number;
  skipped_clean: number;
  skipped_rsi_artifacts: number;
  all_sessions: DiscoveredRsiSession[];
  selected_sessions: DiscoveredRsiSession[];
}

/** Parse one Pi JSONL file into a lossless branch-aligned SessionTrace. */
export function parsePiSessionTrace(jsonlPath: string): SessionTrace | undefined {
  const raw = readFileSync(jsonlPath, "utf8");
  const sha256 = createHash("sha256").update(raw).digest("hex");
  const records = _parseJsonlRecords(raw);
  const header = records.find((entry) => entry.type === "session");
  if (!header || typeof header.id !== "string" || !header.id.trim()) {
    return undefined;
  }
  const cwd = typeof header.cwd === "string" && header.cwd.trim() ? header.cwd : "";
  if (!cwd) return undefined;

  const sessionId = `pi:${header.id}`;
  const startedAt = _timestampMs(header.timestamp) ?? 0;
  let updatedAt = startedAt;
  let modelId: string | null = null;

  const entries = records.filter((entry) => entry.type !== "session");
  const activeEntries = _resolveActiveBranch(entries);
  const edits = new Map<string, { content?: unknown } | null>();
  for (const entry of activeEntries) {
    if (entry.type === "context_edit" && typeof entry.targetId === "string") {
      edits.set(
        entry.targetId,
        entry.replacement === null
          ? null
          : (entry.replacement as { content?: unknown } | undefined) ?? null,
      );
    }
  }

  const turns: TraceTurn[] = [];
  const compactions: TraceCompaction[] = [];
  let currentTurn: TraceTurn | undefined;
  let sawCompactionSinceLastTurn = false;
  let turnIndex = 0;
  let totalTokens = 0;
  let costTotal = 0;

  for (const entry of activeEntries) {
    const ts = _timestampMs(entry.timestamp);
    if (ts !== undefined && ts > updatedAt) updatedAt = ts;

    if (entry.type === "model_change" && typeof entry.modelId === "string") {
      modelId = entry.modelId;
      continue;
    }

    if (entry.type === "compaction") {
      const summary = typeof entry.summary === "string" ? entry.summary : "";
      compactions.push({
        entry_id: _str(entry.id),
        first_kept_entry_id: _str(entry.firstKeptEntryId),
        summary_excerpt: _redactSecrets(_clip(summary, 300)),
        ts: ts ?? updatedAt,
      });
      sawCompactionSinceLastTurn = true;
      continue;
    }

    if (typeof entry.id === "string" && edits.get(entry.id) === null) {
      continue;
    }

    if (entry.type === "custom_message") {
      const customType = _str(entry.customType);
      if (
        customType === OKF_CONTEXT_TYPE ||
        customType === TRANSIENT_CONTEXT_TYPE ||
        customType === RSI_EVAL_CONTEXT_TYPE
      ) {
        continue;
      }
    }

    if (entry.type !== "message" || !entry.message || typeof entry.message !== "object") {
      continue;
    }
    const message = entry.message as Record<string, unknown>;
    const role = _str(message.role);
    const edit = typeof entry.id === "string" ? edits.get(entry.id) : undefined;
    const effectiveContent = edit && edit.content !== undefined ? edit.content : message.content;

    if (role === "user") {
      const userText = _redactSecrets(_extractTextBlocks(effectiveContent));
      if (!userText) {
        currentTurn = undefined;
        continue;
      }
      currentTurn = {
        turn_index: turnIndex++,
        user_entry_id: _str(entry.id),
        ts: _timestampMs(message.timestamp) ?? ts ?? updatedAt,
        user_text: userText,
        assistant_texts: [],
        tool_calls: [],
        tool_results: [],
        bash_executions: [],
        compacted_before_turn: sawCompactionSinceLastTurn,
        has_memory_or_rsi_tool: false,
        total_tokens: 0,
        cost_total: 0,
        stop_reasons: [],
      };
      sawCompactionSinceLastTurn = false;
      turns.push(currentTurn);
      continue;
    }

    if (!currentTurn) continue;

    if (role === "assistant") {
      const text = _redactSecrets(_extractTextBlocks(effectiveContent));
      if (text) currentTurn.assistant_texts.push(text);
      const calls = _extractToolCalls(effectiveContent);
      for (const call of calls) {
        currentTurn.tool_calls.push(call);
        if (call.name.startsWith(RSI_TOOL_PREFIX)) {
          currentTurn.has_memory_or_rsi_tool = true;
        }
      }
      if (
        isMemoryToolTurn(
          calls.length ? JSON.stringify(calls.map((c) => c.name)) : null,
        )
      ) {
        currentTurn.has_memory_or_rsi_tool = true;
      }
      const stopReason = _str(message.stopReason);
      if (stopReason) currentTurn.stop_reasons.push(stopReason);
      const usage = _readUsageNumbers(message.usage);
      currentTurn.total_tokens += usage.tokens;
      currentTurn.cost_total += usage.cost;
      totalTokens += usage.tokens;
      costTotal += usage.cost;
      continue;
    }

    if (role === "toolResult") {
      const toolName = _str(message.toolName) || "unknown";
      const rawOutput = _extractTextBlocks(effectiveContent);
      const isError = message.isError === true;
      const result: TraceToolResult = {
        tool_call_id: _str(message.toolCallId),
        tool_name: toolName,
        is_error: isError,
        output_excerpt: _redactSecrets(_clip(rawOutput, MAX_OUTPUT_CHARS)),
        output_chars: rawOutput.length,
      };
      currentTurn.tool_results.push(result);
      if (toolName.startsWith(RSI_TOOL_PREFIX)) {
        currentTurn.has_memory_or_rsi_tool = true;
      }
      continue;
    }

    if (role === "bashExecution") {
      if (message.excludeFromContext === true) continue;
      const command = _redactSecrets(_str(message.command));
      const output = _redactSecrets(_str(message.output));
      const exitCode =
        typeof message.exitCode === "number" ? message.exitCode : undefined;
      const cancelled = message.cancelled === true;
      const bash: TraceBashExecution = {
        entry_id: _str(entry.id),
        command,
        output_excerpt: _clip(output, MAX_OUTPUT_CHARS),
        exit_code: exitCode,
        cancelled,
        is_error: (exitCode !== undefined && exitCode !== 0) || cancelled,
      };
      currentTurn.bash_executions.push(bash);
    }
  }

  const isRsiArtifact =
    turns.length > 0 &&
    turns.every(
      (turn) =>
        turn.has_memory_or_rsi_tool ||
        turn.user_text.startsWith("Review session pi:"),
    );

  return {
    session_id: sessionId,
    path: jsonlPath,
    sha256,
    cwd,
    workspace_name: _workspaceName(cwd),
    started_at: startedAt || (turns[0]?.ts ?? 0),
    updated_at: updatedAt || startedAt,
    model_id: modelId,
    turns,
    compactions,
    total_tokens: totalTokens,
    cost_total: costTotal,
    is_rsi_artifact: isRsiArtifact,
  };
}

/** Discover and preflight Pi JSONL sessions by workspace, time window, and abort signals. */
export function discoverRsiSessions(
  options: DiscoverRsiOptions,
): DiscoverRsiResult {
  const prep = _prepareScanFiles(options);
  return _runScanSync(prep, options);
}

/** Non-blocking async variant for TUI with progress callbacks and AbortSignal support. */
export async function discoverRsiSessionsAsync(
  options: DiscoverRsiOptions,
): Promise<DiscoverRsiResult> {
  const prep = _prepareScanFiles(options);
  const state = _initScanState();

  for (let i = 0; i < prep.candidates.length; i++) {
    options.signal?.throwIfAborted();
    const file = prep.candidates[i];
    _processOneFile(file.path, prep, options, state);
    options.onProgress?.({
      scanned_files: i + 1,
      total_files: prep.candidates.length,
      matched: state.selectedSessions.length,
      current_path: file.path,
    });
    if (
      (options.maxAll !== undefined && state.allSessions.length >= options.maxAll) ||
      (options.maxSelected !== undefined &&
        state.selectedSessions.length >= options.maxSelected)
    ) {
      break;
    }
    if ((i + 1) % 4 === 0) {
      await _yieldToEventLoop();
    }
  }

  return _finalizeScan(state);
}

/** Fast header-only workspace discovery (reads only the first 4KB line of recent JSONLs). */
export async function discoverRsiWorkspacesAsync(options: {
  sessionsRoot?: string;
  window: RsiWindowPreset;
  nowMs?: number;
  signal?: AbortSignal;
  onProgress?: (scanned: number, total: number) => void;
}): Promise<WorkspaceSummary[]> {
  const root = resolve(options.sessionsRoot ?? getDefaultSessionsRoot());
  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs = _windowCutoffMs(options.window, nowMs);
  const files = existsSync(root)
    ? _jsonlFilesWithStat(root, cutoffMs)
    : [];
  const byCwd = new Map<string, WorkspaceSummary>();

  for (let i = 0; i < files.length; i++) {
    options.signal?.throwIfAborted();
    const file = files[i];
    const header = _readSessionHeaderOnly(file.path);
    if (header && header.cwd) {
      const normalizedCwd = _normalizePath(header.cwd) ?? header.cwd;
      const existing = byCwd.get(normalizedCwd);
      if (existing) {
        existing.session_count += 1;
        if (file.mtimeMs > existing.latest_mtime_ms) {
          existing.latest_mtime_ms = file.mtimeMs;
        }
      } else {
        byCwd.set(normalizedCwd, {
          cwd: normalizedCwd,
          workspace_name: _workspaceName(normalizedCwd),
          session_count: 1,
          latest_mtime_ms: file.mtimeMs,
        });
      }
    }
    options.onProgress?.(i + 1, files.length);
    if ((i + 1) % 20 === 0) {
      await _yieldToEventLoop();
    }
  }

  return [...byCwd.values()].sort(
    (a, b) =>
      b.latest_mtime_ms - a.latest_mtime_ms ||
      b.session_count - a.session_count,
  );
}

interface PreparedScan {
  candidates: Array<{ path: string; mtimeMs: number }>;
  cutoffMs: number | undefined;
  targetCwd: string | undefined;
  normalizedTargetId: string | undefined;
}

interface ScanState {
  totalScanned: number;
  skippedClean: number;
  skippedRsiArtifacts: number;
  allSessions: DiscoveredRsiSession[];
  selectedSessions: DiscoveredRsiSession[];
}

function _initScanState(): ScanState {
  return {
    totalScanned: 0,
    skippedClean: 0,
    skippedRsiArtifacts: 0,
    allSessions: [],
    selectedSessions: [],
  };
}

function _prepareScanFiles(options: DiscoverRsiOptions): PreparedScan {
  const root = resolve(options.sessionsRoot ?? getDefaultSessionsRoot());
  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs =
    options.scope === "single_session"
      ? undefined
      : _windowCutoffMs(options.window, nowMs);
  const targetCwd =
    options.scope === "current_project"
      ? _normalizePath(options.currentCwd)
      : options.scope === "workspace"
        ? _normalizePath(options.targetCwd)
        : undefined;
  const normalizedTargetId = options.sessionId
    ? _normalizeSessionId(options.sessionId)
    : undefined;
  const candidates = existsSync(root)
    ? _jsonlFilesWithStat(root, cutoffMs)
    : [];
  return {
    candidates,
    cutoffMs:
      options.scope === "single_session"
        ? undefined
        : _windowCutoffMs(options.window, nowMs),
    targetCwd,
    normalizedTargetId,
  };
}

function _runScanSync(
  prep: PreparedScan,
  options: DiscoverRsiOptions,
): DiscoverRsiResult {
  const state = _initScanState();
  for (let i = 0; i < prep.candidates.length; i++) {
    options.signal?.throwIfAborted();
    const file = prep.candidates[i];
    _processOneFile(file.path, prep, options, state);
    if (
      (options.maxAll !== undefined && state.allSessions.length >= options.maxAll) ||
      (options.maxSelected !== undefined &&
        state.selectedSessions.length >= options.maxSelected)
    ) {
      break;
    }
  }
  return _finalizeScan(state);
}

function _processOneFile(
  path: string,
  prep: PreparedScan,
  options: DiscoverRsiOptions,
  state: ScanState,
): void {
  // Fast 4KB header pre-check before reading/hashing multi-MB JSONL files.
  const header = _readSessionHeaderOnly(path);
  if (!header || !header.id || !header.cwd) return;
  const sessionId = `pi:${header.id}`;
  if (
    options.scope === "single_session" &&
    prep.normalizedTargetId &&
    sessionId !== prep.normalizedTargetId
  ) {
    return;
  }
  if (prep.targetCwd && _normalizePath(header.cwd) !== prep.targetCwd) {
    return;
  }

  const requiredAborts =
    options.scope === "single_session" || options.includeClean
      ? 0
      : (options.minAborts ?? 1);
  if (requiredAborts > 0) {
    const raw = readFileSync(path, "utf8");
    const roughCount = (raw.match(RAW_ABORT_HINT_RE) ?? []).length;
    if (roughCount < requiredAborts) {
      state.totalScanned++;
      state.skippedClean++;
      return;
    }
  }

  let trace: SessionTrace | undefined;
  try {
    trace = parsePiSessionTrace(path);
  } catch {
    return;
  }
  if (!trace || !trace.turns.length) return;
  if (prep.cutoffMs !== undefined && trace.updated_at < prep.cutoffMs) {
    return;
  }

  state.totalScanned++;
  if (trace.is_rsi_artifact) {
    state.skippedRsiArtifacts++;
    return;
  }

  const signals = mineFrictionSignals(trace);

  const item: DiscoveredRsiSession = {
    session_id: trace.session_id,
    path: trace.path,
    sha256: trace.sha256,
    cwd: trace.cwd,
    workspace_name: trace.workspace_name,
    started_at: trace.started_at,
    updated_at: trace.updated_at,
    model_id: trace.model_id,
    turn_count: trace.turns.length,
    total_tokens: trace.total_tokens,
    cost_total: trace.cost_total,
    has_compaction: trace.compactions.length > 0,
    first_user_preview: _clip(
      trace.turns[0].user_text.replace(/\s+/g, " "),
      MAX_PREVIEW_CHARS,
    ),
    signals,
    is_rsi_artifact: trace.is_rsi_artifact,
  };
  state.allSessions.push(item);

  if (requiredAborts > 0 && signals.length < requiredAborts) {
    state.skippedClean++;
    return;
  }
  state.selectedSessions.push(item);
}

function _finalizeScan(state: ScanState): DiscoverRsiResult {
  state.allSessions.sort((a, b) => b.updated_at - a.updated_at);
  state.selectedSessions.sort(
    (a, b) => b.signals.length - a.signals.length || b.updated_at - a.updated_at,
  );

  return {
    total_scanned: state.totalScanned,
    skipped_clean: state.skippedClean,
    skipped_rsi_artifacts: state.skippedRsiArtifacts,
    all_sessions: state.allSessions,
    selected_sessions: state.selectedSessions,
  };
}

/** Build a bounded, information-dense trace summary for the isolated RSI reviewer. */
export function formatTraceForReview(
  trace: SessionTrace,
  maxChars = 48_000,
): string {
  const lines: string[] = [
    `Session: ${trace.session_id}`,
    `Workspace: ${trace.workspace_name} (${trace.cwd})`,
    `Turns: ${trace.turns.length} | Compactions: ${trace.compactions.length} | Total tokens: ${trace.total_tokens}`,
    "",
  ];

  for (const turn of trace.turns) {
    if (turn.compacted_before_turn) {
      lines.push("--- [COMPACTION OCCURRED BEFORE THIS TURN] ---");
    }
    lines.push(
      `[Turn ${turn.turn_index} | entry:${turn.user_entry_id} | tokens:${turn.total_tokens}]`,
    );
    lines.push(`User: ${_clip(turn.user_text, 800)}`);
    if (turn.tool_calls.length) {
      lines.push("Tools called:");
      for (const call of turn.tool_calls.slice(0, 20)) {
        lines.push(`  - ${call.name}(${call.arguments_preview})`);
      }
      if (turn.tool_calls.length > 20) {
        lines.push(`  - ... (${turn.tool_calls.length - 20} more calls)`);
      }
    }
    const errors = turn.tool_results.filter((res) => res.is_error);
    if (errors.length) {
      lines.push("Tool errors:");
      for (const err of errors.slice(0, 8)) {
        lines.push(`  - ${err.tool_name}: ${err.output_excerpt}`);
      }
    }
    for (const bash of turn.bash_executions) {
      const flag = bash.is_error ? "ERROR" : "ok";
      lines.push(`Bash [${flag}]: ${bash.command}`);
      if (bash.is_error && bash.output_excerpt) {
        lines.push(`  Output: ${bash.output_excerpt}`);
      }
    }
    if (turn.assistant_texts.length) {
      const merged = turn.assistant_texts.join("\n");
      lines.push(`Assistant: ${_clip(merged, 900)}`);
    }
    lines.push("");
  }

  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  const head = Math.floor(maxChars * 0.45);
  const tail = maxChars - head - 80;
  return `${joined.slice(0, head)}\n\n... [middle trace truncated: ${joined.length - maxChars} chars omitted] ...\n\n${joined.slice(-tail)}`;
}

function _resolveActiveBranch(
  entries: Record<string, unknown>[],
): Record<string, unknown>[] {
  if (!entries.length) return [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    if (typeof entry.id === "string" && entry.id) {
      byId.set(entry.id, entry);
    }
  }
  if (!byId.size) return entries;
  const leaf = entries[entries.length - 1];
  if (typeof leaf.id !== "string") return entries;

  const branch: Record<string, unknown>[] = [];
  const visited = new Set<string>();
  let cursor: Record<string, unknown> | undefined = leaf;
  while (cursor) {
    const id = typeof cursor.id === "string" ? cursor.id : "";
    if (id && visited.has(id)) break;
    if (id) visited.add(id);
    branch.push(cursor);
    const parentId: string =
      typeof cursor.parentId === "string" ? cursor.parentId : "";
    cursor = parentId ? byId.get(parentId) : undefined;
  }
  branch.reverse();
  return branch;
}

function _extractTextBlocks(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (block): block is { type: string; text?: string } =>
        Boolean(block) &&
        typeof block === "object" &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string",
    )
    .map((block) => block.text!.trim())
    .filter(Boolean)
    .join("\n");
}

function _extractToolCalls(content: unknown): TraceToolCall[] {
  if (!Array.isArray(content)) return [];
  const calls: TraceToolCall[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const item = block as Record<string, unknown>;
    if (item.type !== "toolCall") continue;
    const name = _str(item.name) || "unknown";
    const args = item.arguments;
    const targetPath = _extractTargetPath(args);
    let preview = "";
    try {
      preview = _redactSecrets(_clip(JSON.stringify(args ?? {}), MAX_ARG_CHARS));
    } catch {
      preview = "{}";
    }
    calls.push({
      id: _str(item.id),
      name,
      arguments_preview: preview,
      ...(targetPath ? { target_path: targetPath } : {}),
    });
  }
  return calls;
}

function _extractTargetPath(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const obj = args as Record<string, unknown>;
  for (const key of ["path", "file_path", "filePath", "target", "command"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) {
      return obj[key].trim().slice(0, 120);
    }
  }
  return undefined;
}

function _readUsageNumbers(usage: unknown): { tokens: number; cost: number } {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
    return { tokens: 0, cost: 0 };
  }
  const obj = usage as Record<string, unknown>;
  const input = typeof obj.input === "number" ? obj.input : 0;
  const output = typeof obj.output === "number" ? obj.output : 0;
  const cacheRead = typeof obj.cacheRead === "number" ? obj.cacheRead : 0;
  const cacheWrite = typeof obj.cacheWrite === "number" ? obj.cacheWrite : 0;
  const costObj =
    obj.cost && typeof obj.cost === "object"
      ? (obj.cost as Record<string, unknown>)
      : undefined;
  const cost = typeof costObj?.total === "number" ? costObj.total : 0;
  return { tokens: input + output + cacheRead + cacheWrite, cost };
}

function _parseJsonlRecords(raw: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      records.push(parsed as Record<string, unknown>);
    }
  }
  return records;
}

function _jsonlFilesWithStat(
  root: string,
  cutoffMs: number | undefined,
): Array<{ path: string; mtimeMs: number }> {
  const files: Array<{ path: string; mtimeMs: number }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        try {
          const mtimeMs = statSync(path).mtimeMs;
          if (cutoffMs === undefined || mtimeMs >= cutoffMs) {
            files.push({ path, mtimeMs });
          }
        } catch {
          // Ignore disappeared files during scan.
        }
      }
    }
  };
  walk(root);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files;
}

function _readSessionHeaderOnly(
  jsonlPath: string,
): { id: string; cwd: string } | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(jsonlPath, "r");
    const buf = Buffer.allocUnsafe(4096);
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead <= 0) return undefined;
    const chunk = buf.subarray(0, bytesRead).toString("utf8");
    const newlineIdx = chunk.indexOf("\n");
    const firstLine = (newlineIdx === -1 ? chunk : chunk.slice(0, newlineIdx)).trim();
    if (!firstLine) return undefined;
    const parsed = JSON.parse(firstLine) as Record<string, unknown>;
    if (parsed.type !== "session") return undefined;
    const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
    const cwd = typeof parsed.cwd === "string" ? parsed.cwd.trim() : "";
    if (!id || !cwd) return undefined;
    return { id, cwd };
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function _yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function _windowCutoffMs(
  window: RsiWindowPreset,
  nowMs: number,
): number | undefined {
  if (window === "all") return undefined;
  if (window === "today") {
    const local = new Date(nowMs);
    local.setHours(0, 0, 0, 0);
    return local.getTime();
  }
  const days = window === "7d" ? 7 : window === "14d" ? 14 : 30;
  return nowMs - days * 86_400_000;
}

function _normalizeSessionId(sessionId: string): string {
  const trimmed = sessionId.trim();
  return trimmed.startsWith("pi:") ? trimmed : `pi:${trimmed}`;
}

function _normalizePath(path: string | undefined): string | undefined {
  if (!path || !path.trim()) return undefined;
  return resolve(path.trim()).replace(/\/+$/, "") || "/";
}

function _workspaceName(cwd: string): string {
  const cleaned = cwd.replaceAll("\\", "/").replace(/\/+$/, "");
  return basename(cleaned) || cleaned;
}

function _timestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function _redactSecrets(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._-]{12,}/gi, "Bearer [REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{12,})/g, "[REDACTED_SECRET]");
}

function _clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}…`;
}

function _str(value: unknown): string {
  return typeof value === "string" ? value : "";
}
