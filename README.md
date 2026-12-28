# pi-session-memory

[![GitHub stars](https://img.shields.io/github/stars/shengxiao20/pi-session-memory?style=social)](https://github.com/shengxiao20/pi-session-memory)
[![npm version](https://img.shields.io/npm/v/pi-session-memory?color=cb3837&logo=npm)](https://www.npmjs.com/package/pi-session-memory)
[![npm downloads](https://img.shields.io/npm/dm/pi-session-memory?color=cb3837&logo=npm)](https://www.npmjs.com/package/pi-session-memory)
[![Pi package](https://img.shields.io/badge/Pi-package-6B5BFF)](https://pi.dev/packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> ⭐ If you find **pi-session-memory** useful, please consider [starring the GitHub repository](https://github.com/shengxiao20/pi-session-memory) — it really helps more Pi users discover the project!

Track local tasks across long conversations, recover compacted session details, search Pi history, compare historical perspectives, and build reusable knowledge.

[GitHub](https://github.com/shengxiao20/pi-session-memory) · [Project website](https://shengxiao20.github.io/pi-session-memory/) · [npm](https://www.npmjs.com/package/pi-session-memory) · [CHANGELOG.md](CHANGELOG.md)

[![npm download history](.github/assets/npm-download-history.svg)](https://www.npmjs.com/package/pi-session-memory)

The [download-history workflow](.github/workflows/download-history.yml) updates this chart daily. You can also run it manually from GitHub Actions.

## Core features

- **Track work across turns.** Keep branch-local task snapshots with progress, evidence references, status, active `subagentId`, and independent focus; browse historical snapshots read-only.
- **Run async worktree subagents.** Opt in with `subagentEnable: true` to dispatch non-blocking background Pi workers in isolated Git worktrees with automatic `followUp` completion callbacks and task auto-binding.
- **Recover remembered details.** Search and read compacted messages on the active Pi session branch, including stored tool arguments and results.
- **Find past decisions.** Search indexed transcript turns with SQLite FTS5, and narrow to an explicit local calendar-date window (`from_date` / `to_date`) when requested. Put the core entity first; results rank by literal entity-phrase coverage and recency.
- **Compare historical perspectives.** Discussion automatically consults eligible historical Pi agents, then lets you ask private follow-up questions.
- **Keep reusable knowledge.** Ask the main Pi agent to write cited Open Knowledge Format (OKF) Markdown with native file tools. Validate the files and reuse them later.
- **Build ontologies.** Ask Pi to edit Turtle files from supplied context. Run syntax and optional SHACL validation, fix reported errors, and preview saved graphs.
- **Evaluate aborted trajectories.** Run **Trajectory evaluation「RSI :D」** from `/pi-session-memory` to inspect native Pi `.jsonl` sessions with at least 3 user aborts in an isolated evaluator and surface feedback directly in chat.

Pi's native context compaction stays in place. Readback adds selected stored messages to model context when a remembered detail is missing.

## Get started

1. Install the package:

   ```bash
   pi install npm:pi-session-memory
   ```

2. Start or restart Pi. Open `/pi-session-memory` and select **Agentic setup**.
   The agent explains each option and asks one question at a time.
   Review the proposed settings and approve the final save.

3. After setup, approve the separate history import when prompted.
   You can also select **Import history** from `/pi-session-memory` later.
   Full import can restore sessions that you manually deleted from the SQLite index.

To update the package, run `pi update`.

## Track tasks across conversations

For substantive work, Pi can create a local task to preserve its goal, progress, constraints, sourced facts, references, and dependencies. The task tools are `task_create`, `task_update`, `task_list`, and `task_get`. Creation is guided by prompts, not enforced by the runtime.

Each task has a work status: `pending`, `in_progress`, `waiting`, `paused`, `completed`, or `canceled`, plus an optional active worker field `subagentId: string | null` (default `null`). Focus is separate from status: selecting a task does not mean work is running. Completing or canceling the focused task clears focus; canceled tasks are hidden from the default lists, not deleted. Waiting means a genuine unmet condition and paused means an intentional pause, not merely that a turn ended. When a task is dispatched via `subagent_spawn` with `task_id`, `subagentId` is bound automatically (and shown as `[subagent: sub-N]` on the task board), cleared back to `null` on completion, failure, or cancellation, and scrubbed on `session_start` if a restored snapshot references a job no longer running in this process. `task_update` also accepts `subagent_id` for manual overrides.

Use `/tasks` to inspect and manage the current branch. The model receives an open-task summary and, normally, the focused snapshot. Mention `@T-1` or `#T-1` to select a task snapshot explicitly; a bare `T-1` does not trigger automatic selection. A single valid, nonterminal reference can also switch focus. IDs are branch-local and can be reused after a rewind or fork.

Snapshots are stored in native Pi session entries and restored from the current branch after reopening or compaction. Unsaved sessions are ephemeral. Existing legacy snapshots are migrated with provenance; ambiguous old statuses are marked for review rather than guessed.

For prior work, Pi checks relevant current-branch tasks, then can use `task_search` and `task_search_get` to find and read saved snapshots across discoverable sessions. Search requires every keyword to match and does not translate keywords. Snapshots may be stale and are not proof of an original discussion: use conversation history for missing details or verification. To continue historical work, create a new local task referencing the source. Global search results are not automatically injected into context.

Use `/task-search` to browse without keywords: select a workspace, then a task to view its read-only snapshot. Esc returns to the workspace list; Esc during scanning cancels it. Completed tasks are shown and canceled tasks hidden. Discovery scans the standard Pi session directory and the current session directory, so custom locations elsewhere may be missed. It does not modify source sessions or require SQLite.

## Run async worktree subagents

When enabled, Pi can split independent work into background workers using `subagent_spawn`, `subagent_status`, `subagent_cancel`, and `subagent_cleanup`.

- **Opt-in by default (`subagentEnable: false`).** When disabled, no `subagent_*` tools are registered at startup so main-session prompt tokens stay lean. Enable it in `/pi-session-memory → Edit configuration`, via `configure_memory`, or per run with `PI_SESSION_MEMORY_SUBAGENT_ENABLE=true` (or `false` to override `config.json`). Disabling it mid-session immediately blocks new `subagent_spawn` dispatches.
- **Isomorphic and non-blocking.** Each subagent inherits the main Pi agent's model, thinking level, tools, and configuration, runs asynchronously without blocking the chat, and notifies the main agent automatically via an event-driven `followUp` callback when it finishes.
- **Git worktree isolation.** Pass `worktree: true` for any subagent that modifies code. Each job runs on its own temporary branch (`pi-subagent/sub-N`) and worktree directory so parallel edits never collide with the main workspace. After reviewing diffs and tests and merging changes, run `subagent_cleanup` to remove the worktree and branch.
- **Safety guards.** Child subagents receive `PI_SUBAGENT_DEPTH >= 1` and cannot spawn further subagents; switching sessions suppresses stale callbacks from prior sessions; `session_shutdown` terminates running subprocesses.
- **When to use `subagent_spawn` vs. `codemode`.** Prefer `codemode` for deterministic multi-tool batching or output filtering; use `subagent_spawn` when work needs independent reasoning, multi-turn debugging, context isolation, or parallel code edits.

## Choose the history retrieval route

**Decompaction** reads selected stored messages that Pi replaced with a summary in model context.
**SQLite history search** retrieves indexed conversation turns for unfamiliar history or requests across sessions.

| Aspect | Current-session decompaction | SQLite history search |
| --- | --- | --- |
| Use when | You remember a detail from the active session or its summary and need the omitted text. | You need unfamiliar historical information or evidence from other sessions. |
| Source | The active `SessionManager` branch, before the latest compaction boundary. | The local SQLite turn index across Pi sessions. |
| Tools | `search_compacted_history`, then `read_compacted_history`. | `recall_memory`; `fetch_session` expands indexed hits, and `review_retrieved_results` audits filtered evidence. |
| Workflow | Read small windows into ordinary tool results. | Compare returned evidence; completed historical retrieval is automatically archived as draft minutes after the final answer. |

For past work, first check relevant task snapshots when available. If the original discussion or further evidence is needed, cross-session requests use SQLite even when you remember the discussion. Use SQLite for unfamiliar history, including information that might belong to the active session.

### Recover a remembered current-session detail

> In this session, we agreed on a retry limit before compaction. Search the compacted history and read that original discussion.

Pi searches with `search_compacted_history`, then reads a small window with `read_compacted_history`.
Search results identify the session, compaction, and message entry. Readback uses those IDs and continuation offsets for paging.
This route uses `SessionManager` directly, without a SQLite import or synchronization step.
Readback returns ordinary tool results; it does not start historical review or save minutes.

Readback covers the active compacted branch only. It applies current context edits: omitted messages stay omitted, and replacements return their effective text.
It includes stored text, tool arguments, and tool results. Thinking, image data, context-hook content, and external observation files remain outside this view.
The tools leave source entries intact and keep native compaction in place.

## Use your history

For unfamiliar history or requests across sessions, ask Pi to look back through SQLite:

> Look back at our OAuth renewal conversations. What did we decide, and which questions remain?

The request context contains frontmatter and paths for managed saved meetings.
Pi can read a relevant file through native `read`, using `knowledge_root` and `relative_path`.
The catalogue contains metadata only; Pi reads minutes and evidence before relying on their contents.
It refreshes for each main-model request without writing to the session JSONL or SQLite index.
Even an empty collection exposes its configured root without creating directories.

For historical evidence, `recall_memory` searches indexed conversation turns.
When a request explicitly asks for a time window (for example, yesterday or the past week), `recall_memory` and `review_retrieved_results` accept optional local calendar dates via `from_date` and `to_date` (`YYYY-MM-DD`, `today`, `yesterday`, `-Nd`, or `-Nw`, at day granularity). Omit `entities` only for date-window queries without topic keywords; date-only queries scan turns in the window by recency and skip project directory discovery.
Use `fetch_session` (`turns_before` / `turns_after`) to expand an exact hit with neighboring turns when its excerpt needs more context.
The turn index contains user and assistant text, rather than complete message entries or tool payloads.
After a completed historical retrieval and final response, the extension automatically attempts to save draft OKF minutes and evidence and reports the path or error. Canceled or failed retrievals are not archived. Current-session decompaction alone does not trigger this archive.
A request to read saved minutes can use native file tools without retrieving history.

## Compare historical perspectives

Choose **Discussion** when prompted, or set `recallMode` to `discussion`:

> Review our earlier OAuth renewal conversations with historical agents and compare their answers.

Pi starts one private worker for each eligible historical session, sequentially. It does not ask for a second session-selection step. If no session exceeds the configured threshold, this request falls back to normal transcript results and shows a TUI notice.
Pi can ask private follow-up questions, then call `finish_session_consultation`.
That tool releases the participants and returns their answers and supporting evidence; it writes no files.
The main Pi agent compares the evidence; after the final response, the extension automatically attempts to archive draft minutes and evidence.

Each historical agent uses its reconstructed session context and supplied indexed evidence first.
For a specific evidence gap, it can use only `search_compacted_history` and `read_compacted_history`.
These tools read that agent's active compacted branch in an in-memory historical session copy.
File tools, cross-session search, and access to the main agent's session remain outside its permissions.
Source transcript files stay unchanged.

Pi compares each answer within its historical session and records explicit decision replacements.
Claims about session order require cited timestamps or an explicit relationship between those sessions.
A session that reports only a proposal can coexist with another session that records a final decision.
Recorded decisions and evidence of production deployment remain separate.

## Save or update knowledge

Choose the evidence source in your request:

- **New current-context save.** Pi uses native `write`, `edit`, or `bash` with the visible dialogue only.
- **Current-context append.** Pi reads the original minutes and linked evidence, then appends the authorized revision without retrieving history.
- **Historical append.** Pi reads the original file, retrieves fresh historical evidence, and compares it with the prior record.
  Discussion completion returns evidence to the main agent; the main agent performs the file changes.

For a new current-context save:

> Save the current context as OKF. Use only this conversation.

To append a revision from the current conversation:

> Append the revised plan we just confirmed to the original rollout OKF. Use only this conversation, without retrieving historical conversations.

To append new historical evidence:

> Append new historical evidence to the original OAuth renewal OKF. Review the newly available conversations and record the latest decision and its reasons.

For either append, Pi uses the catalogue path to read the exact target.
It preserves the selected location, existing identity, prior text, and evidence.
New evidence receives unused source IDs and filenames; existing citations stay unchanged.
Pi updates navigation links, runs `validate_okf`, and corrects reported errors within the authorized scope.
The chat answer stays independent from the file. Ask for the complete document if you want it returned.

You can also request a broader change:

> Reorganize all existing OKF meeting folders by topic. Preserve every original source and update the navigation links. Validate the whole collection afterward.

The main agent uses native file operations for moves and edits. `generate_okf_frontmatter` and `generate_okf_directory_index` produce deterministic structure; native tools write the returned text. Validation reports problems; it does not repair or roll back files.
Ask before broad or destructive changes unless the request already authorizes them.

### OKF validation and discovery limits

The default root is `~/.pi/agent/pi-session-memory/knowledge`; `knowledgePath` selects another absolute root.
Automatic discovery reads `minutes.md` recursively under its `meetings/` directory.
The containing directory supplies `meeting_id`, which must remain unique across that collection.
Topic folder names and depth can change; paths in the next request reflect the moved files.

`validate_okf` accepts `document`, `directory`, or `catalogue` scope.
A document or directory path is relative to the configured root; use `path: ""` for the root directory.
Catalogue validation checks the whole root, excluding its top-level `ontologies/` directory and hidden directories.
Directory checks require immediate-child navigation in `index.md`.
Meeting sources must link to sibling Markdown evidence files of a supported evidence type.
This validator checks structure and citations, not claim accuracy. Arbitrary external OKF roots and cross-directory meeting evidence links remain outside its current interface.

## Choose how Pi reviews evidence

`recallMode` controls SQLite historical review, separately from current-session decompaction.
Set it during setup or through **Edit configuration**:

| Mode | Behavior |
| --- | --- |
| `choice` (default) | Ask you to choose Normal or Discussion after each search. |
| `normal` | Return transcript evidence for the main agent to compare. |
| `discussion` | Start private workers for all eligible historical sessions and return their answers. If none qualify, use normal transcript results for that call. |

**Edit configuration** saves each valid field immediately.
The command menu also provides **Trajectory evaluation「RSI :D」**, database session management, usage statistics, indexed-tool-turn cleanup, **Index Claude Code & Codex sessions** (which prompts Pi to inspect local `~/.claude` and `~/.codex` JSONL files and import them into SQLite with a disposable script; Discussion still runs only on native Pi sessions), and **Send feedback**.
See the [setup reference](prompts/setup.md) for configuration details.

## Evaluate aborted trajectories

Open `/pi-session-memory` and select **Trajectory evaluation「RSI :D」** to review sessions where the user aborted repeatedly:

- **Zero-SQLite direct scan.** Reads native Pi `.jsonl` files under `~/.pi/agent/sessions` directly, filters for sessions with at least 3 user aborts (`stopReason: "aborted"` or cancelled `bashExecution`), and sorts them by abort count descending.
- **Isolated full-trace judge.** Selecting a session sends its lossless trajectory (with common secrets redacted and prior OKF/RSI messages stripped) plus active `AGENTS.md`, skills, prompts, and extensions to a tool-free isolated Pi session.
- **In-chat output, zero file artifacts.** Posts the evaluation directly into the active TUI transcript (`pi-session-memory/rsi-evaluation`) so the main Pi agent sees it on your next prompt without writing files to disk.

The Agent tools `rsi_scan_sessions` and `rsi_review_sessions` expose the same read-only preflight scan and isolated evaluation workflow.

## Build ontologies

An ontology models entities and their relationships as a graph. Ask Pi to build one from the context you supply:

> Create `teams.ttl` from the teams and projects described in this conversation. Use native file tools, preserve source identifiers, and validate the file. Apply my existing `teams-shapes.ttl` constraints.

Pi uses native `read`, `write`, `edit`, and `bash` to inspect and edit the selected files.
Turtle represents Resource Description Framework (RDF) triples. No plugin draft revision or save dialog is required.
`validate_ontology` reads explicit data paths and optional Shapes Constraint Language (SHACL) Core file paths:

```json
{
  "files": [
    { "path": "teams.ttl", "shapes": "teams-shapes.ttl" },
    { "path": "other-graph.ttl", "shapes": null }
  ]
}
```

The tool returns per-file syntax errors or SHACL results without changing files.
Pi fixes reported problems with native file tools and validates again.
`shapes: null` checks syntax only. Zero targeted nodes means SHACL tested no data nodes.

Validation accepts relative paths from the process working directory or absolute paths.
The current parser limits each data or SHACL file to 40,000 UTF-8 bytes and 1,500 lines, and accepts non-empty Turtle default graphs with absolute IRIs.
SHACL Core validation runs locally without fetching imports. These are implementation limits, not general Turtle requirements.
A valid graph does not establish SDK-specific schema compatibility, successful compilation, inference, or deployment.

Read-only ontology search and `/preview-ontology` use `ontologyPath`, or `knowledgePath/ontologies`.
They read `.ttl` files directly inside that configured directory; preview requires interactive Pi mode.
Place a file there if you want it in that library. File validation itself has no configured-root restriction.
Creation and destructive edits still require user authorization.

## Data and model use

Current-session readback and SQLite search run locally. History import starts through your explicit approval or menu selection.
Decompaction reads the active session branch directly; SQLite retrieval uses the local turn index.
Retrieved evidence enters model context. Optional relevance filtering uses your configured model service.
Discussion uses your Pi model and in-memory session copies.
Consultation leaves the original historical transcript files unchanged.
Trajectory evaluation reads native `.jsonl` transcripts directly without writing to SQLite or disk, and sends the redacted trace plus harness inventory to your configured Pi model; its output enters active session context so the main agent can act on it.
The OKF catalogue metadata is also sent to the main model and consumes context tokens.
History and consultation tool results stay in request-local memory; completed historical retrievals also attempt to archive evidence as draft OKF files. Native file tool inputs and results follow Pi's normal session persistence.
Writing retrieved evidence with native tools can therefore put those bytes in session JSONL.
Review cited evidence before treating findings as verified.

## Tool migration

The current source replaces `inspect_memory_knowledge`, `read_memory_knowledge`, `write_okf`, and `finish_memory_recall` with native file operations and `validate_okf`.
`finish_session_consultation` now takes only `consultation_id`, releases participants, and returns evidence instead of saving minutes.
The stateful `build_ontology`, constraint-review, draft-preview, save, and discard tools are no longer registered.
`validate_ontology` now takes file paths instead of a draft revision.
Existing files stay in place. Reload or restart Pi to load the new tools and prompts; previously loaded extensions keep their old behavior until then.

## Source architecture

The main path separates evidence collection, file editing, and validation:

```text
Pi model request
└─ extensions/index.ts context hook
   ├─ presentation/MemoryContext: restore request-local history evidence
   └─ knowledge/okf-context.ts: read current meeting frontmatter and paths

Main Pi agent, after a user request
├─ recall/ and consultation/: return evidence; close participants
├─ presentation/memory-output.ts: archive completed historical retrievals after the final response
├─ tasks/: manage branch-local snapshots and read-only cross-session discovery
├─ subagents/: dispatch async worktree subagents and deliver followUp callbacks
├─ Pi native read/write/edit/bash: inspect, create, move, or edit files
└─ knowledge/okf-validation.ts or ontology/ontology-file-validation.ts
   └─ return diagnostics → main agent corrects files → validate again
```

`prompts/` defines Agent-facing specifications and workflow guidance.
`src/` and `extensions/` own schemas, registration, validation, and execution.
Some legacy publication and draft helpers remain in source; they are outside the registered authoring path.
The [source map](https://shengxiao20.github.io/pi-session-memory/#architecture) shows static dependencies, not proof of runtime execution.

Run the E2E scenarios from Pi TUI with `/e2e`. The command reviews the compact `scenario-io.json` output. See [evaluation/e2e/README.md](evaluation/e2e/README.md) for command details.
