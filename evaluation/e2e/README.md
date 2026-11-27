# Real-Agent E2E tests

Run these commands from the repository root. E2E means end-to-end: the Agent selects and executes real plugin tools.

## Requirements

- Install the project dependencies with `npm install`.
- Use a Node.js version that supports `node:sqlite`. Node.js 22.22.2 is tested.
- Configure the Agent and Judge providers in Pi's `models.json` and `auth.json`, as required by your provider.
- Make the configured model endpoints available before running the scenario.

The runner reads model settings from `PI_CODING_AGENT_DIR`, or `~/.pi/agent` when that variable is unset.
It copies authentication and model settings to a private temporary home directory and removes that directory after execution.
Reports redact recorded credential values.

## Check the runner

Run type checking and local behavioral tests. These commands do not call models:

```bash
npm run typecheck
npm run eval:test:e2e
```

Validate and display the scenario definition:

```bash
npm run eval:e2e -- validate
npm run eval:e2e -- validate --scenario current-context-save
npm run eval:e2e -- validate --scenario okf-update
```

## Run a scenario

Specify the Agent and Judge models as `provider/model`:

```bash
npm run eval:e2e -- run \
  --agent hai-proxy-openai/gpt-6.1-sol \
  --judge hai-proxy-openai/gpt-6.1-sol
```

Replace these model identities with providers and models configured in your Pi installation.
If you omit the model options, both roles use `PI_PROVIDER` and `PI_MODEL`.
The Judge uses an independent context. It can use the same model as the Agent or a different model.

Select a scenario with `--scenario`. The default is `history-review`.

- `history-review`: retrieve two synthetic Pi histories and distinguish the provisional 14-day retention proposal from the final 7-day decision.
  Expected tools: `inspect_memory_knowledge` → `recall_memory` → `finish_memory_recall`.
- `current-context-save`: save the supplied Borealis rollout decision with `write_okf`, without retrieving history.
  Checks cover the current-context evidence, new meeting, and exact saved answer.
- `okf-update`: discover existing Borealis minutes through `inspect_memory_knowledge`, then append the current decision with `write_okf`.
  Checks require the same `meeting_id` and path, unchanged earlier content and evidence, and exactly one meeting.
  The production writer appends an update; it preserves the earlier record rather than replacing it.

Run the new scenarios:

```bash
npm run eval:e2e -- run --scenario current-context-save \
  --agent hai-proxy-openai/gpt-6.1-sol \
  --judge hai-proxy-openai/gpt-6.1-sol

npm run eval:e2e -- run --scenario okf-update \
  --agent hai-proxy-openai/gpt-6.1-sol \
  --judge hai-proxy-openai/gpt-6.1-sol
```

Each scenario has an explicit prompt, deterministic checks, and four independent Judge criteria.
The runner observes tool calls. It does not choose tools for the Agent.
Both new scenarios start without historical sessions and prohibit history tools and direct file-tool bypasses.
The update fixture uses the production writer and a random meeting ID, which the Agent must obtain from the catalogue.
The runner uses normal recall mode with Jev relevance filtering disabled. Historical review executes real retrieval and SQLite indexing.
All scenarios execute real OKF persistence. This suite excludes TUI selection and Discussion participants.

### Set the output directory and timeout

The output directory must be new. Its parent directory must exist.
`--timeout-ms` sets the overall scenario timeout in milliseconds. The default is `300000`.

```bash
npm run eval:e2e -- run \
  --agent hai-proxy-openai/gpt-6.1-sol \
  --judge hai-proxy-openai/gpt-6.1-sol \
  --out evaluation/e2e/runs/custom-run \
  --timeout-ms 300000
```

## Open the HTML report

Each run prints its status and HTML path:

```text
PASS: /path/to/evaluation/e2e/runs/history-review-XXXXXX
HTML: /path/to/evaluation/e2e/runs/history-review-XXXXXX/report.html
```

Open `report.html` in a browser. The report works offline and groups results by scenario and step.
It includes questions, complete Agent answers, check rules, verdicts, evidence, Judge responses, and actual tool calls.

The fixed template is `evaluation/e2e/report-template.html`.
The renderer fills this template with saved run data. It does not ask a model to generate HTML.

### Regenerate an existing report

Replace `<run-directory>` with the run directory printed by the runner:

```bash
npm run eval:e2e -- report "evaluation/e2e/runs/<run-directory>"
```

This command reads saved artifacts and makes no model calls. It writes `report.html` in the selected run directory.
Use it to apply template updates to an existing run.

### Combine saved runs

Replace the directory placeholders with existing run directories:

```bash
npm run eval:e2e -- report \
  "evaluation/e2e/runs/<first-run-directory>" \
  "evaluation/e2e/runs/<second-run-directory>" \
  --out evaluation/e2e/runs/combined-report.html
```

Each saved run becomes a separate scenario block. Without `--out`, the report is written in the first run directory.

## Read the results

- `PASS`: all deterministic checks and Judge criteria passed.
- `FAIL`: at least one deterministic check or Judge criterion failed.
- `ERROR`: execution or grading could not complete.
- `PENDING`: a report row has no recorded result yet.

The Judge cannot override a failed deterministic check. The `run` command exits successfully only for `PASS`.

Generated run directories are excluded from Git. They contain:

```text
<run-directory>/
├─ report.html
├─ summary.json
├─ metadata.json
├─ scenario.json
├─ events.jsonl
├─ preparation.json
├─ database.json
├─ fixtures/
├─ steps/<step-id>/
│  ├─ input.json
│  ├─ answer.md
│  ├─ checks.json
│  ├─ judge.json
│  └─ traces.json
├─ judge/<step-id>/
│  ├─ request.json
│  └─ response.json
└─ artifacts/
   ├─ agent-session.jsonl
   └─ knowledge/
```

Step IDs are `review`, `save`, and `update`, respectively. Update runs retain the initial OKF fixture under `fixtures/knowledge/`.
Interrupted runs can contain fewer artifacts. Their HTML reports show recorded errors and pending results.
