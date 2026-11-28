import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
await _approveRules(drafts);
const first = await drafts.replace(0, "People", "Synthetic test data", turtle);
const draftSource = () => { const draft = drafts.current(); return draft && { kind: "draft" as const, ...draft }; };
const preview = new OntologyPreview(draftSource, async () => {}, error => { throw error; });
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
  const next = await drafts.replace(first.revision, "Revised", "Synthetic test update", turtle.replace("爱丽丝", "Alice"));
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
  await _approveRules(drafts);
  await drafts.replace(0, "People", "Synthetic test data", turtle);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(preview.show(abort.signal));
  let failedUrl = "";
  const launchError = new Error("Browser launcher failed");
  const failure = new OntologyPreview(draftSource, async value => { failedUrl = value; throw launchError; }, error => { throw error; });
  await assert.rejects(failure.show(), error => error === launchError);
  await assert.rejects(fetch(failedUrl + "graph"));
  let release!: () => void;
  const delayed = new OntologyPreview(draftSource, async value => { failedUrl = value; await new Promise<void>(resolve => { release = resolve; }); }, error => { throw error; });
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
    const ruleContext = events.get("context")({ messages: [] });
    const ruleRevision = ruleContext ? JSON.parse(ruleContext.messages[0].content).current_constraints.revision : 0;
    await _approveToolRules(tool, ctx, ruleRevision);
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
  await _approveToolRules(tool, ctx);
  const active = await execute({ action: "draft", revision: 0, title: "People", context: "Synthetic test data", turtle });
  await execute({ action: "show", revision: active.details.revision });
  const closed = await fetch(launched + "close", { method: "POST" });
  assert.equal(closed.status, 200);
  await closed.text();
  await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(fetch(launched + "graph"));
  assert.ok(events.get("context")({ messages: [] }).messages.length, "closing a preview preserves the current ontology draft");
  await events.get("session_shutdown")({}, ctx);

  // Required: menu and slash preview select saved files without a draft, agent requests, approval or publication.
  // Production: full extension commands, shared path resolver, strict storage reader and actual HTTP service.
  // Detect draft-dependent preview, wrong configured source, cancellation side effects or stale file data.
  const commands = new Map<string, any>();
  let selection: string | undefined = "Preview ontology";
  let fileChoice: string | undefined = "people.ttl";
  let launchCode = 0;
  launched = "";
  (await import("../extensions/index.ts")).default({
    ...pi,
    registerCommand(name: string, command: any) { commands.set(name, command); },
    sendUserMessage() { throw new Error("Preview must not request an agent turn"); },
    async exec(_command: string, args: string[]) {
      launched = args[0];
      return { code: launchCode, killed: false, stdout: "", stderr: "Launcher failed" };
    },
  } as unknown as ExtensionAPI);
  ctx.ui.select = async (title: string, choices: string[]) => title.startsWith("Saved ontologies\n")
    ? fileChoice === undefined ? undefined : choices.find(choice => choice.endsWith(fileChoice!))
    : selection;
  const menu = () => commands.get("pi-session-memory").handler("", ctx);
  const previewCommand = (args = "") => commands.get("preview-ontology").handler(args, ctx);
  const build = (args: Record<string, unknown>) => tools.get("build_ontology").execute("menu", args, undefined, undefined, ctx);
  const configRoot = join(home, ".pi", "agent", "pi-session-memory");
  mkdirSync(configRoot, { recursive: true });
  const configPath = join(configRoot, "config.json");
  writeFileSync(configPath, JSON.stringify({ recallLimit: 5 }));
  const defaultDirectory = join(configRoot, "knowledge", "ontologies");
  await assert.rejects(menu(), error => String(error).includes(defaultDirectory));
  assert.equal(launched, "");
  assert.equal(existsSync(defaultDirectory), false, "empty-library preview never creates storage");
  const directory = join(home, "ttl-library");
  mkdirSync(directory);
  const filePath = join(directory, "people.ttl");
  const savedTurtle = turtle.replace("爱丽丝", "Saved Alice");
  writeFileSync(filePath, savedTurtle);
  writeFileSync(join(directory, "teams.ttl"), "<https://example.org/Team> <https://example.org/contains> <https://example.org/Project> .");
  const knowledgeRoot = join(home, "existing-knowledge");
  mkdirSync(join(knowledgeRoot, "ontologies"), { recursive: true });
  const oldFile = join(knowledgeRoot, "ontologies", "people.ttl");
  writeFileSync(oldFile, turtle);
  writeFileSync(configPath, JSON.stringify({ recallLimit: 5, knowledgePath: knowledgeRoot, ontologyPath: directory }));
  const configurationBytes = readFileSync(configPath, "utf8");
  selection = undefined;
  await menu();
  selection = "Preview ontology"; fileChoice = undefined;
  await menu();
  assert.equal(launched, "", "cancelling either selector prevents browser launch");
  fileChoice = "people.ttl";
  await menu();
  const fileUrl = launched;
  const initialGraph = await (await fetch(fileUrl + "graph")).json();
  assert.equal(initialGraph.source.kind, "file");
  assert.equal(initialGraph.source.path, filePath);
  assert.ok(initialGraph.nodes.some((node: any) => node.label === "Saved Alice"));
  assert.equal(events.get("context")({ messages: [] }), undefined, "reading a file creates no in-memory draft");
  await assert.rejects(build({ action: "show", revision: 1 }));
  await assert.rejects(previewCommand("unexpected"));
  fileChoice = "teams.ttl";
  await previewCommand();
  assert.ok((await (await fetch(launched + "graph")).json()).nodes.some((node: any) => node.term.includes("Project")));
  fileChoice = "people.ttl";
  await previewCommand();
  await _approveToolRules(tools.get("build_ontology"), ctx);
  const menuDraft = await build({ action: "draft", revision: 0, title: "Draft people", context: "Synthetic test data", turtle });
  await build({ action: "show", revision: menuDraft.details.revision });
  const draftUrl = launched;
  assert.notEqual(draftUrl, fileUrl, "saved and draft previews use independent sources");
  const updated = await build({ action: "draft", revision: menuDraft.details.revision, title: "Updated draft", context: "Synthetic test data",
    turtle: turtle + "\nex:Carol ex:knows ex:Alice ." });
  assert.ok((await (await fetch(draftUrl + "graph")).json()).nodes.some((node: any) => node.term === "ex:Carol"));
  assert.equal((await (await fetch(fileUrl + "graph")).json()).nodes.some((node: any) => node.term === "ex:Carol"), false);
  // Required: refresh re-reads the file and propagates parsing, deletion and symlink failures.
  // Production: saved source provider + OntologyPreview HTTP handler. Detect cached RDF or unsafe file replacement.
  writeFileSync(filePath, savedTurtle + "\nex:External ex:knows ex:Alice .");
  assert.ok((await (await fetch(fileUrl + "graph")).json()).nodes.some((node: any) => node.term === "ex:External"));
  writeFileSync(filePath, "broken Turtle");
  assert.equal((await fetch(fileUrl + "graph")).status, 500);
  await assert.rejects(previewCommand());
  rmSync(filePath);
  assert.equal((await fetch(fileUrl + "graph")).status, 500);
  symlinkSync(oldFile, filePath);
  assert.equal((await fetch(fileUrl + "graph")).status, 500);
  rmSync(filePath); writeFileSync(filePath, savedTurtle);
  await build({ action: "discard", revision: updated.details.revision });
  await assert.rejects(fetch(draftUrl + "graph"));
  assert.equal((await fetch(fileUrl + "graph")).status, 200, "discarding a draft preserves saved-file preview");
  assert.equal(readFileSync(filePath, "utf8"), savedTurtle);
  assert.equal(readFileSync(oldFile, "utf8"), turtle);
  assert.equal(readFileSync(configPath, "utf8"), configurationBytes);
  assert.deepEqual(readdirSync(directory).sort(), ["people.ttl", "teams.ttl"], "preview publishes no files");
  assert.equal(approvals, 0); assert.equal(widgets.size, 0);

  // Required: approval uses the configured TTL destination; launcher failure and session changes revoke the affected views.
  // Production: registered save, command and lifecycle handlers. Detect split path settings or orphaned preview services.
  const toSave = await build({ action: "draft", revision: 0, title: "Approved draft", context: "Synthetic test data", turtle });
  const approvedPath = join(directory, "approved-draft.ttl");
  ctx.ui.confirm = async (_title: string, message: string) => { assert.ok(message.includes(approvedPath)); return true; };
  const published = await build({ action: "save", revision: toSave.details.revision, filename: "approved-draft.ttl" });
  assert.equal(published.details.path, approvedPath);
  assert.equal(readFileSync(approvedPath, "utf8"), turtle);
  await build({ action: "show", revision: toSave.details.revision });
  const savedDraftUrl = launched;
  launchCode = 1;
  await assert.rejects(menu());
  await assert.rejects(fetch(fileUrl + "graph"));
  assert.equal((await fetch(savedDraftUrl + "graph")).status, 200, "file launcher failure preserves independent draft preview");
  launchCode = 0;
  await previewCommand();
  const reopenedFileUrl = launched;
  await events.get("session_tree")({}, ctx);
  await assert.rejects(fetch(reopenedFileUrl + "graph"));
  await assert.rejects(fetch(savedDraftUrl + "graph"));
  await events.get("session_shutdown")({}, ctx);
  console.log("ontology browser behavior tests passed: saved-file selection, configured storage, draft separation, read-only refresh, errors and lifecycle revocation");
} finally { await preview.close(); rmSync(home, { recursive: true, force: true }); }

// Prepare separately approved, unconstrained data. Preview calls themselves request no approvals.
async function _approveRules(drafts: OntologyDrafts): Promise<void> {
  const proposal = await drafts.proposeConstraints(drafts.currentConstraints()?.revision ?? 0, "Synthetic fixture: no user constraints.");
  await drafts.reviewConstraints(proposal.revision, async () => true);
}
async function _approveToolRules(tool: any, ctx: any, revision = 0): Promise<void> {
  const rules = await tool.execute("rules", { action: "constraints", revision, summary: "Synthetic fixture: no user constraints." }, undefined, undefined, ctx);
  const approvalContext = { ...ctx, ui: { ...ctx.ui, async confirm() { return true; } } };
  await tool.execute("review", { action: "review", revision: rules.details.revision }, undefined, undefined, approvalContext);
}
