import assert from "node:assert/strict";
import { Value } from "typebox/value";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { knowledgeFields } from "../helpers/knowledge-fixture.ts";
import { readConceptMetadata, renderConcept } from "../../src/knowledge/okf/okf-frontmatter.ts";
import { readDirectoryIndex } from "../../src/knowledge/catalogue/knowledge-index.ts";
import { publishKnowledge } from "../../src/knowledge/publication/knowledge-publication.ts";

const home = mkdtempSync(join(tmpdir(), "pi-okf-catalogue-"));
process.env.HOME = home; process.env.USERPROFILE = home;
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
mkdirSync(configRoot, { recursive: true });
const configure = (extra = {}) => writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 20, ...extra }));
configure();
const { inspectMemoryKnowledge, readMemoryKnowledge } = await import("../../src/knowledge/memory-knowledge.ts");
const { registerMemoryKnowledgeTools } = await import("../../src/knowledge/memory-knowledge-tools.ts");
const { writeTranscriptMinutes } = await import("../../src/knowledge/meetings/meeting-minutes.ts");
const knowledgeRoot = join(configRoot, "knowledge");
const conclusion = { ...knowledgeFields, description: "Joule research scope and unresolved deployment questions", findings: "BODY_NOT_METADATA", decisions: "None", unverified_inferences: "None", disagreements: "None", open_questions: "None", actions: "None" };
const record = { id: "joule", question: "Review Joule Engagement Layer research", knowledgePath: knowledgeRoot, evidence: [] };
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

  const tools = new Map<string, any>();
  registerMemoryKnowledgeTools((tool: any) => tools.set(tool.name, tool));
  const validateTool = tools.get("validate_okf");
  const generateTool = tools.get("generate_okf_frontmatter");
  const semanticMetadata = {
    type: "Meeting Minutes",
    title: "Generated header",
    description: "Code supplies the generated fields.",
    tags: ["test"],
    sources: [{ id: "context-1", resource: "./evidence-1.md" }],
    custom: { preserved: true },
  };
  assert.ok(Value.Check(generateTool.parameters, { metadata: semanticMetadata }));
  const generationStarted = Date.now();
  const generatedResult = await generateTool.execute("frontmatter", {
    metadata: semanticMetadata,
  });
  const generatedBlock = generatedResult.content[0];
  assert.equal(generatedBlock.type, "text");
  if (generatedBlock.type !== "text") throw new Error("Expected generated frontmatter text");
  const generatedHeader = generatedBlock.text;
  const generated = readConceptMetadata(`${generatedHeader}\nBody`, "generated");
  const generatedFields = generated.generated as Record<string, string>;
  assert.equal(generated.status, "draft");
  assert.deepEqual(generated.custom, semanticMetadata.custom);
  assert.match(generatedFields.by, /^pi-session-memory\/.+$/);
  assert.ok(Date.parse(generatedFields.at) >= generationStarted);
  assert.ok(Date.parse(generatedFields.at) <= Date.now());
  assert.match(generatedHeader, /^---\n[\s\S]+\n---\n$/);
  await assert.rejects(
    generateTool.execute("frontmatter-with-generated", {
      metadata: { ...semanticMetadata, generated: { by: "agent", at: "invalid" } },
    }),
    /generated metadata is managed by code/,
  );
  const directoryIndexTool = tools.get("generate_okf_directory_index");
  const indexRoot = join(home, "generated-index");
  mkdirSync(indexRoot);
  const rootIndexResult = await directoryIndexTool.execute("root-index", {
    root: true,
    title: "Root [index]",
    entries: [
      { target: "z child/", title: "Z [group]", description: "Last child." },
      { target: "a.md", title: "A file", description: "First child." },
    ],
  });
  const rootIndexBlock = rootIndexResult.content[0];
  assert.equal(rootIndexBlock.type, "text");
  if (rootIndexBlock.type !== "text") throw new Error("Expected generated index text");
  assert.match(rootIndexBlock.text, /^---\nokf_version: "0.2"\n---\n/);
  writeFileSync(join(indexRoot, "index.md"), rootIndexBlock.text);
  const rootIndex = readDirectoryIndex(indexRoot, "");
  assert.equal(rootIndex.title, "Root [index]");
  assert.deepEqual(rootIndex.entries.map(entry => entry.target), ["a.md", "z child/"]);
  assert.deepEqual(rootIndex.entries.map(entry => entry.title), ["A file", "Z [group]"]);
  const childDirectory = join(indexRoot, "child");
  mkdirSync(childDirectory);
  const childIndexResult = await directoryIndexTool.execute("child-index", {
    root: false,
    title: "Child directory",
    entries: [{ target: "minutes.md", title: "Minutes", description: "Saved notes." }],
  });
  const childIndexBlock = childIndexResult.content[0];
  assert.equal(childIndexBlock.type, "text");
  if (childIndexBlock.type !== "text") throw new Error("Expected generated index text");
  writeFileSync(join(childDirectory, "index.md"), childIndexBlock.text);
  assert.equal(readDirectoryIndex(indexRoot, "child").title, "Child directory");
  await assert.rejects(
    directoryIndexTool.execute("invalid-index", {
      root: false,
      title: "Invalid",
      entries: [{ target: "../outside/", title: "Outside", description: "Invalid target." }],
    }),
    /immediate children/,
  );
  await assert.rejects(
    directoryIndexTool.execute("duplicate-index", {
      root: false,
      title: "Duplicate",
      entries: [
        { target: "same.md", title: "First", description: "First entry." },
        { target: "same.md", title: "Second", description: "Second entry." },
      ],
    }),
    /Duplicate knowledge index target/,
  );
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
