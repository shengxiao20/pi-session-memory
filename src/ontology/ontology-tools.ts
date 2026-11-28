import type { AgentToolResult, ExtensionAPI, ExtensionCommandContext, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { TSchema } from "typebox";
import { ONTOLOGY_BUILD_PROMPTS, ONTOLOGY_COMMAND_PROMPTS, ONTOLOGY_CONTEXT_NOTICE, ONTOLOGY_SEARCH_PROMPTS } from "../../prompts/ontology.ts";
import { BUILD_OPERATIONS, SEARCH_OPERATIONS, type OntologyBuildArgs } from "./ontology-tool-operations.ts";
import { resolveOntologyPath } from "./ontology-path.ts";
import { readOntologies, readOntology, ontologyShapesPath } from "./ontology-storage.ts";
import type { OntologyConstraints, ShaclReport } from "./ontology-constraints.ts";
import { OntologyDrafts, type OntologyDraft } from "./ontology-drafts.ts";
import { ONTOLOGY_PREVIEW_COMMAND, ONTOLOGY_SEARCH_COMMAND, ONTOLOGY_SEARCH_TOOL_NAME, ONTOLOGY_TOOL_NAME, ONTOLOGY_SEARCH_TOOLS } from "./ontology-names.ts";
import { queryOntologies, type OntologySearchOptions, type OntologySearchResult } from "./ontology-search.ts";
import { clearOntologyWidget, ontologyDisplayText } from "./ontology-view.ts";
import { OntologyPreview } from "./ontology-preview.ts";

interface OntologyToolDetails {
  status: string;
  revision: number;
  title?: string;
  context?: string;
  turtle?: string;
  triples?: number;
  path?: string;
  previewUrl?: string;
  shapesPath?: string;
  constraints?: { revision: number; summary: string; approved: boolean; turtle?: string };
  validation?: ShaclReport;
}

export interface OntologyCommands {
  search(args: string, ctx: ExtensionCommandContext): Promise<void>;
  preview(args: string, ctx: ExtensionCommandContext): Promise<void>;
}

/** Register validated Turtle drafting, approval-gated publication and read-only agentic querying. */
export function registerOntologyTools(pi: ExtensionAPI, registerSearchTool: ExtensionAPI["registerTool"]): OntologyCommands {
  const drafts = new OntologyDrafts();
  let previewContext: ExtensionContext;
  let savedSelection: { directory: string; name: string } | undefined;
  const launch = async (url: string, signal?: AbortSignal) => {
    const commands: Record<string, string> = { darwin: "open", linux: "xdg-open", win32: "explorer.exe" };
    const command = commands[process.platform];
    if (!command) throw new Error(`Browser preview is unavailable on ${process.platform}`);
    const result = await pi.exec(command, [url], { signal, timeout: 10_000 });
    if (result.killed || result.code !== 0) throw new Error(`Browser opening failed (${result.code}): ${result.stderr}`);
  };
  const reportError = (error: unknown) => previewContext.ui.notify(String(error), "error");
  const preview = new OntologyPreview(() => {
    const draft = drafts.current();
    return draft && { kind: "draft", ...draft };
  }, launch, reportError);
  const savedPreview = new OntologyPreview(() => {
    if (!savedSelection) return undefined;
    const file = readOntology(savedSelection.directory, savedSelection.name);
    return { kind: "file", title: file.name, path: file.path, graph: file.graph };
  }, launch, reportError);
  const closePreviews = async () => {
    savedSelection = undefined;
    await Promise.all([preview.close(), savedPreview.close()]);
  };
  const showDraft = async (draft: OntologyDraft, ctx: ExtensionContext, signal?: AbortSignal): Promise<OntologyToolDetails> => {
    if (ctx.mode !== "tui") throw new Error("Local browser preview requires interactive TUI mode");
    previewContext = ctx;
    const previewUrl = await preview.show(signal);
    return { status: "preview-open", revision: draft.revision, title: draft.title, triples: draft.graph.quads.length, previewUrl };
  };
  pi.on("session_start", async (_event, ctx) => { drafts.reset(); clearOntologyWidget(ctx); await closePreviews(); });
  pi.on("session_tree", async (_event, ctx) => { drafts.reset(); clearOntologyWidget(ctx); await closePreviews(); });
  pi.on("session_shutdown", async () => { drafts.reset(); await closePreviews(); });
  pi.on("context", event => {
    const draft = drafts.current();
    const rules = drafts.currentConstraints();
    if (!draft && !rules) return;
    return { messages: [...event.messages, {
      role: "custom" as const, customType: "pi-session-memory/ontology-draft", display: false, timestamp: Date.now(),
      content: JSON.stringify({ notice: ONTOLOGY_CONTEXT_NOTICE,
        ...(draft ? _draftDetails(draft) : {}), current_constraints: rules && _rulesDetails(rules).constraints }),
    }] };
  });

  const buildHandlers: Pick<ToolDefinition<TSchema, OntologyToolDetails>, "description" | "promptSnippet" | "promptGuidelines" | "execute" | "renderResult"> = {
    ...ONTOLOGY_BUILD_PROMPTS,
    async execute(_id, request, signal, _update, ctx) {
      const args = request as OntologyBuildArgs;
      signal?.throwIfAborted();
      if (args.action === "constraints") {
        if (args.summary === undefined) throw new Error("Constraints requires a faithful rule summary");
        return _result(_rulesDetails(await drafts.proposeConstraints(args.revision, args.summary, args.shapes === null ? undefined : args.shapes, signal)));
      }
      if (args.action === "review") {
        if (!ctx.hasUI) throw new Error("Rule approval requires dialog-capable UI and explicit user confirmation");
        const rules = await drafts.reviewConstraints(args.revision, rules => ctx.ui.confirm("Approve ontology rules?",
          ontologyDisplayText(`Approve rule revision ${rules.revision} for validation?\n${rules.summary}\n${rules.graph ? `${rules.graph.quads.length} SHACL triples. These rules were proposed above.` : "No SHACL rules will be applied."}\nThis approval writes no files. Saving requires separate approval.`), { signal }), signal);
        return _result(_rulesDetails(rules));
      }
      if (args.action === "validate") {
        const draft = drafts.require(args.revision);
        return _result(_draftDetails(await drafts.replace(draft.revision, draft.title, draft.context, draft.graph.turtle, signal)));
      }
      if (args.action === "draft") {
        if (args.title === undefined || args.context === undefined || args.turtle === undefined) throw new Error("Draft requires title, context and turtle");
        const draft = await drafts.replace(args.revision, args.title, args.context, args.turtle, signal);
        return _result(_draftDetails(draft));
      }
      if (args.action === "show") return _result(await showDraft(drafts.require(args.revision), ctx, signal));
      if (args.action === "discard") {
        drafts.discard(args.revision);
        await preview.close();
        return _result({ status: "discarded", revision: args.revision });
      }
      if (!ctx.hasUI) throw new Error("Saving an ontology requires dialog-capable UI and explicit user confirmation");
      if (args.filename === undefined) throw new Error("Save requires a filename");
      const result = await drafts.save(args.revision, resolveOntologyPath(), args.filename, (draft, path) =>
        ctx.ui.confirm("Save ontology?", ontologyDisplayText(`Save ${draft.title}, revision ${draft.revision}, with ${draft.graph.quads.length} triples to ${path}?\n${draft.constraints.graph ? `Save approved rule revision ${draft.constraints.revision} to ${ontologyShapesPath(resolveOntologyPath(), args.filename!)}.\nSHACL conforms; ${draft.validation!.targeted_nodes} target nodes checked.${draft.validation!.targeted_nodes === 0 ? " No data nodes were tested." : ""}` : "Approved proposal: no SHACL rules."}\nExisting files are preserved.`), { signal }), signal);
      return _result(result);
    },
    renderResult(result, options, theme, context) {
      if (context.isError) return new Text(theme.fg("error", _errorText(result)), 0, 0);
      const details = result.details as OntologyToolDetails;
      const summary = `${details.status} · revision ${details.revision}${details.triples === undefined ? "" : ` · ${details.triples} triples`}${details.path ? `\n${details.path}` : ""}${details.previewUrl ? `\n${details.previewUrl}` : ""}`;
      const rules = details.constraints;
      const validation = details.validation;
      const state = `${rules ? `\nRules r${rules.revision} · ${rules.approved ? "approved" : "review required"}\n${rules.summary}` : ""}${validation ? `\nSHACL ${validation.conforms ? "conforms" : "failed"} · ${validation.targeted_nodes} target nodes checked${validation.targeted_nodes === 0 ? " · no data nodes tested" : ""} · ${validation.results.length} reported issues${validation.truncated ? " · issue limit reached" : ""}` : ""}${details.shapesPath ? `\n${details.shapesPath}` : ""}`;
      const body = [details.turtle, rules?.turtle].filter(Boolean).join("\n\n");
      return new Text(theme.fg(validation && !validation.conforms ? "error" : "toolOutput", ontologyDisplayText(summary + state)) +
        (options.expanded && body ? `\n\n${body.split("\n").map(ontologyDisplayText).join("\n")}` : ""), 0, 0);
    },
  };
  for (const [action, operation] of Object.entries(BUILD_OPERATIONS)) {
    pi.registerTool({
      ...operation, executionMode: "sequential",
      ...(operation.name === ONTOLOGY_TOOL_NAME ? { description: buildHandlers.description, promptSnippet: buildHandlers.promptSnippet, promptGuidelines: buildHandlers.promptGuidelines } : {}),
      execute: (id, args, signal, update, ctx) => buildHandlers.execute(id, { ...(args as object), action }, signal, update, ctx),
      renderResult: buildHandlers.renderResult,
    });
  }

  const searchHandlers: Pick<ToolDefinition<TSchema, OntologySearchResult>, "promptSnippet" | "promptGuidelines" | "execute" | "renderCall" | "renderResult"> = {
    ...ONTOLOGY_SEARCH_PROMPTS,
    async execute(_id, request, signal) {
      const args = request as OntologySearchOptions;
      signal?.throwIfAborted();
      const result = await queryOntologies(resolveOntologyPath(), drafts.current(), args, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
    renderCall(request, theme) {
      const args = request as OntologySearchOptions;
      return new Text(theme.fg("toolTitle", `${ONTOLOGY_SEARCH_TOOLS[args.mode]}`) +
        `\n${ontologyDisplayText([...(args.entities ?? []), args.entity, args.predicate, args.direction].filter(Boolean).join(" · "))}`, 0, 0);
    },
    renderResult(result, _options, theme, context) {
      if (context.isError) return new Text(theme.fg("error", _errorText(result)), 0, 0);
      const details = result.details as OntologySearchResult;
      const lines = [`${details.mode} · ${details.kind === "ask" ? `recorded match: ${details.answer}` : `${details.returned} ${details.kind === "construct" ? "triples" : "rows"} returned`}${details.truncated ? " · more results available" : ""}`];
      for (const source of details.sources) {
        lines.push(`[${source.id}] ${source.name} · file total ${source.total_triples} triples${source.revision === undefined ? "" : " · current draft"}`);
      }
      return new Text(lines.map(line => theme.fg("toolOutput", ontologyDisplayText(line))).join("\n"), 0, 0);
    },
  };
  for (const [mode, operation] of Object.entries(SEARCH_OPERATIONS)) {
    registerSearchTool<TSchema, OntologySearchResult>({
      ...operation, executionMode: "sequential",
      ...(operation.name === ONTOLOGY_SEARCH_TOOL_NAME ? { promptSnippet: searchHandlers.promptSnippet, promptGuidelines: searchHandlers.promptGuidelines } : {}),
      execute: (id, args, signal, update, ctx) => searchHandlers.execute(id, { ...(args as object), mode }, signal, update, ctx),
      renderCall: (args, theme, context) => searchHandlers.renderCall!({ ...(args as object), mode }, theme, context),
      renderResult: searchHandlers.renderResult,
    });
  }

  const commands: OntologyCommands = {
    search: async (args, ctx) => {
      let question = args.trim();
      if (!question) {
        if (!ctx.hasUI) throw new Error("Provide a question after /search-ontology");
        const answer = await ctx.ui.input("Ontology question");
        if (answer === undefined || !answer.trim()) return;
        question = answer.trim();
      }
      pi.sendUserMessage(`${ONTOLOGY_COMMAND_PROMPTS.searchRequest}\n\n${JSON.stringify({ question })}`, { deliverAs: "followUp" });
    },
    preview: async (args, ctx) => {
      if (args.trim()) throw new Error("/preview-ontology accepts no arguments");
      if (ctx.mode !== "tui") throw new Error("Local browser preview requires interactive TUI mode");
      const directory = resolveOntologyPath();
      const files = readOntologies(directory);
      if (!files.length) throw new Error(`The saved ontology library is empty: ${directory}. Save a TTL ontology before previewing it.`);
      const labels = files.map((file, index) => `${index + 1}. ${ontologyDisplayText(file.name)}`);
      const selected = await ctx.ui.select(`Saved ontologies\n${ontologyDisplayText(directory)}`, labels);
      if (selected === undefined) return;
      const index = labels.indexOf(selected);
      if (index < 0) throw new Error("Unknown saved ontology selection");
      savedSelection = { directory, name: files[index].name };
      previewContext = ctx;
      await savedPreview.show();
    },
  };
  pi.registerCommand(ONTOLOGY_SEARCH_COMMAND, {
    description: ONTOLOGY_COMMAND_PROMPTS.searchDescription,
    handler: commands.search,
  });
  pi.registerCommand(ONTOLOGY_PREVIEW_COMMAND, {
    description: ONTOLOGY_COMMAND_PROMPTS.previewDescription,
    handler: commands.preview,
  });
  return commands;
}

function _draftDetails(draft: OntologyDraft): OntologyToolDetails {
  return { status: draft.savedPath ? "saved-draft" : "draft", revision: draft.revision, title: draft.title,
    context: draft.context, turtle: draft.graph.turtle, triples: draft.graph.quads.length, path: draft.savedPath,
    shapesPath: draft.shapesPath, constraints: _rulesDetails(draft.constraints).constraints, validation: draft.validation };
}

function _rulesDetails(rules: OntologyConstraints): OntologyToolDetails {
  return { status: rules.approved ? "rules-approved" : "rules-review-required", revision: rules.revision,
    constraints: { revision: rules.revision, summary: rules.summary, approved: rules.approved, turtle: rules.graph?.turtle } };
}

function _errorText(result: AgentToolResult<unknown>): string {
  return result.content.filter(block => block.type === "text").map(block => ontologyDisplayText(block.text)).join("\n");
}

function _result(details: OntologyToolDetails) {
  return { content: [{ type: "text" as const, text: JSON.stringify(details) }], details };
}
