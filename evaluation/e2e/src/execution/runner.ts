// Dispatch CLI commands, select scenarios, and collect retained batch results.
// Model execution runs in child processes; offline reports need no model calls.
import { mkdirSync, mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { scenarios } from "../../config/scenarios.ts";
import { getScenario } from "../scenarios/scenario.ts";
import { writeHtmlReport } from "../report/report.ts";
import { runScenario } from "./scenario-process.ts";

export type { RunOptions } from "./options.ts";

function modelIdentity(value: string | undefined): string {
  if (!value || !/^[^/]+\/.+$/.test(value))
    throw new Error("Specify a model as provider/model");
  return value;
}

export async function runEvaluation(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    options: {
      agent: { type: "string" },
      judge: { type: "string" },
      out: { type: "string" },
      "timeout-ms": { type: "string", default: "300000" },
      scenario: { type: "string", default: "all" },
    },
    allowPositionals: true,
  });
  const command = positionals[0];
  if (command === "report") {
    if (positionals.length < 2)
      throw new Error(
        "Usage: tsx evaluation/e2e/src/cli.ts report <run-directory>... [--out report.html]",
      );
    const html = writeHtmlReport(
      positionals.slice(1).map((directory) => resolve(directory)),
      values.out ? resolve(values.out) : undefined,
    );
    console.log(`HTML: ${html}`);
    return;
  }
  if (positionals.length !== 1 || !["validate", "run"].includes(command!))
    throw new Error(
      `Usage: tsx evaluation/e2e/src/cli.ts validate|run [--scenario all|${scenarios.map((scenario) => scenario.id).join("|")}] [--agent provider/model] [--judge provider/model (ignored)] [--out directory] [--timeout-ms 300000]; or report <run-directory>... [--out report.html]`,
    );
  const batch = values.scenario === "all";
  const selected = batch
    ? scenarios.map((scenario) => getScenario(scenario.id))
    : [getScenario(values.scenario!)];
  if (command === "validate") {
    console.log(JSON.stringify(batch ? selected : selected[0], null, 2));
    return;
  }
  const defaultModel =
    process.env.PI_PROVIDER && process.env.PI_MODEL
      ? `${process.env.PI_PROVIDER}/${process.env.PI_MODEL}`
      : undefined;
  const agent = modelIdentity(values.agent ?? defaultModel);
  if (values.judge) {
    console.warn("Ignoring --judge; E2E assessment uses deterministic checks.");
  }
  const timeoutMs = Number(values["timeout-ms"]);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new Error("Timeout must be a positive integer");
  const repository = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../..",
  );
  mkdirSync(join(repository, "evaluation/e2e/runs"), { recursive: true });
  const output = values.out
    ? resolve(values.out)
    : mkdtempSync(join(repository, `evaluation/e2e/runs/${values.scenario}-`));
  if (values.out) mkdirSync(output, { mode: 0o700 });
  chmodSync(output, 0o700);
  const raw = join(output, "raw");
  mkdirSync(raw, { mode: 0o700 });
  writeFileSync(
    join(raw, "index.json"),
    JSON.stringify(
      selected.map((scenario) => scenario.id),
      null,
      2,
    ),
  );
  // Complete every selected scenario, while preserving any earlier failure.
  let passed = true;
  for (const scenario of selected) {
    const directory = join(raw, scenario.id);
    mkdirSync(directory, { mode: 0o700 });
    console.log(`Running ${scenario.id}: ${directory}`);
    const scenarioPassed = await runScenario({
      repository,
      output: directory,
      agent,
      timeoutMs,
      scenario: scenario.id,
    });
    passed = passed && scenarioPassed;
  }
  const html = writeHtmlReport([output]);
  console.log(`HTML: ${html}`);
  process.exitCode = passed ? 0 : 1;
}
