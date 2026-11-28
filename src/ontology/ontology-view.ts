import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import type { OntologyDraft } from "./ontology-drafts.ts";

/** Treat RDF text as data, including control characters and terminal escape sequences. */
export function ontologyDisplayText(value: string): string {
  return stripTerminalSequences(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

export function updateOntologyWidget(ctx: ExtensionContext, draft?: OntologyDraft, previewUrl?: string): void {
  if (ctx.mode !== "tui") return;
  if (!draft) { ctx.ui.setWidget("ontology-draft", undefined); return; }
  const lines = [
    `${draft.savedPath ? "Saved" : "Unsaved"} ontology: ${draft.title} · revision ${draft.revision} · ${draft.graph.quads.length} triples`,
    ...(previewUrl ? [previewUrl] : []),
    "/search-ontology <question> to ask · request a browser graph, changes or saving",
  ].map(ontologyDisplayText);
  ctx.ui.setWidget("ontology-draft", () => ({
    render: width => lines.map(line => truncateToWidth(line, Math.max(1, width))),
    invalidate() {},
  }));
}
