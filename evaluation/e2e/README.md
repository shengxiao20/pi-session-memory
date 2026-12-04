# E2E evaluation commands

Run these commands from the repository root.

## Validate scenarios

```bash
npm run eval:e2e -- validate
```

Validate one scenario:

```bash
npm run eval:e2e -- validate --scenario discussion-workflow
```

Scenario names: `normal-workflow`, `discussion-workflow`,
`current-context-save`, and `okf-update`.

These scenarios exercise native OKF file authoring. The main agent collects
history or consultation evidence, uses native `read`, `write`, `edit`, or `bash`
tools for the requested file changes, and runs `validate_okf` afterward.
Discussion completion returns evidence and releases participants; it does not
write minutes. Append steps read the original file before changing it and
preserve earlier text, identity, and evidence.

The old inspection and OKF writer tools are forbidden in these scenarios.
This evaluator does not cover ontology editing, SDK compilation, or deployment.

## Run scenarios

The runner uses the configured `PI_PROVIDER` and `PI_MODEL` when both are set.
You can also pass model IDs directly. Replace these example values with models
available in your Pi configuration:

```bash
npm run eval:e2e -- run \
  --agent custom/gpt-5.6-luna \
  --judge custom/gpt-5.6-luna
```

Run one scenario:

```bash
npm run eval:e2e -- run --scenario discussion-workflow \
  --agent provider/model \
  --judge provider/model
```

The default scenario is `all`. Set `--timeout-ms` to change the per-scenario
timeout. Use `--out <directory>` to choose an output directory.

## Generate reports

Each run generates an HTML report in its output directory. Regenerate one:

```bash
npm run eval:e2e -- report "evaluation/e2e/runs/<run-directory>"
```

Combine saved runs into one report:

```bash
npm run eval:e2e -- report \
  "evaluation/e2e/runs/<first-run-directory>" \
  "evaluation/e2e/runs/<second-run-directory>" \
  --out evaluation/e2e/runs/combined-report.html
```

The HTML report shows model usage for each step, each run, and all included
runs. It separates the main agent, consultation participants, and Judge.
Request records include provider, model, SDK usage, and estimates saved in each
step's `metrics.json`. Tool calls are separate from model request counts.

Token totals use SDK `usage.totalTokens`. Reasoning tokens are an output subset,
not an additional category to add to that total. Report generation reads saved
per-request estimates rather than applying current prices to older runs.
Prices come from `src/history/model-pricing.ts`; USD and CNY totals stay separate.
Missing usage and unpriced requests receive explicit diagnostics instead of
zero-cost estimates. Failed and unfinished requests are also flagged; available
usage and estimates remain visible. Actual bills can differ.

Usage comes from SDK model responses; an OTel recorder, exporter, or collector
is unnecessary for this report. Tool traces support workflow checks separately.
Successful trace checks alone establish neither content accuracy nor deployment.

## Test the evaluator

```bash
npm run eval:test:e2e
```

This command runs evaluator behavior tests. Some tests construct artifact and
trace fixtures; a passing test suite differs from a full real-provider scenario
run. Use `run` above for that integration check and inspect its deterministic
checks, Judge result, and saved artifacts.

## Protect evaluation data

Runs use real model providers and may incur API charges. The providers receive
the scenario prompts and model context. Run output contains prompts, answers,
tool traces, evidence, and reports. Keep it private and review it before you
share it. The default `evaluation/e2e/runs/` directory is excluded by
`.gitignore`; do not commit private run data.
