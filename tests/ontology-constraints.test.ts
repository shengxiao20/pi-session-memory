import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OntologyDrafts } from "../src/ontology/ontology-drafts.ts";
import { readOntology } from "../src/ontology/ontology-storage.ts";
import { parseConstraints } from "../src/ontology/ontology-constraints.ts";
import { runOntologyWorker } from "../src/ontology/ontology-worker.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { callOntologyBuild } from "./helpers/ontology-tool-call.ts";
import { registerOntologyTools } from "../src/ontology/ontology-tools.ts";

const directory = mkdtempSync(join(tmpdir(), "pi-shacl-"));
const oldHome = process.env.HOME;
const oldUserProfile = process.env.USERPROFILE;
process.env.HOME = directory; process.env.USERPROFILE = directory;
const shapes = `@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/> .
ex:BindingShape a sh:NodeShape ; sh:targetClass ex:Binding ; sh:property [ sh:path ex:bindingFor ; sh:minCount 1 ; sh:maxCount 1 ; sh:class ex:Instance ] .`;
const data = `@prefix ex: <https://example.org/> . ex:b a ex:Binding ; ex:bindingFor ex:i . ex:i a ex:Instance .`;
const invalid = `@prefix ex: <https://example.org/> . ex:b a ex:Binding .`;
try {
  // Required: user rules must be reviewed separately; nonconforming data remains editable and cannot be saved.
  // Production: OntologyDrafts + real SHACL worker. Detect unapproved rules, skipped validation or early publication.
  const drafts = new OntologyDrafts();
  await assert.rejects(drafts.replace(0, "Bindings", "User constraints", data));
  const proposal = await drafts.proposeConstraints(0, "Each binding has exactly one instance.", shapes);
  await assert.rejects(drafts.replace(0, "Bindings", "User constraints", data));
  const cancelled = await drafts.reviewConstraints(proposal.revision, async () => false);
  assert.equal(cancelled.approved, false);
  await drafts.reviewConstraints(proposal.revision, async rules => { rules.graph!.turtle = "changed snapshot"; return true; });
  const failed = await drafts.replace(0, "Bindings", "User constraints", invalid);
  assert.equal(failed.validation!.conforms, false);
  assert.equal(failed.validation!.targeted_nodes, 1);
  assert.ok(failed.validation!.results.some(issue => issue.constraint.value.endsWith("MinCountConstraintComponent")));
  assert.equal(drafts.current()!.graph.turtle, invalid);
  await assert.rejects(drafts.save(failed.revision, directory, "bindings.ttl", async () => assert.fail("Failed validation stops before save approval")));
  const corrected = await drafts.replace(failed.revision, "Bindings", "User constraints", data);
  assert.equal(corrected.validation!.conforms, true);
  assert.equal(corrected.validation!.targeted_nodes, 1);
  assert.equal((await drafts.save(corrected.revision, directory, "bindings.ttl", async () => false)).status, "cancelled");
  assert.deepEqual(readdirSync(directory), []);
  const published = await drafts.save(corrected.revision, directory, "bindings.ttl", async () => true);
  assert.equal(published.status, "saved");
  assert.equal(readFileSync(join(directory, "bindings.ttl"), "utf8"), data);
  assert.equal(readOntology(directory, "bindings.ttl").shapes!.turtle, shapes);

  // Required: changed rules invalidate approvals and data validation, including changes during approval.
  // Production: rule revision/state guards and exclusive bundle publication. Detect stale confirmation or orphan rule files.
  const changed = await drafts.proposeConstraints(proposal.revision, "No rules requested.");
  await assert.rejects(drafts.save(corrected.revision, directory, "stale.ttl", async () => true));
  await assert.rejects(drafts.reviewConstraints(changed.revision, async () => { await drafts.proposeConstraints(changed.revision, "New proposal"); return true; }));
  const current = drafts.currentConstraints()!;
  await drafts.reviewConstraints(current.revision, async () => true);
  await assert.rejects(drafts.save(corrected.revision, directory, "stale.ttl", async () => true));
  const approved = await drafts.proposeConstraints(current.revision, "Exactly one instance.", shapes);
  await drafts.reviewConstraints(approved.revision, async () => true);
  const rebuilt = await drafts.replace(corrected.revision, "Bindings", "User constraints", data);
  writeFileSync(join(directory, "occupied.ttl"), "existing user bytes");
  await assert.rejects(drafts.save(rebuilt.revision, directory, "occupied.ttl", async () => true));
  assert.equal(existsSync(join(directory, "shapes", "occupied.ttl")), false);
  assert.equal(readFileSync(join(directory, "occupied.ttl"), "utf8"), "existing user bytes");
  const wrongType = await drafts.replace(rebuilt.revision, "Bindings", "User constraints", data.replace("ex:i a ex:Instance", "ex:i a ex:Other"));
  assert.ok(wrongType.validation!.results.some(issue => issue.constraint.value.endsWith("ClassConstraintComponent")));
  const multiple = await drafts.replace(wrongType.revision, "Bindings", "User constraints", data + " ex:b ex:bindingFor ex:j . ex:j a ex:Instance .");
  assert.ok(multiple.validation!.results.some(issue => issue.constraint.value.endsWith("MaxCountConstraintComponent")));
  const ready = await drafts.replace(multiple.revision, "Bindings", "User constraints", data);
  const before = readFileSync(join(directory, "shapes", "bindings.ttl"), "utf8");
  await assert.rejects(drafts.save(ready.revision, directory, "bindings.ttl", async () => true));
  assert.equal(readFileSync(join(directory, "shapes", "bindings.ttl"), "utf8"), before);

  // Required: no matching targets is distinguishable; unsupported or malformed rules raise errors.
  // Production: parseConstraints + SHACL engine. Detect vacuous data validation claims or ignored rules.
  const noTargets = await drafts.replace(ready.revision, "No bindings", "Class model only", "<https://example.org/Binding> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <http://www.w3.org/2000/01/rdf-schema#Class> .");
  assert.equal(noTargets.validation!.conforms, true);
  assert.equal(noTargets.validation!.targeted_nodes, 0);
  for (const rule of [shapes.replace("sh:minCount 1", 'sh:minCount "oops"'), shapes.replace("sh:minCount", "sh:minCout"),
    shapes + '\nex:BindingShape sh:sparql [ sh:select "SELECT * WHERE {}" ] .', shapes + '\nex:BindingShape <http://www.w3.org/2002/07/owl#imports> <https://example.org/remote> .']) {
    assert.throws(() => parseConstraints(rule));
  }
  await assert.rejects(drafts.proposeConstraints(approved.revision, "Empty shape", '@prefix sh: <http://www.w3.org/ns/shacl#> . <https://example.org/S> a sh:NodeShape ; sh:targetClass <https://example.org/X> .'));
  const abort = new AbortController(); abort.abort();
  await assert.rejects(drafts.reviewConstraints(approved.revision, async () => assert.fail("Abort stops approval"), abort.signal));
  // Required: engine deadlines and in-flight cancellation terminate local work, rather than leaving workers running.
  await assert.rejects(runOntologyWorker({ kind: "shacl", turtle: data, shapes }, undefined, 1));
  const running = new AbortController();
  const work = runOntologyWorker({ kind: "shacl", turtle: data, shapes }, running.signal);
  running.abort(); await assert.rejects(work);
  const formats = new OntologyDrafts();
  const formatRules = await formats.proposeConstraints(0, "Code format and numeric range supplied by the user.", `@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix ex: <https://example.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:S a sh:NodeShape ; sh:targetNode ex:a ; sh:property [ sh:path ex:code ; sh:pattern "^[A-Z]{2}[0-9]{2}$" ] , [ sh:path ex:age ; sh:datatype xsd:integer ; sh:minInclusive 18 ; sh:maxInclusive 65 ] .`);
  await formats.reviewConstraints(formatRules.revision, async () => true);
  const badFormat = await formats.replace(0, "Codes", "User constraints", '@prefix ex: <https://example.org/> . ex:a ex:code "bad" ; ex:age 17 .');
  assert.ok(badFormat.validation!.results.some(issue => issue.constraint.value.endsWith("PatternConstraintComponent")));
  assert.ok(badFormat.validation!.results.some(issue => issue.constraint.value.endsWith("MinInclusiveConstraintComponent")));
  const badDatatype = await formats.replace(badFormat.revision, "Codes", "User constraints", '@prefix ex: <https://example.org/> . ex:a ex:code "AB12" ; ex:age "adult" .');
  assert.ok(badDatatype.validation!.results.some(issue => issue.constraint.value.endsWith("DatatypeConstraintComponent")));
  await assert.rejects(formats.proposeConstraints(formatRules.revision, "Broken pattern", shapes + '\nex:BindingShape sh:pattern "[" .'));
  await assert.rejects(formats.proposeConstraints(formatRules.revision, "Incomplete qualified rule", shapes + '\nex:BindingShape sh:property [ sh:path ex:p ; sh:qualifiedMinCount 1 ] .'));
  const pendingRules = new OntologyDrafts();
  const pending = pendingRules.proposeConstraints(0, "Rule proposal pending", shapes);
  pendingRules.reset(); await assert.rejects(pending);
  assert.equal(pendingRules.currentConstraints(), undefined);
  const reason = new AbortController();
  const interrupted = runOntologyWorker({ kind: "shacl", turtle: data, shapes }, reason.signal);
  reason.abort(0); await assert.rejects(interrupted, error => error === 0);
  // Required: the public Pi tool needs independent native rule/save approvals and exposes editable failure reports.
  // Production: registered build_ontology handlers, state injection and paired publication. Substitute only Pi/UI boundaries.
  const configDirectory = join(directory, ".pi", "agent", "pi-session-memory"); mkdirSync(configDirectory, { recursive: true });
  const toolDirectory = join(directory, "tool-data");
  writeFileSync(join(configDirectory, "config.json"), JSON.stringify({ recallLimit: 5, ontologyPath: toolDirectory }));
  const tools = new Map<string, any>(); const events = new Map<string, any>();
  const pi = { on(name: string, handler: any) { events.set(name, handler); }, registerTool(tool: any) { tools.set(tool.name, tool); }, registerCommand() {} } as unknown as ExtensionAPI;
  registerOntologyTools(pi, tool => pi.registerTool(tool));
  let answer = false;
  const approvals: string[] = [];
  const ctx: any = { mode: "tui", hasUI: true, ui: { setWidget() {}, async confirm(title: string) { approvals.push(title); return answer; } } };
  const execute = (args: Record<string, unknown>, context = ctx) => callOntologyBuild(tools, "rules-test", args, context);
  const toolRules = await execute({ action: "constraints", revision: 0, summary: "Each binding has one instance, as supplied by the user.", shapes });
  await assert.rejects(execute({ action: "review", revision: toolRules.details.revision }, { ...ctx, hasUI: false }));
  assert.equal((await execute({ action: "review", revision: toolRules.details.revision })).details.constraints.approved, false);
  await assert.rejects(execute({ action: "draft", revision: 0, title: "Bindings", context: "User constraints", turtle: data }));
  answer = true; await execute({ action: "review", revision: toolRules.details.revision });
  const toolFailure = await execute({ action: "draft", revision: 0, title: "Bindings", context: "User constraints", turtle: invalid });
  assert.equal(toolFailure.details.validation.conforms, false);
  assert.equal(JSON.parse(events.get("context")({ messages: [] }).messages[0].content).validation.conforms, false);
  await assert.rejects(execute({ action: "save", revision: toolFailure.details.revision, filename: "approved.ttl" }));
  assert.equal(approvals.length, 2);
  const toolFixed = await execute({ action: "draft", revision: toolFailure.details.revision, title: "Bindings", context: "User constraints", turtle: data });
  assert.equal(existsSync(toolDirectory), false);
  answer = false;
  assert.equal((await execute({ action: "save", revision: toolFixed.details.revision, filename: "approved.ttl" })).details.status, "cancelled");
  assert.equal(existsSync(toolDirectory), false);
  answer = true; await execute({ action: "save", revision: toolFixed.details.revision, filename: "approved.ttl" });
  assert.deepEqual(approvals, ["Approve ontology rules?", "Approve ontology rules?", "Save ontology?", "Save ontology?"]);
  assert.equal(readFileSync(join(toolDirectory, "approved.ttl"), "utf8"), data);
  assert.equal(readFileSync(join(toolDirectory, "shapes", "approved.ttl"), "utf8"), shapes);
  await execute({ action: "constraints", revision: toolRules.details.revision, summary: "The user removed constraints." });
  await assert.rejects(execute({ action: "save", revision: toolFixed.details.revision, filename: "stale.ttl" }));
  assert.equal(approvals.length, 4);
  await events.get("session_start")({}, ctx);
  assert.equal(events.get("context")({ messages: [] }), undefined);
  const hostile = join(directory, "hostile"); mkdirSync(hostile);
  symlinkSync(join(directory, "shapes"), join(hostile, "shapes"));
  await assert.rejects(drafts.save(noTargets.revision, hostile, "unsafe.ttl", async () => true));
  assert.equal(existsSync(join(hostile, "unsafe.ttl")), false);
  console.log("SHACL behavior passed: rule review, real validation, zero targets, cancellation, revision guards and exclusive paired publication");
} finally {
  if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
  if (oldUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldUserProfile;
  rmSync(directory, { recursive: true, force: true });
}
