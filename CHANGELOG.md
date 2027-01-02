# Changelog

## [5.0.1]

> ⭐ Enjoying **pi-session-memory**? Please consider giving us a Star on GitHub — it really helps more Pi users discover the project: https://github.com/shengxiao20/pi-session-memory
### Fixed

- **Out-of-the-box default configuration on fresh installs:** When `~/.pi/agent/pi-session-memory/config.json` does not exist, the extension now falls back to safe in-memory defaults (`recallLimit: 20`, `jevEnable: false`, `subagentEnable: false`, `model: "nimble"`) without creating files on disk or blocking tool execution.
- **Session startup notifications:** Replaced the obsolete `setup_memory` error prompt on `session_start`. Missing configuration now shows an `info` notice pointing to `/pi-session-memory -> Edit configuration`, while corrupted or invalid configuration files continue to report an `error` notice with actionable repair guidance.

## [5.0.0]

### Removed

- **OKF knowledge module:** Removed `generate_okf_frontmatter`, `generate_okf_directory_index`, `validate_okf`, per-turn OKF catalogue context injection, and automatic draft meeting-minutes archiving after historical recalls. Existing files on disk are never modified or deleted.
- **Ontology module:** Removed `validate_ontology`, `search_ontology_catalogue`, `search_ontology_find`, `search_ontology_describe`, `search_ontology_relations`, `search_ontology`, `/pi-session-memory` ontology search/preview actions, and all RDF/SHACL/Cytoscape runtime dependencies (`oxigraph`, `n3`, `sparqljs`, `rdf-validate-shacl`, `cytoscape`, `@tpluscode/rdf-ns-builders`).
- **Historical consultation (Discussion) module:** Removed `follow_up_session`, `finish_session_consultation`, `cancel_session_consultation`, per-call `recallMode` selection (`choice` / `normal` / `discussion`), and `PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD`.
- **Agentic setup workflow:** Removed the `/pi-session-memory → Agentic setup` menu action, `setup_memory` and `configure_memory` tools, and `prompts/setup.md`. Direct configuration editing remains available via `/pi-session-memory → Edit configuration`.
- **Trajectory evaluation (RSI) module:** Removed `/pi-session-memory → Trajectory evaluation「RSI :D」`, `rsi_scan_sessions`, `rsi_review_sessions`, `src/rsi/`, and the `yaml` runtime dependency.

### Added

- **On-demand tool context activation:** Conditional tools (`search_compacted_history`, `read_compacted_history`, `review_retrieved_results`) register with `defaultActive: false` and activate automatically only when the active branch has compaction entries or `jevEnable: true`. Low-frequency SQLite admin tools (`get_memory_stats`, `backfill_memory`, `clean_memory_tool_turns`) register with `exposure: "deferred"` under the `memory_admin` namespace and activate automatically when triggered from `/pi-session-memory`.

### Changed

- Simplified `recall_memory` to query SQLite FTS5 directly (with optional Jev relevance filtering) and return transcript snippets paired with `fetch_session`.
- Renamed `/pi-session-memory → Database session management` (and its TUI view heading) to **Sqlite index insight**.
- Removed `knowledgePath`, `ontologyPath`, `recallMode`, and `consultation` from configuration schemas and `/pi-session-memory → Edit configuration`.
- **Backward-compatible config loading:** Existing `~/.pi/agent/pi-session-memory/config.json` files containing deprecated keys (`knowledgePath`, `ontologyPath`, `recallMode`, `consultation`, `enableDiscussion`, `obsidianExportEnabled`, `obsidianVaultPath`) are silently tolerated on read and automatically stripped on the next approved save while preserving unrelated custom keys.

## [4.0.0]

> ⭐ Enjoying **pi-session-memory**? Please consider giving us a Star on GitHub — it really helps more Pi users discover the project: https://github.com/shengxiao20/pi-session-memory

### Added

- Added asynchronous, isomorphic background subagents (`subagent_spawn`, `subagent_status`, `subagent_cancel`, and `subagent_cleanup`) that inherit the main Pi agent's model, thinking level, tools, and configuration.
- Added isolated Git worktree execution (`worktree: true`) for code-modifying subagents with temporary `pi-subagent/<job-id>` branches, diff/commit summaries, and explicit post-review cleanup.
- Added event-driven completion callbacks (`deliverAs: "followUp"`, `triggerTurn: true`), `PI_SUBAGENT_DEPTH` recursion guards, session-switch callback isolation, and automatic subprocess cleanup on `session_shutdown`.
- Added the `subagentEnable` configuration toggle (default `false`) with `PI_SESSION_MEMORY_SUBAGENT_ENABLE` environment override, startup tool-registration gating, runtime `subagent_spawn` guard, and full integration in `/pi-session-memory → Edit configuration`, `configure_memory`, and `prompts/setup.md`.
- Added `subagentId: string | null` to the local `Task` schema with automatic binding on `subagent_spawn`, automatic clearing on completion/failure/cancellation, stale-ID cleanup on `session_start`, `[subagent: sub-N]` board badges, and optional `subagent_id` support in `task_update`.

