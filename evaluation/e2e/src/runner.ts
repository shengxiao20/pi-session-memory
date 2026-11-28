import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { scenarios } from "../config/scenarios.ts";
import { getScenario } from "./scenario.ts";
import { writeHtmlReport } from "./report/report.ts";

export interface RunOptions {
  repository: string;
  output: string;
  home: string;
  agent: string;
  judge: string;
  timeoutMs: number;
  scenario: string;
}

function modelIdentity(value: string | undefined): string {
  if (!value || !/^[^/]+\/.+$/.test(value)) throw new Error("Specify a model as provider/model");
  return value;
}

function collectSecrets(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => /^(apiKey|key|token|access|refresh|access_token|refresh_token)$/i.test(key) && typeof item === "string" && item.length > 3 ? [item] : collectSecrets(item));
}

export async function runEvaluation(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, options: {
    agent: { type: "string" }, judge: { type: "string" }, out: { type: "string" }, "timeout-ms": { type: "string", default: "300000" },
    scenario: { type: "string", default: "all" },
  }, allowPositionals: true });
  const command = positionals[0];
  if (command === "report") {
    if (positionals.length < 2) throw new Error("Usage: tsx evaluation/e2e/src/cli.ts report <run-directory>... [--out report.html]");
    const html = writeHtmlReport(positionals.slice(1).map(directory => resolve(directory)), values.out ? resolve(values.out) : undefined);
    console.log(`HTML: ${html}`);
    return;
  }
  if (positionals.length !== 1 || !["validate", "run"].includes(command!)) throw new Error(`Usage: tsx evaluation/e2e/src/cli.ts validate|run [--scenario all|${scenarios.map(scenario => scenario.id).join("|")}] [--agent provider/model] [--judge provider/model] [--out directory] [--timeout-ms 300000]; or report <run-directory>... [--out report.html]`);
  const batch = values.scenario === "all";
  const selected = batch ? scenarios.map(scenario => getScenario(scenario.id)) : [getScenario(values.scenario!)];
  if (command === "validate") {
    console.log(JSON.stringify(batch ? selected : selected[0], null, 2));
    return;
  }
  const defaultModel = process.env.PI_PROVIDER && process.env.PI_MODEL ? `${process.env.PI_PROVIDER}/${process.env.PI_MODEL}` : undefined;
  const agent = modelIdentity(values.agent ?? defaultModel);
  const judge = modelIdentity(values.judge ?? defaultModel);
  const timeoutMs = Number(values["timeout-ms"]);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error("Timeout must be a positive integer");
  const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  mkdirSync(join(repository, "evaluation/e2e/runs"), { recursive: true });
  const output = values.out ? resolve(values.out) : mkdtempSync(join(repository, `evaluation/e2e/runs/${values.scenario}-`));
  if (values.out) mkdirSync(output, { mode: 0o700 });
  chmodSync(output, 0o700);
  const raw = join(output, "raw");
  mkdirSync(raw, { mode: 0o700 });
  writeFileSync(join(raw, "index.json"), JSON.stringify(selected.map(scenario => scenario.id), null, 2));
  let passed = true;
  for (const scenario of selected) {
    const directory = join(raw, scenario.id);
    mkdirSync(directory, { mode: 0o700 });
    console.log(`Running ${scenario.id}: ${directory}`);
    const scenarioPassed = await runScenario({ repository, output: directory, agent, judge, timeoutMs, scenario: scenario.id });
    passed = passed && scenarioPassed;
  }
  const html = writeHtmlReport([output]);
  console.log(`HTML: ${html}`);
  process.exitCode = passed ? 0 : 1;
}

async function runScenario(options: Omit<RunOptions, "home">): Promise<boolean> {
  const { repository, output, agent, judge, timeoutMs } = options;
  const scenario = getScenario(options.scenario);
  writeFileSync(join(output, "scenario.json"), JSON.stringify(scenario, null, 2));
  const home = mkdtempSync(join(tmpdir(), "pi-memory-e2e-"));
  chmodSync(home, 0o700);
  const sourceAgentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent");
  const privateAgentDir = join(home, ".pi/agent");
  mkdirSync(privateAgentDir, { recursive: true, mode: 0o700 });
  const secrets: string[] = Object.entries(process.env).flatMap(([name, value]) => /(?:API_KEY|TOKEN|SECRET|PASSWORD)$/.test(name) && value && value.length > 3 ? [value] : []);
  const redact = (text: string) => secrets.reduce((result, secret) => result.replaceAll(secret, "[REDACTED]"), text);
  try {
    for (const name of ["auth.json", "models.json"]) {
      const source = join(sourceAgentDir, name);
      if (!existsSync(source)) continue;
      secrets.push(...collectSecrets(JSON.parse(readFileSync(source, "utf8"))));
      copyFileSync(source, join(privateAgentDir, name));
      chmodSync(join(privateAgentDir, name), 0o600);
    }
    const optionsPath = join(home, "run-options.json");
    writeFileSync(optionsPath, JSON.stringify({ ...options, home } satisfies RunOptions), { mode: 0o600 });
    const env = { ...process.env, HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: privateAgentDir, MEMORY_DB_PATH: join(home, "memory.db") };
    for (const name of ["PI_SESSION_FILE", "PI_SESSION_ID", "PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD"]) delete env[name as keyof typeof env];
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolveChild, reject) => {
      const child = spawn(process.execPath, ["--import", "tsx", join(repository, "evaluation/e2e/src/worker.ts"), optionsPath], { cwd: repository, env, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "", timedOut = false;
      child.stdout.on("data", chunk => { stdout += String(chunk); });
      child.stderr.on("data", chunk => { stderr += String(chunk); });
      const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("close", code => { clearTimeout(timer); resolveChild({ code, stdout, stderr, timedOut }); });
    });
    if (result.timedOut || !existsSync(join(output, "summary.json"))) {
      const error = result.timedOut ? "Scenario subprocess timed out" : "Scenario worker did not produce a report";
      writeFileSync(join(output, "summary.json"), JSON.stringify({ scenario: scenario.id, status: "ERROR", error: `${error}\n${result.stderr}\n${result.stdout}`, agent, judge }, null, 2));
    }
    // Apply credential redaction to every retained result, including worker errors.
    const { readdirSync } = await import("node:fs");
    const redactTree = (directory: string): void => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, item.name);
        if (item.isDirectory()) redactTree(path);
        else if (/\.(json|jsonl|md|txt)$/.test(item.name)) writeFileSync(path, redact(readFileSync(path, "utf8")));
      }
    };
    redactTree(output);
    const summary = JSON.parse(readFileSync(join(output, "summary.json"), "utf8")) as { status: string };
    console.log(`${summary.status}: ${output}`);
    return summary.status === "PASS" && result.code === 0;
  } finally {
    rmSync(home, { recursive: true });
  }
}
