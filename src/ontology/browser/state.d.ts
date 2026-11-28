import type { OntologyProjection } from "../ontology-projection.ts";
export interface GraphViewOptions { query?: string; definitions?: boolean; isolated?: boolean; focus?: string; }
export function graphView(model: OntologyProjection, options?: GraphViewOptions): Pick<OntologyProjection, "nodes" | "edges">;
