import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, SelectList, Text, stripTerminalSequences, truncateToWidth,
  type Component, type SelectListTheme } from "@earendil-works/pi-tui";
import { formatTerm, graphNodes, nodeRelations, type OntologyGraph } from "./ontology-graph.ts";
import type { OntologyDraft } from "./ontology-drafts.ts";

/** Treat RDF text as data, including control characters and terminal escape sequences. */
export function ontologyDisplayText(value: string): string {
  return stripTerminalSequences(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

export function updateOntologyWidget(ctx: ExtensionContext, draft?: OntologyDraft): void {
  if (ctx.mode !== "tui") return;
  if (!draft) { ctx.ui.setWidget("ontology-draft", undefined); return; }
  const lines = [
    `${draft.savedPath ? "Saved" : "Unsaved"} ontology: ${draft.title} · revision ${draft.revision} · ${draft.graph.quads.length} triples`,
    ...draft.graph.quads.slice(0, 4).map(quad => `${formatTerm(quad.subject, draft.graph)} -- ${formatTerm(quad.predicate, draft.graph)} --> ${formatTerm(quad.object, draft.graph)}`),
    "/search-ontology <question> to ask · request graph browsing, changes or saving",
  ].map(ontologyDisplayText);
  ctx.ui.setWidget("ontology-draft", () => ({
    render: width => lines.map(line => truncateToWidth(line, Math.max(1, width))),
    invalidate() {},
  }));
}

/** Read-only adjacency browser. Page keys scroll relations; arrows select a different resource. */
export class OntologyBrowser implements Component {
  private readonly nodes;
  private readonly list: SelectList;
  private offset = 0;
  private pageSize = 1;
  private relationHeight = 0;

  constructor(private readonly graph: OntologyGraph, private readonly title: string, theme: SelectListTheme,
    private readonly height: () => number, private readonly refresh: () => void, private readonly close: () => void) {
    this.nodes = graphNodes(graph);
    this.list = new SelectList(this.nodes.map((node, index) => ({ value: String(index),
      label: ontologyDisplayText(formatTerm(node, graph)), description: node.termType })), 5, theme);
    this.list.onSelectionChange = () => { this.offset = 0; this.refresh(); };
    this.list.onCancel = close;
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) { this.close(); return; }
    if (matchesKey(data, Key.pageDown) || matchesKey(data, Key.pageUp)) {
      this.offset = Math.max(0, Math.min(Math.max(0, this.relationHeight - this.pageSize),
        this.offset + (matchesKey(data, Key.pageDown) ? this.pageSize : -this.pageSize)));
    } else this.list.handleInput(data);
    this.refresh();
  }

  render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const header = ontologyDisplayText(`${this.title} · ${this.nodes.length} resources · ${this.graph.quads.length} triples`);
    const nodeLines = this.list.render(safeWidth).slice(0, 6);
    this.pageSize = Math.max(1, this.height() - nodeLines.length - 6);
    const selected = this.list.getSelectedItem();
    const lines = selected ? nodeRelations(this.graph, this.nodes[Number(selected.value)]) : ["Empty graph"];
    const relations = new Text(lines.map(ontologyDisplayText).join("\n"), 0, 0).render(safeWidth);
    this.relationHeight = relations.length;
    this.offset = Math.min(this.offset, Math.max(0, relations.length - this.pageSize));
    return [header, ...nodeLines, "", ...relations.slice(this.offset, this.offset + this.pageSize),
      `Relations ${this.offset + 1}-${Math.min(relations.length, this.offset + this.pageSize)} of ${relations.length}`,
      "↑↓ select resource · PgUp/PgDn scroll relations · Esc close"].map(line => truncateToWidth(line, safeWidth));
  }

  invalidate(): void { this.list.invalidate(); }
}

export async function showOntology(ctx: ExtensionContext, graph: OntologyGraph, title: string): Promise<void> {
  if (ctx.mode !== "tui") throw new Error("Ontology graph browsing requires interactive TUI mode");
  await ctx.ui.custom<void>((tui, theme, _keybindings, done) => new OntologyBrowser(graph, title, {
    selectedPrefix: text => theme.fg("accent", text), selectedText: text => theme.fg("accent", text),
    description: text => theme.fg("muted", text), scrollInfo: text => theme.fg("dim", text),
    noMatch: text => theme.fg("warning", text),
  }, () => tui.terminal.rows, () => tui.requestRender(), () => done()));
}
