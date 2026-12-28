import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  PI_SUBAGENT_DEPTH_ENV,
  type SubagentRunner,
  type SubagentRunnerInput,
  type SubagentRunnerResult,
  type SubagentUsage,
} from "./subagent-types.ts";

const MAX_OUTPUT_BYTES = 50 * 1024;

export function getSubagentDepth(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = env[PI_SUBAGENT_DEPTH_ENV];
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function isInsideSubagent(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return getSubagentDepth(env) >= 1;
}

export function buildPiSubagentArgs(options: {
  model?: string;
  thinkingLevel?: string;
  prompt: string;
}): string[] {
  const args: string[] = ["--mode", "json", "-p", "--no-session"];
  if (options.model) {
    args.push("--model", options.model);
  }
  if (options.thinkingLevel) {
    args.push("--thinking", options.thinkingLevel);
  }
  args.push(options.prompt);
  return args;
}

export function resolvePiInvocation(args: string[]): {
  command: string;
  args: string[];
} {
  const currentScript = process.argv[1];
  const isBunVirtual = currentScript?.startsWith("/$bunfs/root/");
  if (
    currentScript &&
    !isBunVirtual &&
    fs.existsSync(currentScript) &&
    /(?:^|[\\/])pi(?:\.[cm]?[jt]s)?$|cli\.[cm]?[jt]s$/i.test(currentScript)
  ) {
    return { command: process.execPath, args: [currentScript, ...args] };
  }

  const execName = path.basename(process.execPath).toLowerCase();
  const isGenericRuntime = /^(node|bun)(\.exe)?$/.test(execName);
  if (!isGenericRuntime) {
    return { command: process.execPath, args };
  }

  return { command: "pi", args };
}

function truncateOutput(text: string): string {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= MAX_OUTPUT_BYTES) return text;
  let cut = text.slice(0, MAX_OUTPUT_BYTES);
  while (Buffer.byteLength(cut, "utf8") > MAX_OUTPUT_BYTES) {
    cut = cut.slice(0, -1);
  }
  return `${cut}\n\n[Output truncated: ${bytes - Buffer.byteLength(cut, "utf8")} bytes omitted]`;
}

function extractAssistantText(message: any): string {
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) {
    return "";
  }
  const parts: string[] = [];
  for (const block of message.content) {
    if (block?.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n").trim();
}

export const defaultPiSubagentRunner: SubagentRunner = (
  input: SubagentRunnerInput,
): Promise<SubagentRunnerResult> => {
  const args = buildPiSubagentArgs({
    model: input.model,
    thinkingLevel: input.thinkingLevel,
    prompt: input.prompt,
  });
  const invocation = resolvePiInvocation(args);
  const nextDepth = getSubagentDepth(process.env) + 1;

  return new Promise<SubagentRunnerResult>((resolve) => {
    const usage: SubagentUsage = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
    };
    let turns = 0;
    let lastText = "";
    let stderr = "";
    let stopReason: string | undefined;
    let errorMessage: string | undefined;
    let wasAborted = false;
    let buffer = "";

    const proc = spawn(invocation.command, invocation.args, {
      cwd: input.cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        [PI_SUBAGENT_DEPTH_ENV]: String(nextDepth),
      },
    });

    const processLine = (line: string) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      if (event.type === "tool_execution_start" && typeof event.toolName === "string") {
        input.onProgress?.({
          turns,
          lastActivity: `tool:${event.toolName}`,
          usage: { ...usage },
        });
      }

      if (event.type === "message_end" && event.message) {
        const msg = event.message;
        if (msg.role === "assistant") {
          turns += 1;
          const text = extractAssistantText(msg);
          if (text) lastText = text;
          if (msg.usage) {
            usage.input += msg.usage.input || 0;
            usage.output += msg.usage.output || 0;
            usage.cacheRead += msg.usage.cacheRead || 0;
            usage.cacheWrite += msg.usage.cacheWrite || 0;
            usage.cost += msg.usage.cost?.total || 0;
          }
          if (typeof msg.stopReason === "string") stopReason = msg.stopReason;
          if (typeof msg.errorMessage === "string") {
            errorMessage = msg.errorMessage;
          }
          input.onProgress?.({
            turns,
            lastActivity: `turn ${turns}`,
            usage: { ...usage },
          });
        }
      }
    };

    proc.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    const onAbort = () => {
      wasAborted = true;
      proc.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (!proc.killed) proc.kill("SIGKILL");
      }, 3000);
      timer.unref?.();
    };

    if (input.signal.aborted) {
      onAbort();
    } else {
      input.signal.addEventListener("abort", onAbort, { once: true });
    }

    proc.on("error", (err) => {
      input.signal.removeEventListener("abort", onAbort);
      resolve({
        exitCode: 1,
        finalOutput: "",
        stderr: stderr || err.message,
        turns,
        usage,
        errorMessage: err.message,
        aborted: wasAborted,
      });
    });

    proc.on("close", (code) => {
      input.signal.removeEventListener("abort", onAbort);
      if (buffer.trim()) processLine(buffer);
      resolve({
        exitCode: code ?? (wasAborted ? 130 : 1),
        finalOutput: truncateOutput(lastText),
        stderr: stderr.trim(),
        turns,
        usage,
        stopReason,
        errorMessage,
        aborted: wasAborted,
      });
    });
  });
};
