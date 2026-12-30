import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-config-editor-"));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.MEMORY_DB_PATH = join(home, "untouched.db");
const { editMemoryConfiguration } = await import("../../src/setup/config-editor.ts");
const { CONFIG_FIELDS, completeConfigDraft, createConfigDraft, parseConfigFieldValue, setConfigFieldValue } = await import("../../src/setup/config-fields.ts");
const { getMemoryConfigPath } = await import("../../src/settings/config.ts");
const path = getMemoryConfigPath();
const field = (key: string) => { const result = CONFIG_FIELDS.find(field => field.key === key); assert.ok(result); return result; };
type Step = { method: "select" | "input"; answer?: string; check?: (title: string, choices?: string[]) => void };
function _ui(steps: Step[]) {
  const notifications: string[] = [];
  const next = (method: Step["method"], title: string, choices?: string[]) => {
    const step = steps.shift(); assert.ok(step, `unexpected ${method}: ${title}`); assert.equal(step.method, method);
    step.check?.(title, choices);
    if (step.answer?.startsWith("field:")) {
      const row = choices?.find(row => row.trimStart().startsWith(`${step.answer!.slice(6)} `)); assert.ok(row); return row;
    }
    return step.answer;
  };
  return { hasUI: true, ui: { select: async (title: string, choices: string[]) => next("select", title, choices), input: async (title: string) => next("input", title), confirm: async () => { throw new Error("Direct editing must not ask for save confirmation"); }, notify: (text: string) => notifications.push(text) }, notifications } as any;
}
async function _edit(steps: Step[]) { const ctx = _ui(steps); await editMemoryConfiguration(ctx); assert.equal(steps.length, 0); return ctx; }
const select = (answer?: string): Step => ({ method: "select", answer });
const input = (answer?: string): Step => ({ method: "input", answer });
const baseline = { recallLimit: 20, customLegacySetting: { keep: true } };
function _reset() { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(baseline)); }
try {
  await _edit([select()]);
  assert.ok(!existsSync(dirname(path)), "menu Esc creates no configuration directory");
  await _edit([select("field:recallLimit"), input(), select()]);
  assert.ok(!existsSync(path), "field Esc does not save");
  await _edit([select("field:recallLimit"), input(""), { method: "select", check: () => {
    assert.equal(JSON.parse(readFileSync(path, "utf8")).recallLimit, 20);
  } }]);
  const defaults = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(defaults.subagentEnable, false);
  assert.equal(defaults.model, "nimble");
  assert.equal(defaults.jevConnection.manageOllama, true);
  assert.ok(!existsSync(process.env.MEMORY_DB_PATH!));

  _reset(); const before = readFileSync(path, "utf8");
  await _edit([select()]);
  assert.equal(readFileSync(path, "utf8"), before, "displaying saved values never rewrites configuration");
  await _edit([select("field:recallLimit"), input("7"), select()]);
  _reset();
  await _edit([select("field:recallLimit"), input(), select()]);
  assert.equal(readFileSync(path, "utf8"), before);
  const edits = await _edit([
    select("field:recallLimit"), input("7"),
    select("field:jevEnable"), select("true"),
    select("field:recallLimit"), input(),
    select(),
  ]);
  const edited = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(edited.recallLimit, 7);
  assert.equal(edited.jevEnable, true);
  assert.deepEqual(edited.customLegacySetting, baseline.customLegacySetting);
  assert.equal(edits.notifications.length, 2, "each submitted field is saved independently; later Esc does not undo saved fields");

  assert.equal(parseConfigFieldValue(field("recallLimit"), ""), 20);
  assert.equal(parseConfigFieldValue(field("jevConnection.contextWindow"), ""), undefined);

  _reset();
  await _edit([select("field:subagentEnable"), select("true"), select()]);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).subagentEnable, true);
  await _edit([select("field:subagentEnable"), select("false"), select()]);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).subagentEnable, false);

  // Saving through the editor removes retired OKF/Ontology/Consultation keys while keeping unrelated user keys.
  _reset();
  const legacy = {
    ...baseline,
    recallMode: "discussion",
    consultation: { timeoutMs: 9000 },
    knowledgePath: join(home, "legacy-knowledge"),
    ontologyPath: join(home, "legacy-ontology"),
    enableDiscussion: true,
    obsidianExportEnabled: true,
    obsidianVaultPath: join(home, "legacy-vault"),
  };
  writeFileSync(path, JSON.stringify(legacy));
  const legacyBytes = readFileSync(path, "utf8");
  await _edit([select("field:recallLimit"), input(), select()]);
  assert.equal(readFileSync(path, "utf8"), legacyBytes, "Esc does not rewrite legacy configuration");
  await _edit([select("field:recallLimit"), input("15"), select()]);
  const cleaned = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(cleaned.recallLimit, 15);
  for (const retired of ["recallMode", "consultation", "knowledgePath", "ontologyPath", "enableDiscussion", "obsidianExportEnabled", "obsidianVaultPath"]) {
    assert.ok(!Object.hasOwn(cleaned, retired), `retired key ${retired} removed on save`);
  }
  assert.deepEqual(cleaned.customLegacySetting, baseline.customLegacySetting);

  _reset(); const unchanged = readFileSync(path, "utf8");
  await assert.rejects(_edit([select("field:recallLimit"), input("0")]));
  await assert.rejects(_edit([select("field:jevConnection.manageOllama"), select("false")]));
  assert.equal(readFileSync(path, "utf8"), unchanged, "invalid edits preserve the original configuration");

  await _edit([
    select("field:jevConnection.apiKeyEnv"), input("EDITOR_TEST_KEY"),
    select("field:jevConnection.contextWindow"), input("8192"),
    select("field:jevConnection.manageOllama"), select("false"),
    select(),
  ]);
  assert.ok(!process.env.EDITOR_TEST_KEY);

  const proposal = completeConfigDraft(createConfigDraft({ recallLimit: 0 }));
  assert.equal(proposal.recallLimit, 0);
  const draft = createConfigDraft(null);
  setConfigFieldValue(draft, field("jevConnection.manageOllama"), false);
  assert.throws(() => completeConfigDraft(draft));

  _reset();
  await assert.rejects(_edit([select("field:recallLimit"), { method: "input", answer: "7", check: () => writeFileSync(path, JSON.stringify({ ...baseline, recallLimit: 99 })) }]));
  assert.equal(JSON.parse(readFileSync(path, "utf8")).recallLimit, 99);
  await assert.rejects(editMemoryConfiguration({ hasUI: false } as any));

  process.env.EDITOR_TEST_KEY = "never-display-this-secret";
  const environmentBefore = { ...process.env };
  const editorBytes = readFileSync(path, "utf8");
  const onlyFields = await _edit([{ method: "select", check: (_title, rows) => assert.ok(!rows!.some(row => row.includes(process.env.EDITOR_TEST_KEY!))) }]);
  assert.deepEqual(onlyFields.notifications, [], "opening the editor does not display environment help");
  await assert.rejects(_edit([select("Environment")]));
  assert.equal(readFileSync(path, "utf8"), editorBytes);
  assert.deepEqual({ ...process.env }, environmentBefore, "editing never changes environment variables");
  delete process.env.EDITOR_TEST_KEY;
  writeFileSync(path, "malformed JSON"); await assert.rejects(_edit([]), SyntaxError);
  assert.equal(readFileSync(path, "utf8"), "malformed JSON"); assert.ok(!existsSync(process.env.MEMORY_DB_PATH!));

  const extension = (await import("../../extensions/index.ts")).default;
  const commands: any[] = [];
  const registeredTools: string[] = [];
  let allowSetupRequest = false;
  const setupRequests: string[] = [];
  extension({
    on() {},
    registerTool(tool: any) { registeredTools.push(tool.name); },
    registerCommand(name: string, options: any) {
      commands.push({ name, options });
    },
    sendUserMessage(message: string) {
      assert.ok(allowSetupRequest, "Direct editing must not send an Agent setup request");
      setupRequests.push(message);
    },
  } as any);
  // Verify none of the removed OKF / Ontology / Consultation / Setup / RSI tools are registered.
  for (const removed of [
    "generate_okf_frontmatter", "generate_okf_directory_index", "validate_okf",
    "validate_ontology", "search_ontology_catalogue", "search_ontology_find",
    "search_ontology_describe", "search_ontology_relations", "search_ontology",
    "follow_up_session", "finish_session_consultation", "cancel_session_consultation",
    "setup_memory", "configure_memory", "rsi_scan_sessions", "rsi_review_sessions",
  ]) {
    assert.ok(!registeredTools.includes(removed), `removed tool ${removed} must not be registered`);
  }
  rmSync(path);
  const memoryCommand = commands.find(command => command.name === "pi-session-memory")!;
  const menuSteps = [select("Edit configuration"), select()];
  await memoryCommand.options.handler("", _ui(menuSteps)); assert.equal(menuSteps.length, 0); assert.ok(!existsSync(path));
  assert.deepEqual(setupRequests, [], "direct editing sends no setup request");
  allowSetupRequest = true;
  const externalIndexSteps = [select("Index Claude Code & Codex sessions")];
  await memoryCommand.options.handler("", _ui(externalIndexSteps));
  assert.equal(externalIndexSteps.length, 0);
  assert.equal(setupRequests.length, 1);
  const externalIndexPrompt = (setupRequests as string[])[0] ?? "";
  assert.ok(externalIndexPrompt.includes(process.env.MEMORY_DB_PATH!), "external-session indexing prompt targets the configured SQLite path");
  assert.ok(!existsSync(process.env.MEMORY_DB_PATH!), "menu selection only sends the indexing prompt without opening SQLite");
  console.log("config editor tests passed: immediate per-field saves, Esc semantics, defaults, legacy cleanup, tool registration, no history/service/credential effects");
} finally { delete process.env.EDITOR_TEST_KEY; rmSync(home, { recursive: true, force: true }); }
