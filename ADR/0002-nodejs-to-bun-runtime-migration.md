# ADR 0002: Adopt Bun as the project runtime

**Status:** Accepted; local verification complete, hosted CI pending
**Date:** 2026-12-07

## Context

This TypeScript package runs as a Pi extension. The Pi host selects the
JavaScript runtime. The project uses Node-compatible APIs, including
`node:sqlite`, `node:worker_threads`, `node:http`, and `node:child_process`.

The migration was evaluated on macOS arm64 with Node.js v22.22.2, Bun v1.4.5,
and Pi v1.8.0. Bun v1.4.5 is now the pinned project runtime for scripts,
tests, packaging checks, and CI. The implementation retains Node-compatible
APIs where Bun supports them; it does not convert the source to Bun-only APIs.

The measurements below compare the same TypeScript source under both
runtimes. They measure runtime behavior, not source conversion or deployment.

## Decision

Adopt Bun v1.4.5 for project development and verification. Pin it in
`packageManager` and exact `devDependencies.bun`, use Bun for project scripts
and CI, and commit `bun.lock`. Keep `package-lock.json` synchronized so npm
source checkouts can install the same toolchain.

Keep using Node-compatible `node:` APIs. Validate the extension in a real Pi
CLI process launched by Bun. The package cannot select the runtime of an
external Pi installation; that host must launch Pi with Bun to use Bun.

Accept Bun's lack of a hard worker heap limit for this release. Keep Node's
`resourceLimits.maxOldGenerationSizeMb` setting and enable Bun's `smol` worker
profile. Treat `smol` as a memory-use mitigation, not a numeric cap.

## Developer installation boundary

- `packageManager` records the Bun version but npm does not install the
  executable from that field. The exact `bun@1.4.5` development dependency
  makes `npm install` in a source checkout install Bun under
  `node_modules/.bin`, where npm scripts can find it.
- Both lockfiles contain Bun and its optional platform packages. `bun.lock`
  serves Bun installs; `package-lock.json` supports npm installs.
- Bun remains development-only, not a plugin runtime dependency. When the
  package is installed as a dependency, npm normally omits its development
  dependencies. Pi owns the extension's runtime; its normal npm launcher uses
  Node. Bun runs the extension only when Pi itself is explicitly launched under
  Bun. The extension keeps Node-compatible APIs.

## Measurements

The extension benchmark loaded `extensions/index.ts` and registered it against
a fake Pi API. Node used `node --import tsx`; Bun loaded the same TypeScript
entry. One warm-up per runtime preceded 20 alternating fresh-process samples.
Both runtimes registered 22 tools, 3 commands, and 9 event handlers.

The SQLite benchmark used a new temporary database for each of five runs per
runtime. Each database contained 100 synthetic sessions and 10,000 synthetic
turns. Inserts ran in one transaction and exercised the FTS5 triggers. The
recall query used `recallTurns`, returned 20 rows, and matched 500 candidates.
Each run took one first-query sample, then 10 warm-ups and 100 warm-query
samples. Reported SQLite values are medians across the five runs; warm-query
p95 is the median of the five per-run p95 values.

| Workload | Node.js v22.22.2 | Bun v1.4.5 | Comparison |
| --- | ---: | ---: | --- |
| Fresh extension import and registration, median (20 samples) | 1,006.848 ms | 320.255 ms | Bun 3.14× faster; 68.2% lower latency |
| Empty database open and schema setup, median (5 runs) | 1.969 ms | 3.996 ms | Bun took 2.03× as long; about 2 ms more |
| Insert 10,000 synthetic turns with FTS5 triggers, median (5 runs) | 269.889 ms (37.1k turns/s) | 103.439 ms (96.7k turns/s) | Bun 2.61× faster; 61.7% lower latency |
| First recall query over 500 candidates, median (5 runs) | 1.915 ms | 1.238 ms | Bun 1.55× faster; 35.3% lower latency |
| Warm recall median / p95 | 0.823 / 0.931 ms | 0.689 / 0.725 ms | Bun 1.19× faster at the median; p95 was 22.1% lower |
| `ontology-constraints.test.ts` elapsed time, median (5 runs) | 2.355 s | 0.749 s | Bun 3.14× faster; both passed |

The Node.js and Bun recall runs returned the same ordered top 20 turn IDs.
Both reported 500 FTS5 candidates. These results use synthetic data and do
not predict latency on a user's history database.

