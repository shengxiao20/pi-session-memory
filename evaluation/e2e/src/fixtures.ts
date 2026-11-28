import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { backfillAll } from "../../../src/history/backfill.ts";
import { getHistoryStats } from "../../../src/history/db.ts";
import type { Scenario } from "./scenario.ts";

/** Create and index native Pi histories before the Agent runs. */
export function prepareScenario(scenario: Scenario, home: string, output: string) {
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
    mkdirSync(output, { recursive: true });
    copyFileSync(source, join(output, `${fixture.id}.jsonl`));
    return { fixtureId: fixture.id, sessionId: `pi:${manager.getSessionId()}`, source };
  });
  const imported = backfillAll();
  assert.deepEqual(imported.issues, [], "Synthetic history import failed");
  const databaseBefore = getHistoryStats();
  assert.equal(databaseBefore.turns, scenario.fixtures.length, "Fixture index turn count differs");
  assert.equal(databaseBefore.sessions, scenario.fixtures.length, "Fixture index session count differs");
  return { fixtures, imported, databaseBefore };
}