### Changed

- Updated `subagent_spawn` guidelines to clarify when to prefer `codemode` (deterministic batching and filtering) versus `subagent_spawn` (independent reasoning, multi-turn debugging, context isolation, and parallel code edits).

## [3.5.0]

### Added

- Added branch-local task management with progress, dependencies, independent focus, and recovery from native Pi session snapshots.
- Added read-only cross-session task search and the `/task-search` browser, including a cancellable scanning indicator.
- Added task-first guidance for past work, with conversation history available when snapshots lack details or original evidence is needed.

### Changed

- Migrated legacy task snapshots with provenance and review markers for ambiguous statuses.

## [3.4.0]

### Trajectory evaluation (RSI)

- Adds **Trajectory evaluation「RSI :D」** under `/pi-session-memory`,
  scanning native Pi `.jsonl` files directly for sessions with at least
  three user abort events (`stopReason: "aborted"` or cancelled
  `bashExecution`), sorted by abort count descending.
- Evaluates the selected session's full trajectory and current harness
  inventory (`AGENTS.md`, skills, prompts, and extensions) in an isolated
  read-only Pi session with no SQLite writes or generated file artifacts.
- Posts the candid Markdown evaluation directly to the active TUI chat
  (`pi-session-memory/rsi-evaluation`, `display: true`) so both the user and
  the main Pi agent can see and act on it immediately, while filtering prior
  RSI evaluations out of future trace extractions.
- Registers `rsi_scan_sessions` and `rsi_review_sessions` for programmatic
  preflight scanning and isolated trajectory evaluation.

## [3.3.1]

### In-Pi feedback

- Adds the **Send feedback** action under `/pi-session-memory` to submit a
  public GitHub issue on `shengxiao20/pi-session-memory` via the local `gh`
  CLI without leaving Pi, or direct users to `18621994368@163.com`.
- Verifies `gh auth status --hostname github.com` before prompting for input
  and surfaces actionable setup instructions when `gh` is unavailable or
  unauthenticated.
- Collects category, title, and multi-line details in Pi TUI, appends only
  non-sensitive runtime metadata (plugin version, Node version, and platform),
  and requires explicit confirmation of the full preview before creating the
  issue.

## [3.3.0]

### History retrieval

- Adds optional local calendar-date parameters (`from_date` and `to_date`) to
  `recall_memory` and `review_retrieved_results`, accepting `YYYY-MM-DD`,
  `today`, `yesterday`, `-Nd`, and `-Nw` at day granularity for explicit
  time-window requests.
- Allows omitting `entities` when `from_date` or `to_date` is supplied;
  date-only queries scan turns in the window by recency and skip project
  directory discovery.
- Displays the resolved local date window and per-turn local timestamps in
  recalled transcripts and Jev-filtered review results.
- Renames `fetch_session` turn-offset parameters from `before` and `after` to
  `turns_before` and `turns_after` (and internal `RecallOptions` timestamp
  bounds from `after` and `before` to `fromTs` and `toTs`).
- Adds the **Index Claude Code & Codex sessions** action under
  `/pi-session-memory`, which prompts Pi to inspect local `~/.claude` and
  `~/.codex` JSONL files and import them into SQLite with a disposable one-off
  script.
- Preserves `'claude'` and `'codex'` session sources during SQLite startup
  migration and includes them in recall and history statistics while keeping
  Discussion limited to native `'pi'` sessions.

### Workspace usage pricing

- Adds official Global Standard estimates for Gemini 4 Neon, Hydrogen,
  Carbon, and Argon, plus GPT-6.1 Terra. Gemini requests above 200K input
  tokens remain unpriced until official long-context rates are confirmed.

## [3.2.1]

### Historical Discussion and recall

- Starts a private Pi worker sequentially for every eligible historical
  session without a second participant confirmation. If none qualify, it
  returns the same evidence in normal transcript mode and displays a TUI
  fallback notice.
- Renames `review_jev_filtered` to `review_retrieved_results`.

### Tool result models and presentation

- Separates shared domain contracts, main-Agent consultation DTOs, and
  TUI-only view models.
- Omits local Pi message IDs and retrieval scores from consultation content
  sent to the main Agent while retaining raw details for internal consumers.
- Uses compact collapsed TUI views for ontology and OKF validation and
  compacted-history results; expanded views retain full diagnostics and text.
- Removes duplicate `details` payloads when setup and generation results
  already provide the same data in `content`.
