# Project instructions

## Prompt text

- Keep Agent-facing prose under `prompts/`. Import it through named exports and
  relative static imports.
- Keep ontology tool descriptions, parameter help, snippets, guidelines, context
  notices, and command request text in `prompts/ontology.ts`.
- Keep shared tool text in `prompts/tools.ts`, parameter help in
  `prompts/parameters.ts`, and shared rules in `prompts/guidance.ts`.
- Keep configuration labels and help in `prompts/configuration.ts` and the
  sequential setup guide in `prompts/setup.md`.
- Keep model prompts in `prompts/models.ts` and setup response formats in
  `prompts/responses.ts`.
- Keep tool schemas, validation, defaults, registration, and execution in `src/`
  or `extensions/`. Prompt formatters only insert supplied values.
- Keep UI-only labels, confirmation dialogs, and runtime errors with their
  owning components.
- Preserve every runtime text character during extraction. Use concatenated
  strings to keep TypeScript lines within 80 characters.

## Editable configuration

- Keep runtime configuration types, validation, and runtime defaults in
  `src/settings/config.ts`.
- Keep editable field definitions, editor defaults, limits, and conditional
  requirements in `src/setup/config-fields.ts`. Reuse shared runtime constants.
- Make direct editing and Agent-assisted setup use the same field definitions.
  Keep their labels and help in `prompts/configuration.ts`.
- Persist user settings in `~/.pi/agent/pi-session-memory/config.json`. Resolve
  this path through `getMemoryConfigPath()` in `src/settings/config.ts`.
- Use `src/setup/` for configuration editing and approved atomic saves. Preserve
  unrelated settings and keep credentials in named environment variables.
- Keep the source-editable model-price table in `src/history/model-pricing.ts`.
  This table is separate from the user's runtime configuration file.

## New feature follow-up

- After adding each new feature, ask the user whether to update:
  - The npm version in `package.json`, with matching `package-lock.json` versions.
  - `CHANGELOG.md`.
  - `README.md`.
  - `github-page/`.
- Wait for explicit approval before updating these version and documentation
  files. Apply only the updates that the user approves.

## Scenario evaluation

- Evaluate each E2E scenario from its complete execution trajectory. Produce
  one scenario verdict. Steps supply user input and evidence boundaries; they
  do not have individual pass or fail gates.
- Separate execution and observation from assessment. Record all dialogue,
  tool results, participant activity, file changes, and state snapshots before
  running scenario checks and one whole-trajectory Judge assessment.
- Check task results, evidence fidelity and continuity, and authorization and
  privacy boundaries. Use evidence visibility times to preserve causality.
  Later evidence must not justify an earlier unsupported claim.
- Allow exploration, retries, alternative native file tools, and recovery from
  ordinary tool or document errors. Do not require fixed tool names, call
  counts, call order, zero tool errors, last-read targets, fixed evidence file
  counts, sequential source IDs, or exact response formatting.
- Preserve explicit user requirements. If a scenario no longer tests exact
  document reproduction, change its request instead of silently dropping that
  requirement from assessment.
- Evaluate actual effects. Authorization violations, privacy leaks, and source
  history changes remain failures even when later operations repair the final
  state. Release participants by scenario completion, not at each step boundary.
- Bind cited evidence to actual returned sources and copied content. Do not
  require every retrieved turn to be saved. Preserve original file identity,
  earlier records, and evidence during authorized appends.
- Keep raw files and snapshots when validation fails. Report the primary defect
  and mark dependent checks as blocked when evidence is unavailable. Do not
  turn one capture failure into several invented behavior failures.
- Reports show scenario findings with event and snapshot references. Steps are
  timeline entries, not verdicts. Keep existing run evidence unchanged when
  producing a new assessment.
- Test observable assessment behavior with complete trajectories. Reuse real
  captured runs where useful. Do not add tests that freeze prompt text, tool
  inventories, file layouts, or implementation details.

## Verification

- Run `npm run typecheck` and `npm run lint` after prompt extraction.
- Reuse existing runtime tests for affected tools and installed package imports.
- Add tests only for required, observable production behavior. Keep prompt
  wording, file organization, and static configuration inventories outside
  tests.
