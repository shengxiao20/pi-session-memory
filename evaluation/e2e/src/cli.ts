// Keep the npm command entry stable; execution modules own the workflow.
import { runEvaluation } from "./execution/runner.ts";
export type { RunOptions } from "./execution/options.ts";

runEvaluation(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