- Keeps relevant live recall mode, consultation status, timeout, Jev status,
  and result-limit context in Agent responses while hiding it from the TUI.

## [3.2.0]

### Code-generated OKF structure and E2E workflow

- Adds `generate_okf_frontmatter` and `generate_okf_directory_index`. Code
  serializes OKF metadata and navigation; native Pi file tools still write.
- Adds the project `/e2e` command. Each run writes `scenario-io.json` with
  deterministic verdicts and scenario inputs and outputs; E2E commands no
  longer generate HTML reports.
- Keeps raw traces and SDK usage estimates for deterministic assessment and
  archived-run compatibility. The Pi command reviews only scenario I/O.
- Updates E2E guidance and scenario checks for generated OKF structure.

## [3.1.0]

### History retrieval

- Uses SQLite FTS5 to find transcript candidates, then ranks them by core
  entity match, literal entity-phrase coverage, and recency.
- Places the core subject first in `entities`; `question` remains the complete
  request and is not converted into the FTS query.
- Keeps Jev relevance filtering separate from candidate retrieval.

## [3.0.0]

### Native OKF and ontology authoring

- Uses prompt specifications and Pi's native `read`, `write`, `edit`, and
  `bash` tools for file changes, including authorized moves and reorganization.
  Validation returns diagnostics for the main agent to correct; it writes no
  files and provides no multi-file rollback.
- Removes registered `inspect_memory_knowledge`, `read_memory_knowledge`,
  `write_okf`, and `finish_memory_recall` tools. Existing files stay in place.
- Changes `finish_session_consultation` to accept only `consultation_id`, return
  answers and supporting evidence, and release participants without saving OKF.
- Replaces stateful ontology drafting, rule approval, save, and discard tools
  with path-based `validate_ontology`. Each data file accepts a SHACL path or
  `null` for syntax-only validation. Read-only search and saved-file preview
  continue to use the configured ontology directory.
- Adds `validate_okf` for document, directory, or catalogue checks within the
  configured knowledge root. It checks frontmatter, linked evidence, citations,
  and navigation rather than factual accuracy.
- Injects all managed meeting frontmatter and paths into each main-model
  request. Empty collections still expose their root without creating storage.
  Catalogue messages stay outside canonical session storage and SQLite.
- Documents the different persistence boundaries: history tool results remain
  temporary, while native file operations follow normal Pi session storage.
- Updates README, setup guidance, tool descriptions, and website architecture
  explanations. Reload or restart Pi to activate changed tools and prompts.

## [2.0.14]

### Ontology search

- Guides Agents to select tools by the question and available evidence.
  Verified identifiers can be queried directly; catalogue discovery and
  additional pages are used only when needed.
- Removes the unused `question` parameter from all five ontology query tools.
  `/search-ontology` still forwards the original question to the Agent.
  Calls containing the removed parameter fail strict argument validation.

## [2.0.13]

### Current-session decompaction

- Adds `search_compacted_history` and `read_compacted_history` to recover
  remembered details from the active session's compacted branch.
- Reads `SessionManager` directly, before the latest compaction boundary.
  Readback requires no SQLite import or synchronization.
- Includes stored text, tool arguments, and tool results.
  Current context edits apply: omitted entries stay omitted, and replacements
  return their effective text.
- Supports case-insensitive literal search, bounded neighboring entries,
  and Unicode-character paging. Reads validate session, compaction, and entry
  IDs returned by search.
- Returns selected evidence as ordinary tool results without restoring all
  history, starting historical review, or saving minutes.
  Native compaction and source entries stay unchanged.
- Keeps thinking, image data, context-hook content, and external observation
  files outside the readback view.

### Historical Discussion

- Gives historical agents only the two read-only decompaction tools.
  Agents use reconstructed context and supplied indexed evidence first,
  then recover specific gaps from their own active compacted branch.
- Reads an in-memory historical session copy without changing source JSONL.
  File tools, cross-session search, and main-session access remain outside
  each historical agent's permissions.

### Retrieval guidance and documentation

- Separates remembered current-session details from unfamiliar history and
  cross-session requests. SQLite handles unfamiliar and cross-session history,
  including remembered discussions from other sessions.
- Keeps saved-knowledge inspection, evidence comparison, and conclusion saving
  in the SQLite historical-review workflow.
  `fetch_session` expands indexed turns rather than complete message entries.
- Updates README and GitHub Pages with route comparisons, tool sequences,
  examples, readback limits, and historical-agent permissions.

## [2.0.12]

### Installation

- Adds `@tpluscode/rdf-ns-builders` as a direct runtime dependency for
  Shapes Constraint Language (SHACL) validation.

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

### Package resources

- Moves the project website to `github-page/` and updates package resources.
