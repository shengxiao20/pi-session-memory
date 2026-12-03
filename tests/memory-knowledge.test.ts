import assert from "node:assert/strict";
import { Value } from "typebox/value";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FinalAssistantMessage } from "../src/presentation/memory-output.ts";
import { knowledgeFields } from "./helpers/knowledge-fixture.ts";
import { readConceptMetadata, renderConcept } from "../src/knowledge/okf-frontmatter.ts";
import { publishKnowledge } from "../src/knowledge/knowledge-publication.ts";

const home = mkdtempSync(join(tmpdir(), "pi-okf-catalogue-"));
process.env.HOME = home; process.env.USERPROFILE = home;
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configRoot, { recursive: true });
const configure = (extra = {}) => writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 20, ...extra }));
configure();
const { inspectMemoryKnowledge, readMemoryKnowledge } = await import("../src/knowledge/memory-knowledge.ts");
const { registerMemoryKnowledgeTools } = await import("../src/knowledge/memory-knowledge-tools.ts");
const { MemoryOutput } = await import("../src/presentation/memory-output.ts");
const { writeTranscriptMinutes } = await import("../src/knowledge/meeting-minutes.ts");
const knowledgeRoot = join(configRoot, "knowledge");
const conclusion = { ...knowledgeFields, description: "Joule research scope and unresolved deployment questions", findings: "BODY_NOT_METADATA", decisions: "None", unverified_inferences: "None", disagreements: "None", open_questions: "None", actions: "None" };
const record = { id: "joule", question: "Review Joule Engagement Layer research", knowledgePath: knowledgeRoot, evidence: [] };
const final = { role: "assistant", content: [{ type: "text", text: "Different response" }], stopReason: "stop", timestamp: 1 } as FinalAssistantMessage;
const topic = `meetings/${conclusion.topic_path}`;
try {
  assert.deepEqual(inspectMemoryKnowledge(), { knowledge_root: knowledgeRoot, directory: "", directories: [], meetings: [], documents: [] });
  assert.ok(!existsSync(knowledgeRoot), "inspection must not create storage");
  assert.throws(() => writeTranscriptMinutes(record, { ...conclusion, description: record.question }));
  for (const topic_path of ["", "../escape", "/absolute", "Uppercase", "a//b", "a\\b", "a/../b"]) assert.throws(() => writeTranscriptMinutes(record, { ...conclusion, topic_path }));
  assert.throws(() => writeTranscriptMinutes(record, { ...conclusion, topic_summaries: [] }));
  assert.throws(() => writeTranscriptMinutes(record, { ...conclusion, title: "two\nlines" }));
  assert.throws(() => writeTranscriptMinutes(record, { ...conclusion, findings: "Fact.[^transcript-99]" }));
  assert.ok(!existsSync(knowledgeRoot), "invalid input must not write files");
  const saved = writeTranscriptMinutes(record, conclusion);
  assert.equal(saved.concept_id, `${topic}/joule/minutes`);
  assert.equal(inspectMemoryKnowledge().meetings.length, 0, "root inspection does not flatten all meeting metadata");
  assert.deepEqual(inspectMemoryKnowledge().directories.map(entry => entry.directory), ["meetings"]);
  assert.deepEqual(inspectMemoryKnowledge("meetings").directories.map(entry => entry.directory), ["meetings/agent-memory"]);
  assert.equal(inspectMemoryKnowledge("meetings/agent-memory").directories[0].description, conclusion.topic_summaries[1].description);
  const catalogue = inspectMemoryKnowledge(topic);
  assert.equal(catalogue.meetings.length, 1);
  assert.equal(catalogue.meetings[0].frontmatter.type, "Meeting Minutes");
  assert.equal(catalogue.meetings[0].frontmatter.description, conclusion.description);
  assert.equal(catalogue.meetings[0].index_matches_metadata, true);
  assert.doesNotMatch(JSON.stringify(catalogue), /BODY_NOT_METADATA/);
  const before = readFileSync(join(knowledgeRoot, "index.md"), "utf8");
  assert.equal(readMemoryKnowledge("joule").markdown, saved.markdown);
  assert.equal(readFileSync(join(knowledgeRoot, "index.md"), "utf8"), before);
  for (const id of ["", " ", "..", "../joule", "joule/minutes.md", "joule\\minutes.md", ".pending"]) assert.throws(() => readMemoryKnowledge(id));
  assert.throws(() => readMemoryKnowledge("missing"));
  for (const directory of ["../", "/meetings", "meetings/../escape", "meetings\\joule"]) assert.throws(() => inspectMemoryKnowledge(directory));
  assert.throws(() => inspectMemoryKnowledge("meetings/missing"));
  assert.throws(() => writeTranscriptMinutes(record, conclusion));
  assert.throws(() => writeTranscriptMinutes({ ...record, id: "other" }, { ...conclusion, topic_summaries: [{ ...conclusion.topic_summaries[0], description: "Conflicting summary" }, conclusion.topic_summaries[1]] }));
  assert.equal(readFileSync(join(knowledgeRoot, "index.md"), "utf8"), before);

  const output = new MemoryOutput();
  const tools = new Map<string, any>();
  registerMemoryKnowledgeTools((tool: any) => tools.set(tool.name, tool), output);
  const inspected = await tools.get("inspect_memory_knowledge").execute("inspect", { directory: topic });
  assert.doesNotMatch(inspected.content[0].text, /BODY_NOT_METADATA/);
  assert.equal(output.finalize(final), final);
  const read = await tools.get("read_memory_knowledge").execute("read", { meeting_id: "joule" });
  assert.equal(read.content[0].text, saved.markdown);
  assert.equal(output.finalize(final), final, "reading saved knowledge does not replace the chat answer");
  const validateTool = tools.get("validate_okf");
  assert.ok(Value.Check(validateTool.parameters, { scope: "document", path: `${topic}/joule/minutes.md` }));
  assert.ok(Value.Check(validateTool.parameters, { scope: "directory", path: `${topic}/joule` }));
  assert.ok(Value.Check(validateTool.parameters, { scope: "catalogue" }));
  const documentValidation = await validateTool.execute("document", { scope: "document", path: `${topic}/joule/minutes.md` });
  const directoryValidation = await validateTool.execute("directory", { scope: "directory", path: `${topic}/joule` });
  const catalogueValidation = await validateTool.execute("catalogue", { scope: "catalogue" });
  assert.equal(documentValidation.details.valid, true);
  assert.equal(directoryValidation.details.valid, true);
  assert.equal(catalogueValidation.details.valid, true);
  assert.equal(readFileSync(saved.path, "utf8"), saved.markdown, "validation does not change files");
  const outsideValidation = await validateTool.execute("outside", { scope: "document", path: "../outside.md" });
  assert.equal(outsideValidation.details.valid, false, "validation rejects paths outside the knowledge root");
  output.reset(); output.startDiscussion();
  await assert.rejects(tools.get("read_memory_knowledge").execute("wrong-order", { meeting_id: "joule" }));
  output.reset(); output.addTranscript([]);
  assert.throws(() => output.reuse());

  // OKF permits optional fields, unknown types, extensions, and a single verified mapping.
  const edited = renderConcept({ type: "Custom Concept", description: "Edited summary", custom: { preserved: true }, verified: { by: "human:test", at: "2026-07-01T10:00:00Z" } }, "BODY_NOT_METADATA");
  writeFileSync(saved.path, edited);
  assert.deepEqual(inspectMemoryKnowledge(topic).meetings[0].frontmatter.custom, { preserved: true });
  assert.equal(inspectMemoryKnowledge(topic).meetings[0].index_matches_metadata, false, "index mismatch must be visible");
  assert.equal(readMemoryKnowledge("joule").markdown, edited);
  writeFileSync(saved.path, renderConcept({ type: "Reference" }, "BODY_NOT_METADATA"));
  assert.equal(inspectMemoryKnowledge(topic).meetings[0].frontmatter.description, undefined, "optional descriptions are not invented");
  const multiline = renderConcept({ type: "Reference", description: "Line one\nLine two" }, "Body");
  writeFileSync(saved.path, multiline);
  assert.equal(readMemoryKnowledge("joule").frontmatter.description, "Line one\nLine two");
  for (const invalid of ["No frontmatter\n", "---\ndescription: Legacy\n---\n", "---\ntype: ''\n---\n", "---\ntype: [broken\n---\n", "---\ntype: Reference\nsources: [{}]\n---\n", "---\ntype: Reference\ngenerated: {at: now}\n---\n"]) {
    writeFileSync(saved.path, invalid);
    assert.throws(() => inspectMemoryKnowledge(topic));
    assert.throws(() => readMemoryKnowledge("joule"));
  }
  writeFileSync(saved.path, saved.markdown);
  assert.throws(() => readConceptMetadata("---\ntype: Reference\ngenerated: {by: test/1, at: '2026-07-01T10:00:00'}\n---\n", "bad-time"));
  const indexPath = join(knowledgeRoot, topic, "index.md");
  const originalIndex = readFileSync(indexPath, "utf8");
  rmSync(indexPath);
  assert.throws(() => inspectMemoryKnowledge(topic));
  assert.throws(() => writeTranscriptMinutes({ ...record, id: "missing-index-save" }, conclusion));
  assert.ok(!existsSync(indexPath), "writing must not silently repair a missing published index");
  assert.equal(readFileSync(join(knowledgeRoot, "index.md"), "utf8"), before);
  writeFileSync(indexPath, originalIndex);
  const wrongType = join(knowledgeRoot, topic, "wrong.md");
  writeFileSync(wrongType, renderConcept({ type: "Reference" }, "Body"));
  writeFileSync(indexPath, `${originalIndex}* [Wrong](wrong.md/) - Wrong file type.\n`);
  assert.throws(() => inspectMemoryKnowledge(topic));
  writeFileSync(indexPath, originalIndex); rmSync(wrongType);
  writeFileSync(indexPath, `---\nokf_version: "0.2"\n---\n${originalIndex}`);
  assert.throws(() => inspectMemoryKnowledge(topic));
  writeFileSync(indexPath, originalIndex);
  const unlisted = join(knowledgeRoot, topic, "unlisted.md");
  writeFileSync(unlisted, renderConcept({ type: "Reference" }, "Body"));
  assert.throws(() => inspectMemoryKnowledge(topic));
  rmSync(unlisted);
  const duplicate = join(knowledgeRoot, "meetings", "duplicate", "joule");
  mkdirSync(duplicate, { recursive: true }); writeFileSync(join(duplicate, "minutes.md"), saved.markdown);
  assert.throws(() => readMemoryKnowledge("joule"));
  rmSync(dirname(duplicate), { recursive: true });
  symlinkSync(join(home, "missing-target"), join(knowledgeRoot, "meetings", "unsafe"));
  assert.throws(() => readMemoryKnowledge("joule"));
  assert.throws(() => writeTranscriptMinutes({ ...record, id: "unsafe-save" }, { ...conclusion, topic_path: "unsafe", topic_summaries: [conclusion.topic_summaries[0]] }));
  rmSync(join(knowledgeRoot, "meetings", "unsafe"));

  // Fail the second index rename and verify that the first index and new directories roll back.
  const rollback = join(home, "rollback"); mkdirSync(rollback);
  const oldIndex = join(rollback, "index.md"); writeFileSync(oldIndex, "before");
  const broken = join(rollback, "broken.md"); mkdirSync(broken);
  assert.throws(() => publishKnowledge(rollback, join(rollback, "meetings", "topic", "id"), new Map([["minutes.md", saved.markdown]]), [
    { path: oldIndex, previous: "before", content: "after" }, { path: broken, content: "cannot replace a directory" },
  ]));
  assert.equal(readFileSync(oldIndex, "utf8"), "before");
  assert.ok(!existsSync(join(rollback, "meetings")));
  assert.ok(!readdirSync(home).some(name => name.startsWith(".pi-session-memory-pending-")));

  // Native file tools and append saves share the complete read/modify/write queue.
  const { withFileMutationQueue } = await import("@earendil-works/pi-coding-agent");
  output.reset();
  output.addTranscript([{ turn_id: "pi:new:turn", session_id: "pi:new", turn_index: 0, ts: 1,
    user_text: "How?", reply_text: "Why?", source: "pi", cwd: home, score: 1 }]);
  let entered!: () => void;
  let release!: () => void;
  const held = new Promise<void>(resolve => { entered = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const nativeEdit = withFileMutationQueue(saved.path, async () => {
    entered(); await waiting;
    writeFileSync(saved.path, `${saved.markdown}\nMANUAL_EDIT_WHILE_QUEUED\n`);
  });
  await held;
  const finish = tools.get("finish_memory_recall");
  const firstAppend = finish.execute("append-one", { question: "Append how", meeting_id: "joule",
    conclusion: { ...conclusion, findings: "FIRST_APPEND[transcript-1]" } });
  const secondAppend = finish.execute("append-two", { question: "Append why", meeting_id: "joule",
    conclusion: { ...conclusion, findings: "SECOND_APPEND[^transcript-1]" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(readFileSync(saved.path, "utf8"), saved.markdown, "the append waits for native edits");
  assert.equal(output.finalize(final), final, "a pending append leaves the chat answer available");
  const changedConfigurationRoot = join(home, "different-configured-root");
  configure({ knowledgePath: changedConfigurationRoot });
  release(); await nativeEdit;
  const [firstAppended, secondAppended] = await Promise.all([firstAppend, secondAppend]);
  configure();
  assert.equal(firstAppended.details.path, saved.path);
  assert.equal(secondAppended.details.path, saved.path);
  assert.ok(!existsSync(changedConfigurationRoot), "the save pins the root captured before entering the queue");
  const combined = readFileSync(saved.path, "utf8");
  assert.ok(combined.includes("MANUAL_EDIT_WHILE_QUEUED"));
  assert.ok(combined.includes("FIRST_APPEND[transcript-1]"));
  assert.ok(combined.includes("SECOND_APPEND[^transcript-2]"));
  assert.equal(secondAppended.content[0].text, combined);
  assert.equal(output.finalize(final), final, "a successful append leaves the chat answer unchanged");
  assert.deepEqual((readConceptMetadata(combined, saved.path).sources as any[]).map(source => source.id), ["transcript-1", "transcript-2"]);
  assert.equal(inspectMemoryKnowledge(topic).meetings.length, 1);
  assert.equal(inspectMemoryKnowledge(topic).meetings[0].index_matches_metadata, true);
  const beforeContextEvidence = readFileSync(join(dirname(saved.path), "evidence-1.md"));
  output.reset();
  const appendedContext = await tools.get("write_okf").execute("context-append", {
    question: "Append the visible context", context: "CURRENT_APPEND_SNAPSHOT", meeting_id: "joule",
    conclusion: { ...conclusion, findings: "CONTEXT_APPEND[context-1]" },
  });
  assert.equal(appendedContext.details.path, saved.path);
  assert.equal(appendedContext.content[0].text, readFileSync(saved.path, "utf8"));
  assert.ok(appendedContext.content[0].text.includes(combined.replace(/^---\n[\s\S]*?\n---\n/, "")));
  assert.deepEqual(readFileSync(join(dirname(saved.path), "evidence-1.md")), beforeContextEvidence);
  assert.deepEqual((readConceptMetadata(appendedContext.details.markdown, saved.path).sources as any[]).map(source => source.id), ["transcript-1", "transcript-2", "context-1"]);
  assert.equal(output.finalize(final), final, "a current-context append leaves the chat answer unchanged");
  await assert.rejects(tools.get("write_okf").execute("invalid-append", {
    question: "Append again", context: "Snapshot", meeting_id: "missing", conclusion,
  }));
  assert.equal(output.finalize(final), final, "failed appends leave the chat answer unchanged");
  assert.equal(readFileSync(saved.path, "utf8"), appendedContext.details.markdown);
  output.reset(); output.addTranscript([]);
  await assert.rejects(tools.get("write_okf").execute("wrong-route-append", {
    question: "Append context", context: "Snapshot", meeting_id: "joule", conclusion,
  }));
  assert.equal(readFileSync(saved.path, "utf8"), appendedContext.details.markdown);

  const finishRecall = tools.get("finish_memory_recall");
  const writeOkf = tools.get("write_okf");
  assert.ok(Value.Check(finishRecall.parameters, { question: "New review", conclusion, meeting_id: null }));
  assert.ok(Value.Check(finishRecall.parameters, { question: "New review", conclusion }));
  assert.ok(Value.Check(writeOkf.parameters, { question: "New context", context: "Snapshot", conclusion, meeting_id: null }));
  assert.ok(!Value.Check(writeOkf.parameters, { question: "New context", context: "Snapshot", conclusion, meeting_id: 42 }));
  output.reset();
  const newDocument = await writeOkf.execute("new-context", {
    question: "Save a new current-context record", context: "Visible context snapshot", conclusion, meeting_id: null,
  });
  assert.match(newDocument.details.meeting_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(readMemoryKnowledge(newDocument.details.meeting_id).markdown, newDocument.details.markdown);

  for (const [tool, params, queuePath] of [
    [writeOkf, { question: "Cancelled context", context: "Visible snapshot", conclusion, meeting_id: null }, join(knowledgeRoot, "log.md")],
    [finishRecall, { question: "Cancelled recall", conclusion, meeting_id: "joule" }, saved.path],
  ] as const) {
    output.reset();
    if (tool === finishRecall) output.addTranscript([]);
    else output.reuse();
    const meetingBefore = readFileSync(saved.path, "utf8");
    const logBefore = readFileSync(join(knowledgeRoot, "log.md"), "utf8");
    const meetingsBefore = readdirSync(join(knowledgeRoot, topic));
    let entered!: () => void;
    let release!: () => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const nativeEdit = withFileMutationQueue(queuePath, async () => { entered(); await waiting; });
    await held;
    const controller = new AbortController();
    const reason = new Error("Cancel queued save");
    const pending = tool.execute("cancel-queued", params, controller.signal);
    controller.abort(reason);
    const rejected = assert.rejects(pending, error => error === reason);
    release();
    await Promise.all([nativeEdit, rejected]);
    assert.equal(readFileSync(saved.path, "utf8"), meetingBefore);
    assert.equal(readFileSync(join(knowledgeRoot, "log.md"), "utf8"), logBefore);
    assert.deepEqual(readdirSync(join(knowledgeRoot, topic)), meetingsBefore, "cancelled creation adds no meeting directory");
    assert.equal(output.finalize(final), final, "a cancelled save leaves the chat answer unchanged");
  }

  const vault = join(home, "vault"); mkdirSync(vault);
  writeFileSync(join(vault, "index.md"), "User index");
  const vaultRoot = join(vault, "pi-session-memory");
  configure({ knowledgePath: vaultRoot });
  assert.equal(inspectMemoryKnowledge().knowledge_root, vaultRoot);
  assert.equal(inspectMemoryKnowledge().directories.length, 0);
  const vaultSaved = writeTranscriptMinutes({ ...record, knowledgePath: vaultRoot }, conclusion);
  assert.equal(inspectMemoryKnowledge(topic).meetings[0].path, vaultSaved.path);
  assert.equal(readFileSync(join(vault, "index.md"), "utf8"), "User index");
  configure({ knowledgePath: join(vault, "index.md") });
  assert.throws(() => inspectMemoryKnowledge());
  assert.throws(() => readMemoryKnowledge("joule"));
  console.log("memory-knowledge tests passed: OKF conformance, progressive inspection, safe topics, independent chat output, visible metadata signals and rollback");
} finally { rmSync(home, { recursive: true, force: true }); }
