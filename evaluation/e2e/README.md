# E2E evaluation commands

Run from the repository root.

## Validate scenarios

```bash
npm run eval:e2e -- validate
```

## Run all scenarios

```bash
npm run eval:e2e -- run \
  --agent openai/gpt-6.1-sol \
  --judge openai/gpt-6.1-sol
```

## Run one scenario

```bash
# Scenarios: normal-workflow, discussion-workflow, current-context-save, okf-update
npm run eval:e2e -- run --scenario discussion-workflow \
  --agent openai/gpt-6.1-sol \
  --judge openai/gpt-6.1-sol
```

## Regenerate a saved report

```bash
npm run eval:e2e -- report "evaluation/e2e/runs/<run-directory>"
```

## Combine saved reports

```bash
npm run eval:e2e -- report \
  "evaluation/e2e/runs/<first-run-directory>" \
  "evaluation/e2e/runs/<second-run-directory>" \
  --out evaluation/e2e/runs/combined-report.html
```

## Test the evaluator

```bash
npm run eval:test:e2e
```
