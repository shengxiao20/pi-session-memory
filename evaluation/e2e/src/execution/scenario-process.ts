// Run one scenario in a private HOME and retain only redacted results.
// The worker owns Agent execution; this parent owns isolation and cleanup.
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { getScenario } from "../scenarios/scenario.ts";
import type { RunOptions } from "./options.ts";

function collectSecrets(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) =>
    /^(apiKey|key|token|access|refresh|access_token|refresh_token)$/i.test(
      key,
    ) &&
    typeof item === "string" &&
    item.length > 3
      ? [item]
      : collectSecrets(item),
  );
}

export async function runScenario(
  options: Omit<RunOptions, "home">,
): Promise<boolean> {
  const { repository, output, agent, timeoutMs } = options;
  const scenario = getScenario(options.scenario);
  writeFileSync(
    join(output, "scenario.json"),
    JSON.stringify(scenario, null, 2),
  );
  const home = mkdtempSync(join(tmpdir(), "pi-memory-e2e-"));
  chmodSync(home, 0o700);
  const sourceAgentDir =
    process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
  const privateAgentDir = join(home, ".pi/agent");
  mkdirSync(privateAgentDir, { recursive: true, mode: 0o700 });
  const secrets: string[] = Object.entries(process.env).flatMap(
    ([name, value]) =>
      /(?:API_KEY|TOKEN|SECRET|PASSWORD)$/.test(name) &&
      value &&
      value.length > 3
        ? [value]
        : [],
  );
  const redact = (text: string) =>
    secrets.reduce(
      (result, secret) => result.replaceAll(secret, "[REDACTED]"),
      text,
    );
  try {
    for (const name of ["auth.json", "models.json"]) {
      const source = join(sourceAgentDir, name);
      if (!existsSync(source)) continue;
      secrets.push(...collectSecrets(JSON.parse(readFileSync(source, "utf8"))));
      copyFileSync(source, join(privateAgentDir, name));
      chmodSync(join(privateAgentDir, name), 0o600);
    }
    const optionsPath = join(home, "run-options.json");
    writeFileSync(
      optionsPath,
      JSON.stringify({ ...options, home } satisfies RunOptions),
      { mode: 0o600 },
    );
    // Set isolation before imports can open the plugin database or history root.
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      PI_CODING_AGENT_DIR: privateAgentDir,
      MEMORY_DB_PATH: join(home, "memory.db"),
    };
    for (const name of [
      "PI_SESSION_FILE",
      "PI_SESSION_ID",
      "PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD",
    ])
      delete env[name as keyof typeof env];
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
      timedOut: boolean;
    }>((resolveChild, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          join(repository, "evaluation/e2e/src/execution/worker.ts"),
          optionsPath,
        ],
        { cwd: repository, env, stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdout = "",
        stderr = "",
        timedOut = false;
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, timeoutMs);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolveChild({ code, stdout, stderr, timedOut });
      });
    });
    if (result.timedOut || !existsSync(join(output, "summary.json"))) {
      const error = result.timedOut
        ? "Scenario subprocess timed out"
        : "Scenario worker did not produce a report";
      writeFileSync(
        join(output, "summary.json"),
        JSON.stringify(
          {
            scenario: scenario.id,
            assessmentScope: "scenario",
            assessmentVersion: 2,
            status: "ERROR",
            error: `${error}\n${result.stderr}\n${result.stdout}`,
            agent,
          },
          null,
          2,
        ),
      );
    }
    // Apply credential redaction to every retained result, including worker errors.
    const { readdirSync } = await import("node:fs");
    const redactTree = (directory: string): void => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, item.name);
        if (item.isDirectory()) redactTree(path);
        else if (/\.(json|jsonl|md|txt)$/.test(item.name))
          writeFileSync(path, redact(readFileSync(path, "utf8")));
      }
    };
    redactTree(output);
    const summary = JSON.parse(
      readFileSync(join(output, "summary.json"), "utf8"),
    ) as { status: string };
    console.log(`${summary.status}: ${output}`);
    return summary.status === "PASS" && result.code === 0;
  } finally {
    // Reports use retained files; the private history and credentials are removed.
    rmSync(home, { recursive: true });
  }
}
