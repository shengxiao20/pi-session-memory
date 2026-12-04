import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** Treat RDF text as data, including control characters and terminal escape sequences. */
export function ontologyDisplayText(value: string): string {
  return stripTerminalSequences(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

export function clearOntologyWidget(ctx: ExtensionContext): void {
  if (ctx.mode !== "tui") return;
  ctx.ui.setWidget("ontology-draft", undefined);
}
