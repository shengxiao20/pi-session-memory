import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { backfillAll } from "../../src/history/backfill.ts";
import { getHistoryStats } from "../../src/history/db.ts";
import { writeContextMinutes } from "../../src/knowledge/meeting-minutes.ts";
import { readSavedArtifact } from "./artifacts.ts";
import type { Scenario } from "./scenario.ts";

/** Prepare real native history and optional OKF files before the Agent runs. */
export function prepareScenario(scenario: Scenario, home: string, output: string, knowledgeRoot: string) {
  const fixtures = scenario.fixtures.map(fixture => {
    const cwd = join(home, "projects", fixture.cwdName);
    mkdirSync(cwd, { recursive: true });
    const manager = SessionManager.create(cwd);
    const timestamp = Date.parse(fixture.timestamp);
    manager.appendMessage({ role: "user", content: fixture.user, timestamp });
    manager.appendMessage({
      role: "assistant", content: [{ type: "text", text: fixture.assistant }], api: "openai-responses", provider: "fixture", model: "synthetic-history",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: timestamp + 1000,
    });
    const source = manager.getSessionFile();
    assert(source && existsSync(source), "Pi fixture must be persisted");
    copyFileSync(source, join(output, `${fixture.id}.jsonl`));
    return { fixtureId: fixture.id, sessionId: `pi:${manager.getSessionId()}`, source };
  });
  const imported = backfillAll();
  assert.deepEqual(imported.issues, [], "Synthetic history import failed");
  assert.equal(getHistoryStats().turns, scenario.fixtures.length, "Fixture index turn count differs");
  assert.equal(getHistoryStats().sessions, scenario.fixtures.length, "Fixture index session count differs");
  const existing = scenario.knowledgeFixture ? readSavedArtifact(writeContextMinutes({
    id: randomUUID(), question: scenario.knowledgeFixture.question, context: scenario.knowledgeFixture.context, knowledgePath: knowledgeRoot,
  }, scenario.knowledgeFixture.conclusion), knowledgeRoot) : undefined;
  if (existing) cpSync(knowledgeRoot, join(output, "knowledge"), { recursive: true });
  return { fixtures, imported, databaseBefore: getHistoryStats(), existing };
}
