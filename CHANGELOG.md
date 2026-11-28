# Changelog

## [2.0.11]

Changes since the published npm release `pi-session-memory@2.0.10`.

### Evidence and OKF writing

- Adds `write_okf` for explicitly requested current-context snapshots.
  Context evidence records agent-supplied text and its verification limits.
- Adds optional `meeting_id` to all three save tools for explicit updates.
  Updates retain the meeting path, identity, prior text, and evidence.
  Omitted or `null` IDs create new documents with generated identities.
- Fixes source validation and append renumbering for square brackets,
  footnotes, parentheses, and comma-separated citation groups.
  Unknown sources raise errors before publication.
- Serializes complete knowledge updates and validates strict UTF-8.
  Publication failures restore prior files, indexes, and logs.
- Requires a successful save after the final historical evidence read.
  The final reply contains the exact saved OKF document.

### Discussion and Agent guidance

- Uses Normal for one Discussion request with no eligible sessions.
  This reuses retrieved evidence and retains the configured recall mode.
  Cancellation and errors stop the request.
- Returns `source_id` and copyable `follow_up_args` with private answers.
  Each follow-up has its own source; participant checks remain strict.
- Strengthens Agent guidance for complete requests and exact participant IDs.
  Guidance separates recorded decisions from deployment verification.
- Clarifies save routing: new current-context saves call `write_okf` directly.
  Append requests inspect the catalogue from its root.
  Each snapshot uses one local `context-1` source.

### Ontology drafting and search

- Adds `build_ontology` for drafting Resource Description Framework (RDF)
  graphs in Turtle format, with previews and interactive graph browsing.
- Keeps draft state across turns and compaction within the active process.
  Session changes, tree navigation, shutdown, and reload clear drafts.
- Saves new `.ttl` files under `ontologyPath`, or `knowledgePath/ontologies`,
  after a user request and native confirmation of the exact revision.
  Existing files stay intact.
- Adds `/search-ontology` and `search_ontology` for Agent-led vocabulary
  discovery and source-cited queries over saved graphs and the current draft.
  Turtle parsing checks syntax and absolute identifiers.
- Validates drafts against approved Shapes Constraint Language (SHACL) Core
  rules. Rule approval and save confirmation are separate steps.
  Failed validation blocks publication; zero targets check no data nodes.
  RDF inference requires external tooling.
- Keeps search evidence in request-local memory and excludes ontology-tool
  turns from SQLite indexing.

### Local history controls

- Keeps startup free of historical imports. Current-turn indexing continues.
  History import requires an explicit request.
- Offers a separately approved import after successful Agent-guided setup.
  Full import can restore sessions previously deleted from SQLite.
- Adds read-only session frequencies grouped by actual turn count.
- Adds session deletion by an inclusive maximum turn count.
  Deletion verifies a SQLite backup before transactional index changes.
  Original JSONL, saved knowledge, and source tracking stay unchanged.

### Workspace usage and pricing

- Adds a read-only workspace dashboard with native loading feedback.
  It reads one JSONL snapshot from native session directories.
  Workspace names use directory basenames; fork copies are deduplicated.
- Shows tokens and recorded cost alongside separate USD and CNY estimates.
  Unknown prices remain visible as unpriced entries.
- Keeps model rates in editable `src/history/model-pricing.ts`.
  Estimates use exact model aliases and per-request token tiers.

### Evaluation and package resources

- Adds real-Agent evaluation for Normal review, Discussion, current-context
  saving, and OKF updates. Deterministic checks and model judging verify
  execution, evidence, saved documents, and final replies.
- Adds auditable HTML reports with requests, tool traces, evidence, and
  document diffs. Failed runs and their artifacts remain available.
- Adds an isolated LoCoMo evaluation harness and full-conversation baseline.
  Ollama runs use explicit thinking settings and aligned model contexts.
- Moves the project website to `github-page/` and updates package resources.