## Compatibility results

- `bun install --frozen-lockfile` completed with the committed Bun lockfile.
- `bun run test` passed on Bun v1.4.5. This ran typecheck, lint, packaging
  checks, and every test command in the project test script.
- After adding Bun as a development dependency, `npm run typecheck` and the
  full `npm test` script passed through npm. `npm ls bun --depth=0` reported
  `bun@1.4.5`; npm scripts resolved its local executable from
  `node_modules/.bin`.
- The package-runtime integration test packed the project with `bun pm pack`,
  installed the package in an isolated consumer with Bun, and passed installed
  imports, read-only setup, validation, and missing-resource checks.
- The Pi v1.8.0 JavaScript CLI ran under Bun v1.4.5 with the project extension
  loaded through Pi's `--extension` option. The extension registered 22 tools,
  3 commands, and 9 event handlers. The isolated agent directory had no model
  configured, so Pi warned that no models were available. No model request was
  made. This verifies host startup and extension registration, not interactive
  inference.
- Bun-hosted tests passed for `node:sqlite`, FTS5 indexing, the production
  `recallTurns` path, and worker-backed SHACL validation. The Node and Bun
  synthetic recall runs produced identical ordered results. A minimal Node.js
  v22.22.2 worker also started with both `smol` and `resourceLimits` options.
- Bun did not run two dependency lifecycle scripts. `@google/genai`'s
  `preinstall` only prints a no-op message. `protobufjs`'s `postinstall` checks
  a dependency version scheme and may print a warning; it does not generate
  runtime files. The full suite and package-runtime check passed without
  either script.
- The download-history workflow now runs its chart script with Bun. The test
  workflow installs Bun v1.4.5 with a frozen lockfile on Ubuntu and macOS.
  Hosted workflow results are pending; local verification ran on macOS arm64.
- The npm package version, `README.md`, `CHANGELOG.md`, and `github-page/`
  remain unchanged.

## Compatibility adjustments

- `src/settings/user-home.ts` resolves `HOME` or `USERPROFILE` at use time
  before falling back to the runtime home API. Bun tests can change those
  environment variables after process startup, so this keeps temporary-home
  tests isolated from the real user directory.
- Filesystem operations that tests replace for failure injection use the
  mutable default `node:fs` object. The tests no longer depend on Node's
  `syncBuiltinESMExports`, which did not synchronize named imports in Bun.
- `src/ontology/engine/ontology-worker.ts` enables Bun's `smol` worker option.
  A type assertion preserves compilation against the Node worker types.
  Bun ignores Node's `resourceLimits` option, so this does not enforce the
  existing 96 MB Node heap limit.

## Risks and limits

Bun's worker compatibility does not enforce
`resourceLimits.maxOldGenerationSizeMb`. `smol` selects a smaller JavaScriptCore
heap profile but does not set a hard per-worker limit. The worker tests passed,
but a memory-pressure test was not performed.

Only local macOS arm64 verification is recorded. The new Ubuntu and macOS CI
jobs have not yet produced hosted results. The Pi smoke used an isolated agent
configuration with no model credentials. It verified extension registration,
not a provider request or a full interactive session.

The benchmarks use one machine, synthetic data, and warm filesystem caches.
They do not measure cold startup after reboot, memory use, large database
migrations, concurrent production writes, or production history retrieval.

## Consequences and next steps

- Use `bun install --frozen-lockfile` and `bun run test` for project setup and
  local verification.
- Run Pi under Bun when validating or using the Bun runtime path. An external
  Pi host still controls its own runtime.
- Review the Ubuntu and macOS GitHub Actions results when they become available.
- Revisit worker memory controls if ontology workloads need a hard heap limit.
- Keep `package-lock.json` synchronized when package metadata or dependencies
  change; do not change the npm package version without separate approval.

## References

- Bun Node.js API compatibility: <https://bun.sh/docs/runtime/nodejs-compat>
- Bun SQLite support: <https://bun.sh/docs/runtime/sqlite>
- Pi SDK: <https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md>
- Local database and FTS5 implementation: `src/history/storage/db.ts`
- Local recall query: `src/recall/retriever.ts`
- Ontology worker: `src/ontology/engine/ontology-worker.ts`
- Package runtime test: `tests/integration/package-runtime.test.ts`
