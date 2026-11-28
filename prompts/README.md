# Shared prompt resources

Edit Agent-facing text here. Keep runtime logic and tool schemas in `src/` and
`extensions/`.

| File               | Purpose                                  |
| ------------------ | ---------------------------------------- |
| `tools.ts`         | Shared tool text and command description |
| `parameters.ts`    | Shared parameter help                    |
| `guidance.ts`      | Setup, evidence and output rules         |
| `ontology.ts`      | Ontology tool text, help and guidelines  |
| `configuration.ts` | Editable field and environment help      |
| `models.ts`        | Historical consultant and Jev text       |
| `responses.ts`     | Setup response formats                   |
| `setup.md`         | Sequential setup guide                   |
| `tool-names.ts`    | Shared tool identifiers                  |

Use named exports and relative static imports. Formatters only insert supplied
values. `src/setup/setup.ts` reads the installed `setup.md`; missing resources
raise errors. Restart Pi after changing installed resources.

The package includes `prompts/` as internal data. `pi.prompts: []` keeps these
resources separate from Pi slash-command templates.

## Verification

1. Run `npm run typecheck` and `npm run lint`.
2. Run existing behavior tests for affected tools and installed imports.
3. Review wording directly; keep prose and static inventories outside tests.

ESLint limits TypeScript lines to 80 characters. Prettier wraps Markdown prose
at 80 characters. Run `npm run format` when formatting is needed. Split long
strings with concatenation, preserving spaces and newlines:

```ts
export const EXAMPLE =
  "The first part ends with a space. " +
  "The second part continues the same text.";
```
