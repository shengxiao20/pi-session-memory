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

## Run scenarios

The runner uses the configured `PI_PROVIDER` and `PI_MODEL` when both are set.
You can also pass model IDs directly. Replace these example values with models
available in your Pi configuration:

```bash
npm run eval:e2e -- run \
  --agent provider/model \
  --judge provider/model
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

The report includes per-step and run-level model usage, token totals, and
estimated costs. Cost estimates use the project price table; actual bills can
differ.

## Test the evaluator

```bash
npm run eval:test:e2e
```

## Protect evaluation data

Runs use real model providers and may incur API charges. The providers receive
the scenario prompts and model context. Run output contains prompts, answers,
tool traces, evidence, and reports. Keep it private and review it before you
share it. The default `evaluation/e2e/runs/` directory is excluded by
`.gitignore`; do not commit private run data.
