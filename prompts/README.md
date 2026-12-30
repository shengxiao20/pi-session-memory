# Prompt Modules

Agent-facing prose for `pi-session-memory` lives here and is imported statically
by runtime modules under `src/`.

- `tool-names.ts`: Canonical Pi tool names.
- `tools.ts`: Tool descriptions, prompt snippets, prompt guidelines, and
  compacted-history formatting helpers.
- `parameters.ts`: Tool parameter help strings.
- `guidance.ts`: Shared routing, compaction, and transient-evidence notices.
- `configuration.ts`: Editable configuration field labels and help text.
- `models.ts`: System One (Jev) relevance-filtering prompts.
- `recall-responses.ts`: Recall stage titles, Jev summaries, and fetched-turn
  formatters.
