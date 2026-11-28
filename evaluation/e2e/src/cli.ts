import { runEvaluation } from "./runner.ts";
export type { RunOptions } from "./runner.ts";

runEvaluation(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
