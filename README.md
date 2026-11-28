# pi-session-memory

**Current version: 2.0.11**

Search Pi history, compare historical perspectives, save cited knowledge, and build ontologies from supplied context.

[Project website](https://shengxiao20.github.io/pi-session-memory/) · [npm](https://www.npmjs.com/package/pi-session-memory) · [CHANGELOG.md](CHANGELOG.md)

## Core features

- **Find past decisions.** Search original user and assistant text across Pi sessions using case-insensitive literal keyword and phrase matching.
- **Compare historical perspectives.** Consult selected historical Pi agents through optional multi-agent Discussion, then ask private follow-up questions.
- **Keep reusable knowledge.** Save cited findings or current context as draft Open Knowledge Format (OKF) Markdown documents. Reuse saved knowledge in later reviews.
- **Build ontologies.** Model entities and relationships from supplied context. Review constraints, validate the draft, preview the graph, and save after explicit approval.

The plugin complements Pi's context compaction by preserving access to source transcripts.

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

## Use your history

Ask Pi explicitly to look back at earlier work:

> Look back at our OAuth renewal conversations. What did we decide, and which questions remain?

Pi checks saved knowledge first. It starts at the knowledge root and follows relevant child directories.
Each catalogue result covers one directory level. Pi checks relevant branches before reporting a missing document.
It searches source transcripts when no saved description matches your request.
New reviews save conclusions with source citations and return the complete saved OKF document.

## Compare historical perspectives

Choose **Discussion** when prompted, or set `recallMode` to `discussion`:

> Review our earlier OAuth renewal conversations with historical agents and compare their answers.

Pi opens a checklist of eligible sessions. Confirm the sessions that you want to consult.
Pi can ask private follow-up questions before it saves the conclusion and releases the participants.

Pi compares each answer within its historical session and records explicit decision replacements.
Claims about session order require cited timestamps or an explicit relationship between those sessions.
A session that reports only a proposal can coexist with another session that records a final decision.
Recorded decisions and evidence of production deployment remain separate.

## Save or update knowledge

Choose the evidence source in your request:

- **New current-context save.** Pi calls `write_okf` directly with an Agent-supplied snapshot of the visible dialogue.
- **Current-context append.** Pi locates the original meeting metadata, then calls `write_okf` with the current dialogue only.
- **Historical append.** Pi locates the original meeting metadata and retrieves fresh historical evidence, even when the saved document already matches.
  Normal uses `finish_memory_recall`; Discussion uses `finish_session_consultation`.

For a new current-context save:

> Save the current context as OKF. Use only this conversation.

To append a revision from the current conversation:

> Append the revised plan we just confirmed to the original rollout OKF. Use only this conversation, without retrieving historical conversations.

To append new historical evidence:

> Append new historical evidence to the original OAuth renewal OKF. Review the newly available conversations and record the latest decision and its reasons.

For either append, Pi follows relevant catalogue directories to locate the target.
It copies the existing `meeting_id` and reuses the topic path and directory summaries.
The writer preserves earlier content and evidence, adds the update, and renumbers new source citations.
The final answer returns the complete updated document.

Saved knowledge uses your configured `knowledgePath`, or `~/.pi/agent/pi-session-memory/knowledge` by default.

## Choose how Pi reviews evidence

Set `recallMode` during setup or through **Edit configuration**:

| Mode | Behavior |
| --- | --- |
| `choice` (default) | Ask you to choose Normal or Discussion after each search. |
| `normal` | Compare retrieved transcript evidence and save findings. |
| `discussion` | Consult confirmed historical sessions and save findings. |

**Edit configuration** saves each valid field immediately.
The command menu also provides database session management, usage statistics, and indexed-tool-turn cleanup.
See the [setup reference](prompts/setup.md) for configuration details.

## Build ontologies

An ontology models entities and their relationships as a graph. Ask Pi to build one from the context you supply:

> Build an ontology of the teams and projects described in this conversation. Propose validation rules for review and show the draft graph.

Pi asks you to approve validation rules before building the draft. The graph uses RDF (Resource Description Framework) data in Turtle format.
SHACL (Shapes Constraint Language) Core checks the approved constraints. Review the validation report before saving.
Ask Pi to open the read-only browser preview in interactive mode.

Saving requires a separate explicit request and confirmation of the draft and destination. The draft must pass validation.
Saved graphs use `ontologyPath`, or `knowledgePath/ontologies`. Existing files are preserved.

## Data and model use

SQLite search and storage run locally. History import starts through your explicit approval or menu selection.
Optional relevance filtering uses your configured model service. Discussion uses your Pi model and in-memory session copies.
Consultation leaves the original historical transcript files unchanged.
Review cited evidence before treating findings as verified.

## Source architecture

See the [architecture overview and source map on GitHub Pages](https://shengxiao20.github.io/pi-session-memory/#architecture).
