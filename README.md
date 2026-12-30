# pi-session-memory

[![GitHub stars](https://img.shields.io/github/stars/shengxiao20/pi-session-memory?style=social)](https://github.com/shengxiao20/pi-session-memory)
[![npm version](https://img.shields.io/npm/v/pi-session-memory?color=cb3837&logo=npm)](https://www.npmjs.com/package/pi-session-memory)
[![npm downloads](https://img.shields.io/npm/dm/pi-session-memory?color=cb3837&logo=npm)](https://www.npmjs.com/package/pi-session-memory)
[![Pi package](https://img.shields.io/badge/Pi-package-6B5BFF)](https://pi.dev/packages)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> ⭐ If you find **pi-session-memory** useful, please consider [starring the GitHub repository](https://github.com/shengxiao20/pi-session-memory) — it really helps more Pi users discover the project!

Branch-local tasks and asynchronous Git worktree subagents for [Pi](https://github.com/badlogic/pi-mono), backed by local SQLite indexing and FTS5 keyword recall as a fallback for older untasked context.

[GitHub](https://github.com/shengxiao20/pi-session-memory) · [Project website](https://shengxiao20.github.io/pi-session-memory/) · [npm](https://www.npmjs.com/package/pi-session-memory) · [CHANGELOG.md](CHANGELOG.md)

[![npm download history](.github/assets/npm-download-history.svg)](https://www.npmjs.com/package/pi-session-memory)

The [download-history workflow](.github/workflows/download-history.yml) updates this chart daily. You can also run it manually from GitHub Actions.

![pi-session-memory v5.0.0 Usage Flow](github-page/assets/architecture-v5-flow.png)

## Install

```bash
pi install npm:pi-session-memory
```

1. Run `/pi-session-memory` and open **Edit configuration**.
2. Set `subagentEnable: true` if you want async Git worktree subagents.
3. Restart Pi or open a new session.

Configuration is stored in `~/.pi/agent/pi-session-memory/config.json`.

## Core workflow

### 1. Branch-local tasks & cross-session task search

Track goals, constraints, facts, progress, and references inside native Pi session entries so state survives compaction, branching, and restarts:

- **Tools:** `task_create`, `task_list`, `task_get`, `task_update`, `task_search`, `task_search_get`
- Renders an interactive `[SESSION TASK BOARD]` in context and live TUI task status.
- `task_search` / `task_search_get` find and inspect saved task snapshots across sessions before falling back to raw transcript search.

### 2. Async Git worktree subagents (opt-in)

Dispatch parallel background Pi workers without blocking the main session:

- **Tools (when `subagentEnable: true`):** `subagent_spawn`, `subagent_status`, `subagent_cancel`, `subagent_cleanup`
- Set `worktree: true` for code edits so each worker runs in an isolated temporary Git worktree and branch.
- Automatically tracks active `subagentId` on linked tasks and notifies the main Agent via `followUp` when finished.

### 3. SQLite indexing & keyword fallback recall

Completed Pi turns are automatically indexed into `~/.pi/agent/memory.db` (overridable via `MEMORY_DB_PATH`) so you can still locate and manage older context that never had a task:

- **Always-active recall tools:** `recall_memory`, `fetch_session`
  - `recall_memory` runs global + project-directory SQLite FTS5 keyword search (ranked by core entity, phrase coverage, and recency) with optional local calendar-date filters (`from_date`, `to_date`).
  - `fetch_session` expands any recalled turn with surrounding turns (`turns_before`, `turns_after`).
- **On-demand tools (0 idle prompt overhead):**
  - `search_compacted_history` / `read_compacted_history` (`defaultActive: false`) — activated automatically only when the active branch has compaction entries.
  - `review_retrieved_results` (`defaultActive: false`) — activated automatically only when optional Jev filtering (`jevEnable: true`) is enabled.
  - `get_memory_stats`, `backfill_memory`, `clean_memory_tool_turns` (`exposure: "deferred"` under the `memory_admin` namespace).

### 4. `/pi-session-memory` TUI menu

- **Edit configuration** — edit `~/.pi/agent/pi-session-memory/config.json` with validation
- **Sqlite index insight** — inspect indexed session turn distributions
- **Workspace usage** — view estimated USD/CNY token usage across indexed sessions
- **Delete sessions by turn count** — back up SQLite and remove low-turn sessions
- **Clean indexed tool turns** — back up SQLite and purge indexed `pi-session-memory` tool turns
- **Import history** — backfill discovered Pi `.jsonl` files into SQLite
- **Index Claude Code & Codex sessions** — import local Claude Code / Codex sessions into SQLite
- **Feedback** — preview and submit a GitHub issue via `gh`

## Configuration

Minimal `~/.pi/agent/pi-session-memory/config.json`:

```json
{
  "recallLimit": 20,
  "subagentEnable": true,
  "jevEnable": false
}
```

Legacy keys from pre-`5.0.0` releases (`knowledgePath`, `ontologyPath`, `recallMode`, `consultation`, `enableDiscussion`, `obsidianExportEnabled`, `obsidianVaultPath`) are ignored on read and cleaned up on the next save.

## Development

```bash
npm run typecheck
npm run lint
npm test
```

## License

MIT
