---
description: Run E2E scenarios and review their inputs and outputs
argument-hint: "[scenario-id]"
---

Run the project E2E command from the repository root:

`npm run eval:e2e -- run --scenario ${1:-all}`

Use the configured `PI_PROVIDER` and `PI_MODEL`. If the command reports that a
provider/model is missing, stop and ask me. Do not guess a model.

After the run, read the `scenario-io.json` path printed by the command. Review
each scenario input and final output. Report the overall and per-scenario
verdicts from that file. Do not inspect raw traces, storage snapshots, or
before/after payloads. Do not change the deterministic verdict based on
subjective answer quality. If the command exits nonzero, still read the I/O file
when it exists, then report its verdict and the command failure.
