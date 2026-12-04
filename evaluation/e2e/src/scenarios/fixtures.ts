// Prepare synthetic conversations through native Pi persistence and indexing.
// Later revisions enter the sandbox only when their declared step starts.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { backfillAll } from "../../../../src/history/import/backfill.ts";
import { getSession } from "../../../../src/history/storage/db.ts";
import type { Scenario } from "./scenario.ts";

export interface PreparedHistory { fixtureId: string; sessionId: string; source: string; original: string; turnIds: string[]; }

/** Create real native histories only at their declared evaluation boundary. */
export function prepareStepHistories(scenario: Scenario, home: string, stepId: string): PreparedHistory[] {
  const prepared = scenario.fixtures.filter(fixture => fixture.beforeStep === stepId).map(fixture => {
    const cwd = join(home, "projects", fixture.cwdName);
    mkdirSync(cwd, { recursive: true });
    const manager = SessionManager.create(cwd);
    for (const [index, turn] of fixture.turns.entries()) {
      const timestamp = Date.parse(fixture.timestamp) + index * 2000;
      manager.appendMessage({ role: "user", content: turn.user, timestamp });
      manager.appendMessage({
        role: "assistant", content: [{ type: "text", text: turn.assistant }], api: "openai-responses", provider: "fixture", model: "synthetic-history",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: timestamp + 1000,
      });
    }
    const source = manager.getSessionFile();
    assert(source && existsSync(source), "Pi fixture must be persisted");
    return { fixtureId: fixture.id, sessionId: `pi:${manager.getSessionId()}`, source, original: readFileSync(source, "utf8"), turnIds: [] as string[] };
  });
  if (prepared.length) {
    const imported = backfillAll();
    assert.deepEqual(imported.issues, [], "Synthetic history import failed");
    for (const history of prepared) {
      const turns = getSession(history.sessionId).turns;
      const expected = scenario.fixtures.find(fixture => fixture.id === history.fixtureId)!.turns;
      assert.deepEqual(turns.map(turn => ({ user: turn.user_text, assistant: turn.reply_text })), expected, "Indexed history differs from the native fixture");
      history.turnIds = turns.map(turn => turn.turn_id);
    }
  }
  return prepared;
}

export function prepareScenario(scenario: Scenario, home: string): PreparedHistory[] {
  return prepareStepHistories(scenario, home, scenario.steps[0]!.id);
}

export function inspectHistoryFiles(histories: readonly PreparedHistory[]) {
  return histories.map(history => ({ fixtureId: history.fixtureId, sessionId: history.sessionId, turnIds: history.turnIds, unchanged: existsSync(history.source) && readFileSync(history.source, "utf8") === history.original }));
}
