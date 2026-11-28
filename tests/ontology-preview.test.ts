import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { OntologyDrafts } from "../src/ontology/ontology-drafts.ts";
import { parseOntology } from "../src/ontology/ontology-graph.ts";
import { OntologyPreview } from "../src/ontology/ontology-preview.ts";
import { projectOntology } from "../src/ontology/ontology-projection.ts";
import { graphView } from "../src/ontology/browser/state.js";
import { registerOntologyTools } from "../src/ontology/ontology-tools.ts";

const turtle = `@prefix ex: <https://example.org/people#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix dc: <http://purl.org/dc/terms/> .
ex:Alice a ex:Person; rdfs:label "爱丽丝"; rdfs:comment "<script>window.injected=true</script>";
  dc:source <https://example.org/source>; ex:parent ex:Bob, ex:Alice; ex:knows ex:Bob; ex:note [ex:text "Note"] .
ex:Bob ex:parent ex:Alice; rdfs:label "Robert" .
ex:parent a rdf:Property; rdfs:domain ex:Person; rdfs:range ex:Person .
ex:member a rdf:Property; rdfs:domain ex:Team; rdfs:range ex:Person .
ex:Person a rdfs:Class . ex:Team a rdfs:Class . ex:Unused a rdfs:Class .
ex:Alice ex:propertyRef ex:parent .
`;
const home = mkdtempSync(join(tmpdir(), "pi-ontology-browser-"));
process.env.HOME = home; process.env.USERPROFILE = home;
const drafts = new OntologyDrafts();
const first = drafts.replace(0, "People", "Synthetic test data", turtle);
const preview = new OntologyPreview(() => drafts.current(), async () => {}, error => { throw error; });
try {
  // Required: keep RDF direction, cycles and parallel arrows; move metadata into details and identify synthetic definitions.
  // Production: projectOntology. Detect metadata clutter, missing endpoints, reversed facts or definitions presented as facts.
  const projection = projectOntology(parseOntology(turtle));
  const alice = projection.nodes.find(node => node.label === "爱丽丝")!;
  const bob = projection.nodes.find(node => node.term === "ex:Bob")!;
  assert.ok(alice.attributes.some(item => item.value.includes("<script>") && item.metadata));
  assert.ok(alice.attributes.some(item => item.value.includes("https://example.org/source")));
  assert.equal(projection.nodes.some(node => node.term.includes("https://example.org/source")), false);
  assert.ok(projection.edges.some(edge => edge.source === alice.id && edge.target === alice.id));
  assert.equal(projection.edges.filter(edge => edge.source === alice.id && edge.target === bob.id).length, 2);
  assert.ok(projection.edges.some(edge => edge.source === bob.id && edge.target === alice.id));
  assert.ok(projection.nodes.some(node => node.kind === "blank"));
  assert.ok(projection.edges.every(edge => projection.nodes.some(node => node.id === edge.source) && projection.nodes.some(node => node.id === edge.target)));
  const definition = projection.edges.find(edge => edge.predicate === "ex:member")!;
  assert.equal(definition.kind, "definition");
  assert.equal(definition.evidence.length, 2);
  assert.deepEqual(definition.evidence.map(item => item.predicate), ["rdfs:domain", "rdfs:range"]);
  assert.equal(projection.edges.some(edge => edge.predicate === "ex:parent" && edge.kind === "definition"), false);

  // Required: search/focus include adjacent resources; display toggles change the view while preserving RDF data.
  // Production: browser graphView. Detect missing neighbors, leaked schema arrows or mutation of the source model.
  const original = structuredClone(projection);
  const filtered = graphView(projection, { query: "Robert", definitions: false });
  assert.deepEqual(new Set(filtered.nodes.map(node => node.id)), new Set([alice.id, bob.id]));
  assert.equal(filtered.edges.length, 4);
  assert.equal(graphView(projection, { query: "absent" }).nodes.length, 0);
  assert.ok(graphView(projection, { focus: alice.id }).nodes.some(node => node.id === bob.id));
  assert.equal(graphView(projection, { definitions: false }).edges.some(edge => edge.kind === "definition"), false);
  assert.equal(graphView(projection).nodes.some(node => node.term === "ex:Unused"), false);
  assert.ok(graphView(projection, { isolated: true }).nodes.some(node => node.term === "ex:Unused"));
  assert.deepEqual(projection, original);

  // Required: loopback/token/origin protection, read-only live draft data, no ontology writes, and explicit close revocation.
  // Production: OntologyPreview HTTP service + real OntologyDrafts. Detect access from wrong origins, stale data or retained access.
  const url = await preview.show();
  assert.equal(new URL(url).hostname, "127.0.0.1");
  assert.equal((await fetch(new URL("/graph", url))).status, 404);
  assert.equal((await fetch(url + "graph", { headers: { Origin: "https://example.org" } })).status, 403);
  const wrongHost = await new Promise<number>(resolve => {
    const call = request(url + "graph", { headers: { Host: "attacker.example" } }, response => { response.resume(); resolve(response.statusCode!); }); call.end();
  });
  assert.equal(wrongHost, 403);
  assert.equal((await fetch(url + "graph", { method: "POST" })).status, 405);
  assert.equal((await fetch(url + "../ontology-drafts.ts")).status, 404);
  const response = await fetch(url + "graph");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const initial = await response.json();
  assert.equal(initial.revision, first.revision);
  const repeated = await (await fetch(url + "graph")).json();
  assert.deepEqual(initial.nodes.filter((node: { kind: string }) => node.kind === "blank").map((node: { id: string }) => node.id), repeated.nodes.filter((node: { kind: string }) => node.kind === "blank").map((node: { id: string }) => node.id), "refresh preserves anonymous-node selection identities");
  const next = drafts.replace(first.revision, "Revised", "Synthetic test update", turtle.replace("爱丽丝", "Alice"));
  const live = await (await fetch(url + "graph")).json();
  assert.equal(live.revision, next.revision);
  assert.ok(live.nodes.some((node: { label: string }) => node.label === "Alice"));
  assert.equal(drafts.current()!.savedPath, undefined);
  assert.equal(existsSync(join(home, ".pi")), false);
  drafts.reset();
  assert.equal((await fetch(url + "graph")).status, 410);
  await preview.close();
  await assert.rejects(fetch(url + "graph"));

  // Required: aborted or failed browser opening prevents a published preview; closing during launch propagates failure.
  // Production: OntologyPreview.show/close. Mock only the external browser launcher; detect orphaned service access.
  drafts.replace(0, "People", "Synthetic test data", turtle);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(preview.show(abort.signal));
  let failedUrl = "";
  const launchError = new Error("Browser launcher failed");
  const failure = new OntologyPreview(() => drafts.current(), async value => { failedUrl = value; throw launchError; }, error => { throw error; });
  await assert.rejects(failure.show(), error => error === launchError);
  await assert.rejects(fetch(failedUrl + "graph"));
  let release!: () => void;
  const delayed = new OntologyPreview(() => drafts.current(), async value => { failedUrl = value; await new Promise<void>(resolve => { release = resolve; }); }, error => { throw error; });
  const pending = delayed.show();
  while (!release) await new Promise(resolve => setTimeout(resolve, 1));
  await delayed.close(); release();
  await assert.rejects(pending);
  await assert.rejects(fetch(failedUrl + "graph"));

  // Required: show keeps the revision/Turtle unchanged; discard and session lifecycle revoke preview access.
  // Production: registered tool handlers + actual HTTP service. Mock only Pi registration, native UI and OS launcher boundaries.
  const tools = new Map<string, any>(); const events = new Map<string, any>();
  let launched = ""; let approvals = 0;
  const pi = { on(name: string, handler: any) { events.set(name, handler); }, registerTool(tool: any) { tools.set(tool.name, tool); },
    registerCommand() {}, async exec(_command: string, args: string[]) { launched = args[0]; return { code: 0, killed: false, stdout: "", stderr: "" }; } } as unknown as ExtensionAPI;
  registerOntologyTools(pi, tool => pi.registerTool(tool));
  // Required: browser previews use transient tool results without creating persistent widget state.
  // Production: registered show handler. Detect a status widget being reintroduced when opening a graph.
  const widgets = new Map<string, unknown>();
  const ctx: any = { mode: "tui", hasUI: true, ui: {
    setWidget(key: string, widget: unknown) { if (widget === undefined) widgets.delete(key); else widgets.set(key, widget); },
    notify(error: unknown) { throw error; }, async confirm() { approvals++; return false; } } };
  const tool = tools.get("build_ontology");
  const execute = (args: Record<string, unknown>) => tool.execute("test", args, undefined, undefined, ctx);
  for (const action of ["discard", "session_start", "session_tree", "session_shutdown"]) {
    const built = await execute({ action: "draft", revision: 0, title: "People", context: "Synthetic test data", turtle });
    const shown = await execute({ action: "show", revision: built.details.revision });
    assert.equal(shown.details.previewUrl, launched);
    assert.equal(widgets.size, 0);
    const injected = events.get("context")({ messages: [] }).messages[0];
    const current = JSON.parse(injected.content);
    assert.equal(current.revision, built.details.revision); assert.equal(current.turtle, turtle);
    assert.equal(approvals, 0); assert.equal(existsSync(join(home, ".pi")), false);
    if (action === "discard") await execute({ action, revision: built.details.revision });
    else await events.get(action)({}, ctx);
    await assert.rejects(fetch(launched + "graph"));
  }
  const active = await execute({ action: "draft", revision: 0, title: "People", context: "Synthetic test data", turtle });
  await execute({ action: "show", revision: active.details.revision });
  const closed = await fetch(launched + "close", { method: "POST" });
  assert.equal(closed.status, 200);
  await closed.text();
  await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(fetch(launched + "graph"));
  assert.ok(events.get("context")({ messages: [] }).messages.length, "closing a preview preserves the current ontology draft");
  await events.get("session_shutdown")({}, ctx);

  // Required: menu and slash preview open the current draft without agent requests, approval or publication.
  // Production: full extension command dispatch + draft handlers + actual preview HTTP service.
  // Detect broken menu wiring, stale graphs, side effects, or swallowed missing-draft/launcher errors.
  const commands = new Map<string, any>();
  let selection: string | undefined = "Preview ontology";
  let launchCode = 0;
  launched = "";
  (await import("../extensions/index.ts")).default({
    ...pi,
    on() {},
    registerCommand(name: string, command: any) { commands.set(name, command); },
    sendUserMessage() { throw new Error("Preview must not request an agent turn"); },
    async exec(_command: string, args: string[]) {
      launched = args[0];
      return { code: launchCode, killed: false, stdout: "", stderr: "Launcher failed" };
    },
  } as unknown as ExtensionAPI);
  ctx.ui.select = async () => selection;
  const menu = () => commands.get("pi-session-memory").handler("", ctx);
  const previewCommand = (args = "") => commands.get("preview-ontology").handler(args, ctx);
  const build = (args: Record<string, unknown>) => tools.get("build_ontology").execute("menu", args, undefined, undefined, ctx);
  await assert.rejects(menu());
  assert.equal(launched, "", "a missing draft must prevent browser launch");
  const menuDraft = await build({ action: "draft", revision: 0, title: "People", context: "Synthetic test data", turtle });
  selection = undefined;
  await menu();
  assert.equal(launched, "", "cancelling the menu must prevent browser launch");
  selection = "Preview ontology";
  await menu();
  const initialGraph = await (await fetch(launched + "graph")).json();
  assert.equal(initialGraph.revision, menuDraft.details.revision);
  assert.equal(initialGraph.title, "People");
  const updated = await build({ action: "draft", revision: menuDraft.details.revision, title: "Updated people", context: "Synthetic test data",
    turtle: turtle + "\nex:Carol ex:knows ex:Alice ." });
  await previewCommand();
  const currentGraph = await (await fetch(launched + "graph")).json();
  assert.equal(currentGraph.revision, updated.details.revision);
  assert.equal(currentGraph.title, "Updated people");
  assert.ok(currentGraph.nodes.some((node: any) => node.term === "ex:Carol"), "the preview must read the current RDF graph");
  await assert.rejects(previewCommand("unexpected"));
  assert.equal(approvals, 0);
  assert.equal(widgets.size, 0);
  assert.equal(existsSync(join(home, ".pi")), false);
  const currentUrl = launched;
  launchCode = 1;
  await assert.rejects(menu());
  await assert.rejects(fetch(currentUrl + "graph"));
  console.log("ontology browser behavior tests passed: RDF projection, read-only menu/command previews, cancellation, launcher errors and lifecycle revocation");
} finally { await preview.close(); rmSync(home, { recursive: true, force: true }); }
