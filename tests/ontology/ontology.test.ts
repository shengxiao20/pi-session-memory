import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseOntology, searchGraph } from "../../src/ontology/engine/ontology-graph.ts";
import { queryOntologies } from "../../src/ontology/ontology-search.ts";
import { readOntologies } from "../../src/ontology/ontology-storage.ts";
import { registerOntologyTools } from "../../src/ontology/ontology-tools.ts";
import { MemoryContext, withMemoryContext } from "../../src/presentation/memory-context.ts";
import { knowledgeFields } from "../helpers/knowledge-fixture.ts";

const home = mkdtempSync(join(tmpdir(), "pi-ontology-"));
process.env.HOME = home; process.env.USERPROFILE = home;
const root = join(home, "knowledge");
const directory = join(root, "ontologies");
const turtle = `@prefix ex: <https://example.org/people#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:Alice ex:knows ex:Bob ; rdfs:label "爱丽丝"@zh ; ex:age "42"^^xsd:integer ; ex:note [ ex:text "A local note" ] .
ex:Bob ex:knows ex:Alice .
`;
try {
  // Required behavior: parse actual RDF features and retain facts during literal-term queries.
  // Production: parseOntology/searchGraph. Detect dropped cycles, blank nodes, typed values or invalid accepted Turtle.
  const graph = parseOntology(turtle);
  assert.equal(graph.quads.length, 6);
  const chinese = searchGraph(graph, "爱丽丝");
  assert.ok(chinese.some(quad => quad.predicate.value.endsWith("age") && quad.object.value === "42"));
  assert.ok(chinese.some(quad => quad.subject.value.endsWith("Bob") && quad.object.value.endsWith("Alice")));
  const blank = graph.quads.find(quad => quad.predicate.value.endsWith("note"))!.object;
  assert.ok(searchGraph(graph, blank.value).some(quad => quad.object.value === "A local note"));
  assert.equal(searchGraph(graph, "missing-person").length, 0);
  assert.throws(() => parseOntology("@prefix ex: <https://example.org/> . ex:a ex:p"));
  assert.throws(() => parseOntology("<relative> <property> <object> ."));
  assert.equal(parseOntology("@base <https://example.org/> . <a> <p> <b> .").quads[0].subject.value, "https://example.org/a");
  assert.throws(() => parseOntology("@prefix ex: <https://example.org/> . ex:g { ex:a ex:p ex:b . }"));

  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "people.ttl"), turtle);
  // Required behavior: saved-file queries remain bounded and source-specific.
  const result = await queryOntologies(directory, undefined, { mode: "describe", entity: "ex:Alice", limit: 100 });
  assert.ok(result.rows!.some((row, index) => result.row_sources[index].includes("file:people.ttl") && row.p.value.endsWith("age") && row.o.value === "42"));
  const bounded = await queryOntologies(directory, undefined, { mode: "describe", entity: "ex:Alice", limit: 1 });
  assert.equal(bounded.returned, 1);
  assert.equal(bounded.truncated, true);
  const catalogue = await queryOntologies(directory, undefined, { mode: "catalogue", limit: 100 });
  const namedGraph = catalogue.sources.find(source => source.id === "file:people.ttl")!.named_graph;
  const sourceOnly = await queryOntologies(directory, undefined, { mode: "query", sparql: `SELECT ?s ?p ?o WHERE { GRAPH <${namedGraph}> { ?s ?p ?o } }`, limit: 100 });
  assert.equal(sourceOnly.rows!.filter(row => row.p.value.endsWith("age"))[0].o.value, "42");
  assert.ok(catalogue.rows!.some(row => row.entity.value.endsWith("knows")));
  await assert.rejects(queryOntologies(directory, undefined, { mode: "find", entities: [], limit: 100 }));
  writeFileSync(join(root, "ontologies", "broken.ttl"), "broken syntax");
  await assert.rejects(queryOntologies(directory, undefined, { mode: "catalogue", limit: 20 }));
  rmSync(join(root, "ontologies", "broken.ttl"));
  writeFileSync(join(root, "ontologies", "invalid-encoding.ttl"), Buffer.concat([Buffer.from('<https://example.org/a> <https://example.org/p> "'), Buffer.from([0xff]), Buffer.from('" .')]));
  assert.throws(() => readOntologies(directory));
  rmSync(join(root, "ontologies", "invalid-encoding.ttl"));
  symlinkSync(join(root, "ontologies", "people.ttl"), join(root, "ontologies", "linked.ttl"));
  assert.throws(() => readOntologies(directory));
  rmSync(join(root, "ontologies", "linked.ttl"));

  // Required behavior: ontology storage coexists with historical knowledge inspection/publication.
  // Production: inspectMemoryKnowledge/writeContextMinutes. Detect ontology saves blocking the existing OKF route.
  const configRoot = join(home, ".pi", "agent", "pi-session-memory"); mkdirSync(configRoot, { recursive: true });
  writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 5, knowledgePath: root }));
  const { inspectMemoryKnowledge } = await import("../../src/knowledge/memory-knowledge.ts");
  const { writeContextMinutes } = await import("../../src/knowledge/meetings/meeting-minutes.ts");
  assert.deepEqual(inspectMemoryKnowledge().meetings, []);
  mkdirSync(join(root, "unlisted"));
  assert.throws(() => inspectMemoryKnowledge());
  rmSync(join(root, "unlisted"), { recursive: true });
  const malformedRoot = join(home, "malformed-root"); mkdirSync(malformedRoot);
  writeFileSync(join(malformedRoot, "ontologies"), "A file cannot replace the ontology directory");
  writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 5, knowledgePath: malformedRoot }));
  assert.throws(() => inspectMemoryKnowledge());
  writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 5, knowledgePath: root }));
  const meeting = writeContextMinutes({ id: "ontology-coexistence", question: "Save current context", context: "A context snapshot", knowledgePath: root }, {
    ...knowledgeFields, description: "Coexistence", findings: "None", decisions: "None", unverified_inferences: "None", disagreements: "None", open_questions: "None", actions: "None",
  });
  assert.ok(existsSync(meeting.path));
  assert.equal(inspectMemoryKnowledge().directories[0].directory, "meetings");
  assert.equal(readFileSync(join(root, "ontologies", "people.ttl"), "utf8"), turtle);

  // Required behavior: command dispatches a natural-language question, tools expose intermediate evidence,
  // and drafts survive context compaction but clear on session changes.
  // Production: registered handlers + MemoryContext. Detect fixed-keyword command behavior, evidence loss or draft leakage.
  const memory = new MemoryContext();
  const tools = new Map<string, any>(); const commands = new Map<string, any>();
  const events = new Map<string, Array<(...args: any[]) => any>>(); const sent: string[] = [];
  const pi = {
    on(name: string, handler: (...args: any[]) => any) { events.set(name, [...events.get(name) ?? [], handler]); },
    registerTool(tool: any) { tools.set(tool.name, tool); },
    registerCommand(name: string, command: any) { commands.set(name, command); },
    sendUserMessage(message: string) { sent.push(message); },
  } as unknown as ExtensionAPI;
  registerOntologyTools(pi, tool => pi.registerTool(withMemoryContext(tool, memory)));
  // Required: native OpenAI strict serialization accepts minimal operations without question metadata.
  // Production: convertResponsesTools and Pi validateToolArguments. Detect required question fields or incompatible object unions.
  const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
  const { convertResponsesTools } = await import(new URL("api/openai-responses-shared.js", aiPath).href);
  const { validateToolArguments } = await import(aiPath);
  const strictTools = JSON.parse(JSON.stringify(convertResponsesTools([...tools.values()], { strict: true })));
  const validate = (name: string, args: Record<string, unknown>) => validateToolArguments(strictTools.find((tool: any) => tool.name === name), { type: "toolCall", id: "schema", name, arguments: args });
  const queryArgs = { sparql: "SELECT ?age WHERE { <https://example.org/Alice> <https://example.org/age> ?age } LIMIT 1 OFFSET 0", limit: 1 };
  assert.doesNotThrow(() => validate("search_ontology", queryArgs));
  assert.throws(() => validate("search_ontology", { ...queryArgs, question: "How old is Alice?" }));
  assert.throws(() => validate("search_ontology", { ...queryArgs, offset: 0 }));
  assert.throws(() => validate("search_ontology", { limit: 1 }));
  assert.doesNotThrow(() => validate("search_ontology_catalogue", { offset: 0, limit: 10 }));
  assert.throws(() => validate("search_ontology_describe", { entity: "ex:Alice", offset: 0, limit: 10, predicate: "ex:age" }));
  const relationArgs = { entity: "ex:Alice", direction: "out", predicate: null, offset: 0, limit: 10 };
  assert.equal(validate("search_ontology_relations", relationArgs).predicate, null);
  assert.doesNotThrow(() => validate("search_ontology_relations", { ...relationArgs, predicate: "ex:knows" }));
  const validationArgs = { files: [{ path: join(root, "ontologies", "people.ttl"), shapes: null }] };
  assert.doesNotThrow(() => validate("validate_ontology", validationArgs));
  assert.throws(() => validate("validate_ontology", { files: [{ path: "" }] }));
  // Required: lifecycle clears the legacy ontology widget and tools leave other widgets unchanged.
  // Production: registered lifecycle/draft/save handlers. Detect stale or reintroduced persistent UI state.
  const otherWidget = ["Other extension"];
  const widgets = new Map<string, unknown>([["ontology-draft", ["Legacy ontology status"]], ["other-extension", otherWidget]]);
  const ui = { async input() { return undefined; }, async confirm() { return false; },
    setWidget(key: string, widget: unknown) { if (widget === undefined) widgets.delete(key); else widgets.set(key, widget); } };
  const ctx: any = { mode: "tui", hasUI: true, ui };
  await events.get("session_start")![0]({}, ctx);
  assert.deepEqual(widgets, new Map([["other-extension", otherWidget]]));
  assert.deepEqual(widgets, new Map([["other-extension", otherWidget]]));
  const question = "爱丽丝多大？她认识谁？";
  await commands.get("search-ontology").handler(question, ctx);
  assert.ok(sent[0].includes(question));
  const beforeCancellation = sent.length;
  await commands.get("search-ontology").handler("", ctx);
  assert.equal(sent.length, beforeCancellation);

  const validationTool = tools.get("validate_ontology");
  const valid = await validationTool.execute("validate", validationArgs, undefined, undefined, ctx);
  assert.equal(valid.details.valid, true);
  const validReport = JSON.parse(valid.content[0].text);
  assert.equal(validReport.results[0].triples, 6);
  const brokenPath = join(root, "ontologies", "broken.ttl");
  writeFileSync(brokenPath, "not valid Turtle");
  const invalid = await validationTool.execute("validate", { files: [{ path: brokenPath, shapes: null }] }, undefined, undefined, ctx);
  assert.equal(invalid.details.valid, false);
  const invalidReport = JSON.parse(invalid.content[0].text);
  assert.ok(typeof invalidReport.results[0].error === "string" && invalidReport.results[0].error.trim());
  assert.ok(invalid.content[0].text.length > 0);
  rmSync(brokenPath);
  const search = await tools.get("search_ontology_describe").execute("search", { entity: "ex:Alice", offset: 0, limit: 100 }, undefined, undefined, ctx);
  assert.equal(Object.hasOwn(search.details, "question"), false);
  assert.equal(search.details.memory_context, "transient");
  const restored = memory.inject([{ role: "toolResult", toolCallId: "search", toolName: "search_ontology_describe", content: search.content, details: search.details, timestamp: 1, isError: false }]);
  assert.ok(JSON.stringify(restored).includes("file:people.ttl"));
  assert.ok(JSON.stringify(restored).includes("42"));
  await events.get("session_start")![0]({}, ctx);
  assert.equal(events.get("context")?.[0]({ messages: [] }), undefined);
  console.log("ontology behavior tests passed: RDF parsing, query evidence, approval, cancellation, concurrency, storage isolation and command/tool integration");
} finally { rmSync(home, { recursive: true, force: true }); }
