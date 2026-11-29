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

## Verification

- Run `npm run typecheck` and `npm run lint` after prompt extraction.
- Reuse existing runtime tests for affected tools and installed package imports.
- Add tests only for required, observable production behavior. Keep prompt
  wording, file organization, and static configuration inventories outside
  tests.
