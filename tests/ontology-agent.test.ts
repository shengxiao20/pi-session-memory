import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Required behavior: the menu passes a natural-language question through the real Pi tool loop,
// cancellation starts no agent turn, and read-only evidence stays separate from publication.
// Production: full extension, Pi AgentSession, search_ontology and MemoryContext.
// Only the external model and native UI boundaries are substituted.
const home = mkdtempSync(join(tmpdir(), "pi-ontology-agent-"));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "memory.db");
const configRoot = join(home, ".pi", "agent", "pi-session-memory");
const root = join(home, "knowledge");
const directory = join(home, "independent-ttl");
mkdirSync(directory, { recursive: true }); mkdirSync(configRoot, { recursive: true });
writeFileSync(join(configRoot, "config.json"), JSON.stringify({ recallLimit: 5, knowledgePath: root, ontologyPath: directory }));
const turtle = '@prefix ex: <https://example.org/> . ex:Alice ex:age 42 ; ex:note "private-ontology-detail" .';
writeFileSync(join(directory, "people.ttl"), turtle);
const { ModelRuntime, SessionManager, DefaultResourceLoader, createAgentSession, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const aiPath = new URL("../node_modules/@earendil-works/pi-ai/dist/index.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
const { createAssistantMessageEventStream } = await import(aiPath);
const question = "Alice 多大？请使用 ontology 回答。";
const model: any = { id: "ontology-test", name: "Ontology test", provider: "ontology-test", api: "openai-completions", baseUrl: "http://unused", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 };
const assistant = (content: any[], stopReason: string): any => ({ role: "assistant", content, api: model.api, provider: model.provider, model: model.id, stopReason,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: Date.now() });
const contexts: any[] = [];
let step = 0;
const provider: any = {
  id: model.provider, name: "Ontology test", auth: { apiKey: { name: "Test", resolve: async () => ({ auth: { apiKey: "test" } }) } }, getModels: () => [model],
  streamSimple(_model: any, context: any) {
    contexts.push(JSON.parse(JSON.stringify(context)));
    const previous = context.messages.filter((message: any) => message.role === "toolResult" && message.toolName.startsWith("search_ontology")).at(-1);
    let message;
    if (!previous) message = assistant([{ type: "toolCall", id: "catalogue", name: "search_ontology_catalogue", arguments: { question, offset: 0, limit: 20 } }], "toolUse");
    else {
      const evidence = JSON.parse(previous.content[0].text);
      if (evidence.mode === "catalogue") message = assistant([{ type: "toolCall", id: "find", name: "search_ontology_find", arguments: {
        question, entities: [evidence.rows.find((row: any) => row.entity.value.endsWith("Alice")).entity.value], offset: 0, limit: 20,
      } }], "toolUse");
      else if (evidence.mode === "find") message = assistant([{ type: "toolCall", id: "describe", name: "search_ontology_describe", arguments: {
        question, entity: evidence.rows[0].entity.value, offset: 0, limit: 20,
      } }], "toolUse");
      else if (evidence.mode === "describe") message = assistant([{ type: "toolCall", id: "query", name: "search_ontology", arguments: {
        question, sparql: "SELECT ?s ?p ?o WHERE { ?s ?p ?o } ORDER BY ?s ?p ?o LIMIT 20 OFFSET 0", limit: 20,
      } }], "toolUse");
      else {
        const ageIndex = evidence.rows.findIndex((row: any) => row.p.value.endsWith("age"));
        const age = evidence.rows[ageIndex];
        message = assistant([{ type: "text", text: `${age.s.value} age: ${age.o.value}. [${evidence.row_sources[ageIndex][0]}]` }], "stop");
      }
    }
    step++;
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: message.stopReason, message }); });
    return stream;
  }, stream(...args: any[]) { return this.streamSimple(...args); },
};
const runtime = await ModelRuntime.create({ refreshOnCreate: false }); runtime.registerNativeProvider(provider);
const manager = SessionManager.create(home, join(home, "sessions"));
const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
const extension = (await import("../extensions/index.ts")).default;
const resources = new DefaultResourceLoader({ cwd: home, agentDir: join(home, ".pi", "agent"), settingsManager: settings,
  noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, extensionFactories: [extension], systemPrompt: "Answer using ontology evidence." });
await resources.reload();
const { session } = await createAgentSession({ cwd: home, model, modelRuntime: runtime, sessionManager: manager, resourceLoader: resources, settingsManager: settings, tools: ["search_ontology", "search_ontology_catalogue", "search_ontology_find", "search_ontology_describe", "search_ontology_relations"], thinkingLevel: "off" });
try {
  let input: string | undefined;
  await session.bindExtensions({ mode: "tui", onError(error) { throw new Error(JSON.stringify(error)); }, uiContext: {
    notify() {}, setWidget() {}, async select() { return "Search ontology"; }, async input() { return input; },
  } as any });
  await session.prompt("/pi-session-memory");
  assert.equal(step, 0, "cancelling the question must start no model request");
  input = question;
  const ended = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Ontology command failed to complete an agent turn")), 5000);
    session.subscribe(event => { if (event.type === "agent_settled") { clearTimeout(timeout); resolve(); } });
  });
  await session.prompt("/pi-session-memory");
  await ended;
  assert.ok(contexts[0].messages.some((message: any) => JSON.stringify(message).includes(question)), "the natural-language question must reach the model");
  assert.equal(step, 5);
  const finalRequest = JSON.stringify(contexts.at(-1));
  assert.ok(finalRequest.includes("private-ontology-detail"), "real RDF evidence must reach the answering request");
  assert.ok(finalRequest.includes("file:people.ttl"));
  const result = session.messages.filter(message => message.role === "assistant").at(-1)!;
  assert.ok(JSON.stringify(result).includes("42"), "the answer must use the actual retrieved age");
  assert.ok(JSON.stringify(result).includes("file:people.ttl"));
  const canonical = readFileSync(manager.getSessionFile()!, "utf8");
  assert.equal(canonical.includes("private-ontology-detail"), false, "intermediate evidence must remain transient");
  assert.equal(readFileSync(join(directory, "people.ttl"), "utf8"), turtle);
  assert.deepEqual(readdirSync(directory), ["people.ttl"]);
  assert.equal(existsSync(root), false, "ontology queries use their configured directory without initializing OKF storage");
  console.log("ontology agent integration passed: menu query, cancellation, vocabulary-derived queries, real evidence injection and read-only answer flow");
} finally { session.dispose(); rmSync(home, { recursive: true, force: true }); }
