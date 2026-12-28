# Set up pi-session-memory

Use `setup_memory` for plugin usage or configuration. Its result includes this
guide, raw settings, their path, and field metadata. Setup covers configuration.
History operations and service checks are separate tasks.

## Direct editing

Select **Edit configuration** from `/pi-session-memory`. Each field shows its
current value, requirement and default. Enter saves a valid field immediately;
Esc keeps it unchanged or leaves the menu. Earlier submissions remain saved.
Blank input selects the displayed default or unsets an optional value. Invalid
input leaves that field unchanged.

Set connection details before disabling local Ollama management. Path changes
leave existing files in place. The editor proposals `20` and `120000` are not
runtime defaults. Restart Pi to rerun startup service checks.

## Agent-assisted setup

1. Explain the plugin and show the returned configuration path. Missing
   configuration can be created after approval.
2. Ask one question per reply, in the order below. Use the user's language and
   wait for each answer. Explain each optional feature before asking.
3. Show existing values and preserve settings the user keeps. For disabled
   features, explain optional parameters and skip their detail questions.
4. Ask for environment variable names, never secret values.
5. Show the complete proposed settings and JSON diff. Ask for final save
   approval, then call `configure_memory` with all supported settings to keep,
   including complete nested objects. Omitted optional settings are removed;
   unrelated top-level keys are retained automatically.
6. Report errors. Cancellation or a usage question leaves settings unchanged. A
   saved configuration alone does not establish service readiness.

## Questions, in order

### 1. Start configuration

The plugin indexes local Pi history. Each main-model request includes managed
OKF meeting frontmatter and paths. Historical review retrieves transcripts or
consults confirmed sessions. The main Pi agent writes a document only after an
explicit request, using native file tools and read-only validators.

`/pi-session-memory` provides editing, guided setup, history import, SQLite
cleanup, ontology search and preview, and session/usage views. Agent tools
report index totals, control historical consultation and validate edited files.
Native Pi tools read and edit saved knowledge. Import, deletion and cleanup
require separate requests.

Ask: **Would you like to configure the plugin now?** If declined, answer usage
questions without changing settings.

### 2. Retrieval limit

`recallLimit` is a required positive integer. It caps each global/project stage
before deduplication. Together, stages can return up to twice this limit;
removed duplicates are not refilled. Show the current value, or propose `20`.

Ask: **How many candidate turns should each retrieval stage keep?**

### 3. Recall mode and consultation

`recallMode` controls explicit historical review:

- `normal` returns transcript evidence.
- `discussion` automatically starts a private Pi worker for each eligible
  historical session, without per-session confirmation.
- `choice`, the default, asks through a terminal menu after each search.
  Choosing Discussion starts eligible workers without another confirmation.

A per-call choice leaves configuration unchanged. Esc cancels that recall.
Non-interactive use needs `normal` or `discussion`. Discussion uses in-memory
session copies and preserves original JSONL. Agreement provides evidence rather
than verification.

Ask: **Which recall mode should be used: choice, normal, or discussion?**

For `choice` or `discussion`, ask next: **What timeout should each consultation
request use, in milliseconds?** `consultation.timeoutMs` must be positive. It
covers initial questions and follow-ups. There is no runtime default; propose
`120000` when unset. `discussion` requires consultation settings. `choice` can
omit them, but choosing Discussion then raises an error. Preserve existing
consultation settings in `normal` unless the user requests changes.

Then ask: **What unique returned-turn threshold should Discussion use?**
`consultation.turnThreshold` defaults to `5`. A session must exceed it after Jev
filtering and deduplication. Use a non-negative safe integer; `0` admits one
hit. `PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD` overrides this value.

All eligible sessions start automatically, with no session-count cap or
participant confirmation. If none exceed the threshold, that call uses normal
with the same evidence. Other errors do not trigger this fallback.

### 4. Optional relevance filtering

`jevEnable` enables Jev filtering of retrieved transcript segments using a
System One decision model. When disabled, recall still ranks FTS5 candidates by
core-entity match, literal entity-phrase coverage and recency. Explain optional
`model` and `jevConnection` settings even when off, and preserve existing values
unless the user changes them.

Ask: **Enable Jev relevance filtering?** If enabled, ask these separately:

1. **Should the plugin manage local Ollama or use an existing service?**
   `jevConnection.manageOllama: true` permits runtime startup, model download
   and inspection. `false` uses an externally managed local or remote service.
2. **Which model should filter results?** `model` is a non-empty System One
   model name, such as `nimble`, `tev1:4b` or `tev1:0.8b`. The default is
   `nimble`; unmanaged connections require an explicit model.
