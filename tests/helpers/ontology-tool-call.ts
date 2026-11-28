import { ONTOLOGY_BUILD_TOOLS } from "../../src/ontology/ontology-names.ts";

/** Fixture dispatcher: invoke the real operation-specific tool with its exact public arguments. */
export async function callOntologyBuild(tools: Map<string, any>, id: string, request: Record<string, unknown>, ctx: any): Promise<any> {
  const { action, ...args } = request;
  const name = ONTOLOGY_BUILD_TOOLS[action as keyof typeof ONTOLOGY_BUILD_TOOLS];
  if (action === "constraints" && !("shapes" in args)) args.shapes = null;
  const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
  const { validateToolArguments } = await import(aiPath);
  const tool = tools.get(name);
  const validated = validateToolArguments(tool, { id, name, arguments: args, type: "toolCall" });
  return tool.execute(id, validated, undefined, undefined, ctx);
}
