import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseOntology } from "../../src/ontology/engine/ontology-graph.ts";
import { projectOntology } from "../../src/ontology/visualization/ontology-projection.ts";
import { graphView } from "../../src/ontology/browser/state.js";
import { registerOntologyTools } from "../../src/ontology/ontology-tools.ts";

const home = mkdtempSync(join(tmpdir(), "pi-ontology-preview-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
const directory = join(home, "ttl-library");
const knowledgeRoot = join(home, "knowledge");
const filePath = join(directory, "people.ttl");
const shapesPath = join(directory, "people-shapes.ttl");
const turtle = `@prefix ex: <https://example.org/people#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix dc: <http://purl.org/dc/terms/> .
ex:Alice a ex:Person; rdfs:label "Alice"; rdfs:comment "Synthetic test data";
  dc:source <https://example.org/source>; ex:parent ex:Bob, ex:Alice; ex:knows ex:Bob; ex:note [ex:text "Note"] .
ex:Bob ex:parent ex:Alice; rdfs:label "Bob" .
ex:parent a rdf:Property; rdfs:domain ex:Person; rdfs:range ex:Person .
ex:member a rdf:Property; rdfs:domain ex:Team; rdfs:range ex:Person .
ex:Person a rdfs:Class . ex:Team a rdfs:Class . ex:Unused a rdfs:Class .
ex:Alice ex:propertyRef ex:parent .
`;
const shapes = `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/people#> .
ex:PeopleShape a sh:NodeShape; sh:targetNode ex:Alice; sh:property [ sh:path ex:parent; sh:minCount 1 ] .
`;

try {
  const projection = projectOntology(parseOntology(turtle));
  const alice = projection.nodes.find(node => node.label === "Alice")!;
  const bob = projection.nodes.find(node => node.term === "ex:Bob")!;
  assert.ok(alice.attributes.some(item => item.value.includes("https://example.org/source")));
  assert.equal(projection.nodes.some(node => node.term.includes("https://example.org/source")), false);
  assert.ok(projection.edges.some(edge => edge.source === alice.id && edge.target === alice.id));
  assert.equal(projection.edges.filter(edge => edge.source === alice.id && edge.target === bob.id).length, 2);
  assert.ok(graphView(projection, { focus: alice.id }).nodes.some(node => node.id === bob.id));
  assert.equal(graphView(projection, { query: "missing" }).nodes.length, 0);
  assert.equal(graphView(projection, { definitions: false }).edges.some(edge => edge.kind === "definition"), false);

  mkdirSync(configRoot, { recursive: true });
  mkdirSync(directory, { recursive: true });
  mkdirSync(join(knowledgeRoot, "ontologies"), { recursive: true });
  writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 5, knowledgePath: knowledgeRoot, ontologyPath: directory }));
  writeFileSync(filePath, turtle);
  writeFileSync(shapesPath, shapes);
  writeFileSync(join(directory, "teams.ttl"), "<https://example.org/Team> <https://example.org/contains> <https://example.org/Project> .");
  writeFileSync(join(knowledgeRoot, "ontologies", "people.ttl"), turtle);

  const tools = new Map<string, any>();
  const commands = new Map<string, any>();
  const events = new Map<string, (...args: any[]) => any>();
  let launched = "";
  let fileChoice: string | undefined = "people.ttl";
  const pi = {
    on(name: string, handler: (...args: any[]) => any) { events.set(name, handler); },
    registerTool(tool: any) { tools.set(tool.name, tool); },
    registerCommand(name: string, command: any) { commands.set(name, command); },
    async exec(_command: string, args: string[]) {
      launched = args[0]!;
      return { code: 0, killed: false, stdout: "", stderr: "" };
    },
  } as unknown as ExtensionAPI;
  const ctx: any = {
    mode: "tui", hasUI: true,
    ui: {
      setWidget() {},
      notify() {},
      async select(_title: string, choices: string[]) {
        return fileChoice === undefined ? undefined : choices.find(choice => choice.endsWith(fileChoice!));
      },
    },
  };
  registerOntologyTools(pi, tool => pi.registerTool(tool));
  await events.get("session_start")!({}, ctx);

  const validator = tools.get("validate_ontology");
  const valid = await validator.execute("validate", { files: [{ path: filePath, shapes: shapesPath }] }, undefined, undefined, ctx);
  assert.equal(valid.details.valid, true);
  const validPayload = JSON.parse(valid.content[0].text);
  assert.equal(validPayload.results[0].validation.targeted_nodes, 1);
  assert.equal(readFileSync(filePath, "utf8"), turtle, "validation does not edit source files");
  const malformed = join(home, "unrestricted-location.ttl");
  writeFileSync(malformed, "invalid Turtle");
  const invalid = await validator.execute("validate", { files: [{ path: malformed, shapes: null }] }, undefined, undefined, ctx);
  assert.equal(invalid.details.valid, false);
  const invalidPayload = JSON.parse(invalid.content[0].text);
  assert.ok(invalidPayload.results[0].error);
  assert.ok(invalid.content[0].text.length > 0, "the main Agent receives validation diagnostics");

  const preview = commands.get("preview-ontology");
  assert.ok(preview);
  await assert.rejects(preview.handler("unexpected", ctx));
  fileChoice = undefined;
  await preview.handler("", ctx);
  assert.equal(launched, "", "cancelling selection does not open a browser");
  fileChoice = "people.ttl";
  await preview.handler("", ctx);
  const url = launched;
  const initial = await (await fetch(`${url}graph`)).json();
  assert.equal(initial.source.kind, "file");
  assert.equal(initial.source.path, filePath);
  assert.ok(initial.nodes.some((node: any) => node.label === "Alice"));
  assert.equal((await fetch(`${url}graph`, { method: "POST" })).status, 405);
  assert.equal((await fetch(`${url}graph`, { headers: { Origin: "https://example.org" } })).status, 403);

  const updated = `${turtle}\n<https://example.org/External> <https://example.org/knows> <https://example.org/people#Alice> .`;
  writeFileSync(filePath, updated);
  const refreshed = await (await fetch(`${url}graph`)).json();
  assert.equal(refreshed.totalTriples, initial.totalTriples + 1, "preview refreshes from the current file");
  writeFileSync(filePath, "invalid Turtle");
  const malformedResponse = await fetch(`${url}graph`);
  assert.equal(malformedResponse.status, 500);
  assert.ok((await malformedResponse.json()).error);
  writeFileSync(filePath, turtle);
  rmSync(filePath);
  assert.equal((await fetch(`${url}graph`)).status, 500);
  symlinkSync(join(directory, "teams.ttl"), filePath);
  assert.equal((await fetch(`${url}graph`)).status, 500);
  rmSync(filePath);

  writeFileSync(filePath, turtle);
  await events.get("session_tree")!({}, ctx);
  await assert.rejects(fetch(`${url}graph`));
  assert.equal(readFileSync(join(knowledgeRoot, "ontologies", "people.ttl"), "utf8"), turtle);
  assert.deepEqual(readdirSync(directory).sort(), ["people-shapes.ttl", "people.ttl", "teams.ttl"], "preview and validation do not publish ontology files");
  await events.get("session_shutdown")!({}, ctx);
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log("ontology preview behavior tests passed: saved-file preview, refresh, validation errors and lifecycle revocation");
