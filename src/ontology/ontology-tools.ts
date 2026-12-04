import type { AgentToolResult, ExtensionAPI, ExtensionCommandContext, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { TSchema } from "typebox";
import { ONTOLOGY_COMMAND_PROMPTS, ONTOLOGY_FILE_PROMPTS, ONTOLOGY_SEARCH_PROMPTS } from "../../prompts/ontology.ts";
import { SEARCH_OPERATIONS, VALIDATE_OPERATION } from "./ontology-tool-operations.ts";
import { validateOntologyFiles, type OntologyFileTarget, type OntologyFilesReport } from "./ontology-file-validation.ts";
import { resolveOntologyPath } from "./ontology-path.ts";
import { readOntologies, readOntology } from "./ontology-storage.ts";
import { ONTOLOGY_PREVIEW_COMMAND, ONTOLOGY_SEARCH_COMMAND, ONTOLOGY_SEARCH_TOOL_NAME, ONTOLOGY_SEARCH_TOOLS } from "./ontology-names.ts";
import { queryOntologies, type OntologySearchOptions, type OntologySearchResult } from "./ontology-search.ts";
import { clearOntologyWidget, ontologyDisplayText } from "./visualization/ontology-view.ts";
import { OntologyPreview } from "./visualization/ontology-preview.ts";

export interface OntologyCommands {
  search(args: string, ctx: ExtensionCommandContext): Promise<void>;
  preview(args: string, ctx: ExtensionCommandContext): Promise<void>;
}

/** Register path-based validation and read-only search; agents edit files with native Pi tools. */
export function registerOntologyTools(pi: ExtensionAPI, registerTool: ExtensionAPI["registerTool"]): OntologyCommands {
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
  const savedPreview = new OntologyPreview(() => {
    if (!savedSelection) return undefined;
    const file = readOntology(savedSelection.directory, savedSelection.name);
    return { kind: "file", title: file.name, path: file.path, graph: file.graph };
  }, launch, reportError);
  const closePreview = async () => { savedSelection = undefined; await savedPreview.close(); };
  pi.on("session_start", async (_event, ctx) => { clearOntologyWidget(ctx); await closePreview(); });
  pi.on("session_tree", async (_event, ctx) => { clearOntologyWidget(ctx); await closePreview(); });
  pi.on("session_shutdown", closePreview);

  const validation = {
    ...VALIDATE_OPERATION,
    ...ONTOLOGY_FILE_PROMPTS,
    executionMode: "sequential" as const,
    async execute(_id: string, args: unknown, signal?: AbortSignal) {
      const report = await validateOntologyFiles((args as { files: OntologyFileTarget[] }).files, signal);
      return { content: [{ type: "text" as const, text: JSON.stringify(report, null, 2) }], details: report };
    },
    renderResult(result: AgentToolResult<unknown>, _options: unknown, theme: Parameters<NonNullable<ToolDefinition<TSchema, OntologyFilesReport>["renderResult"]>>[2], context: Parameters<NonNullable<ToolDefinition<TSchema, OntologyFilesReport>["renderResult"]>>[3]) {
      if (context.isError) return new Text(theme.fg("error", _errorText(result)), 0, 0);
      const report = result.details as OntologyFilesReport;
      return new Text(theme.fg(report.valid ? "toolOutput" : "error", JSON.stringify(report, null, 2)), 0, 0);
    },
  } satisfies ToolDefinition<TSchema, OntologyFilesReport>;
  registerTool(validation);

  const searchHandlers: Pick<ToolDefinition<TSchema, OntologySearchResult>, "promptSnippet" | "promptGuidelines" | "execute" | "renderCall" | "renderResult"> = {
    ...ONTOLOGY_SEARCH_PROMPTS,
    async execute(_id, request, signal) {
      const args = request as OntologySearchOptions;
      signal?.throwIfAborted();
      const result = await queryOntologies(resolveOntologyPath(), undefined, args, signal);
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
      for (const source of details.sources) lines.push(`[${source.id}] ${source.name} · file total ${source.total_triples} triples`);
      return new Text(lines.map(line => theme.fg("toolOutput", ontologyDisplayText(line))).join("\n"), 0, 0);
    },
  };
  for (const [mode, operation] of Object.entries(SEARCH_OPERATIONS)) {
    registerTool<TSchema, OntologySearchResult>({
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
  pi.registerCommand(ONTOLOGY_SEARCH_COMMAND, { description: ONTOLOGY_COMMAND_PROMPTS.searchDescription, handler: commands.search });
  pi.registerCommand(ONTOLOGY_PREVIEW_COMMAND, { description: ONTOLOGY_COMMAND_PROMPTS.previewDescription, handler: commands.preview });
  return commands;
}

function _errorText(result: AgentToolResult<unknown>): string {
  return result.content.filter(block => block.type === "text").map(block => ontologyDisplayText(block.text)).join("\n");
}