3. **What API root should the service use?** `jevConnection.baseURL` is an
   HTTP(S) root without credentials, query or fragment. Managed Ollama requires
   local HTTP, such as `http://127.0.0.1:11434`. The SDK appends
   `/v1/systemone`.
4. **Which environment variable contains the API key?** Ask for unmanaged
   connections or an explicitly requested managed-service key. `apiKeyEnv`
   stores only the variable name. Unmanaged connections require it; the user
   sets the secret outside setup.
5. **What input-token budget should filtering use?**
   `jevConnection.contextWindow` is a positive integer, required for unmanaged
   connections. For managed Ollama it optionally caps the detected model
   context.

Before confirming a remote service, explain that candidate transcript fragments
will be sent to it.

### 5. Optional async background subagents

`subagentEnable` controls whether the plugin registers asynchronous background
subagent tools (`subagent_spawn`, `subagent_status`, `subagent_cancel`,
`subagent_cleanup`). When disabled (the default `false`), those tools are not
registered at startup, keeping the main prompt compact. Subagents inherit the
main Pi model, thinking level, and tools, support isolated git worktrees for
code edits, and notify the main agent automatically via `followUp` callbacks.
`PI_SESSION_MEMORY_SUBAGENT_ENABLE` overrides this setting. Restart Pi after
enabling it to register the tools.

Ask: **Enable asynchronous background subagents?**

### 6. Knowledge and ontology locations

`knowledgePath` is an optional absolute OKF root. The default is
`~/.pi/agent/pi-session-memory/knowledge/`. It is independent of consultation.
The main agent can create missing directories with native file tools when a save
is authorized. Changing the setting leaves existing documents in place. The
catalogue reads minutes.md under meetings/; validate_okf checks selected paths
relative to this root or validates the whole collection.

Ask: **Use the default knowledge directory or a custom absolute path?** If
custom, ask for the complete root in the next reply.

`ontologyPath` is an optional absolute directory for TTL searches and saved-file
previews. It defaults to `knowledgePath/ontologies`. Native Pi tools write files
to the user-selected location after authorization. validate_ontology accepts
explicit data and optional SHACL paths, independent of this directory; it
returns errors without changing files.

Ask next: **Use the default ontology directory or a custom absolute path?** If
custom, ask for that directory in the next reply.

For configurations with retired `enableDiscussion`, `obsidianExportEnabled`,
`obsidianVaultPath` or `consultation.knowledgePath` fields, explain the required
replacement. Confirm `recallMode` and the complete knowledge root explicitly.
Approved saving removes retired fields and leaves stored files in place.

### 7. Environment-only options

Explain these inputs separately from JSON settings:

- `MEMORY_DB_PATH` overrides the default SQLite path `~/.pi/agent/memory.db`.
  Changing it leaves the existing index in place.
- `PI_SESSION_MEMORY_DISCUSSION_TURN_THRESHOLD` overrides the saved threshold.
  Use canonical decimal notation for a non-negative safe integer, without
  whitespace or leading zeros except `0`. Set it before starting Pi.
- `PI_SESSION_MEMORY_SUBAGENT_ENABLE` overrides `subagentEnable`. Use `true` or
  `false`. Set it before starting Pi to control tool registration.
- `OLLAMA_HOST` is overridden for a managed child process by the configured API
  root. Unmanaged connections use `baseURL`.
- The variable named by `apiKeyEnv` supplies runtime credentials.

Ask: **Keep your environment settings unchanged?** Requested shell changes are
separate from this JSON setup.

### 8. Review and save

Show changed and retained settings, the JSON diff and the configuration path:
`~/.pi/agent/pi-session-memory/config.json`.

Ask: **Save these settings to this file?** On approval, call `configure_memory`
with the complete proposed supported settings. Report the saved path.

Tools reread settings on invocation. Restart Pi for startup service checks. Pi
startup does not import history. Saving preserves source JSONL, saved knowledge
and the transcript index.

## Separate history import

Offer this step once after guided `configure_memory` succeeds. Usage questions,
direct editing, cancellation and failed saves do not offer import.

1. Explain that full import reads all discovered Pi sessions into SQLite. It can
   restore sessions manually deleted from the database. Source JSONL and saved
   knowledge remain unchanged.
2. Ask: **Import all existing Pi history now?** Wait for separate approval.
3. If approved, call `backfill_memory` once and report its result or failures.
   Otherwise, keep the saved settings. Import remains available later through
   `/pi-session-memory` or an explicit request.

## New-file proposal

These are proposed settings, subject to the user's answers and save approval:

```json
{
  "recallLimit": 20,
  "recallMode": "choice",
  "jevEnable": false,
  "subagentEnable": false,
  "model": "nimble",
  "jevConnection": {
    "baseURL": "http://127.0.0.1:11434",
    "manageOllama": true
  }
}
```
