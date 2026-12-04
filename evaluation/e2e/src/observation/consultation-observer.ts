// Observe real historical participants, their requests, and their release.
// Only participant confirmation is preset; answers use the production factory.
import assert from "node:assert/strict";
import { createHistoricalAgent, type HistoricalAgentFactory } from "../../../../src/consultation/consultation-agent.ts";
import { ConsultationRuntime } from "../../../../src/consultation/consultation-runtime.ts";
import type { PreparedHistory } from "../scenarios/fixtures.ts";
import type { MetricsCollector } from "./metrics.ts";

export interface ConsultationObservation {
  selected: { sessionId: string; turnIds: string[] }[][];
  agents: {
    sessionId: string;
    model: string;
    turnIds: string[];
    released: boolean;
    requests: { question: string; answer?: string; messageIds?: string[] }[];
  }[];
}

/** Preset only participant confirmation; every answer comes from the real historical factory. */
export class ConsultationObserver {
  readonly runtime: ConsultationRuntime;
  private observation: ConsultationObservation = { selected: [], agents: [] };

  constructor(histories: readonly PreparedHistory[], private changed: (value: ConsultationObservation) => void, metrics?: MetricsCollector) {
    const factory: HistoricalAgentFactory = async (turns, context) => {
      const participantId = turns[0].session_id;
      // Keep participant instrumentation local to this factory. The main registry stays unchanged.
      const modelRegistry = metrics ? new Proxy(context.modelRegistry, {
        get(target, key) {
          if (key === "getProvider") return (id: string) => {
            const provider = target.getProvider(id);
            return provider && metrics.observeProvider(provider, participantId);
          };
          if (key === "getRegisteredProviderConfig") return (id: string) => {
            const config = target.getRegisteredProviderConfig(id);
            if (!config?.streamSimple) return config;
            const stream = config.streamSimple;
            return { ...config, streamSimple: (...args: Parameters<typeof stream>) => metrics.observeStream("consultation", args[0], () => stream(...args), participantId) };
          };
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }) : context.modelRegistry;
      const agent = await createHistoricalAgent(turns, { ...context, modelRegistry });
      assert(context.model, "Historical agent requires the main model");
      const entry = { sessionId: turns[0].session_id, model: `${context.model.provider}/${context.model.id}`, turnIds: turns.map(turn => turn.turn_id), released: false, requests: [] as ConsultationObservation["agents"][number]["requests"] };
      this.observation.agents.push(entry);
      this.publish();
      return {
        ask: async (question, signal) => {
          const request: typeof entry.requests[number] = { question };
          entry.requests.push(request);
          this.publish();
          const answer = await agent.ask(question, signal);
          Object.assign(request, { answer: answer.answer, messageIds: answer.messageIds });
          this.publish();
          return answer;
        },
        abort: () => agent.abort(),
        dispose: () => { agent.dispose(); entry.released = true; this.publish(); },
      };
    };
    this.runtime = new ConsultationRuntime(factory, async (groups, context, signal) => {
      signal?.throwIfAborted();
      const ids = new Set(histories.map(history => history.sessionId));
      assert(groups.length > 0 && groups.every(group => ids.has(group[0].session_id) && group[0].session_id !== `pi:${context.sessionManager.getSessionId()}`), "Participant candidates must be prepared historical sessions");
      assert.equal(new Set(groups.map(group => group[0].session_id)).size, ids.size, "All prepared historical participants must be eligible");
      this.observation.selected.push(groups.map(group => ({ sessionId: group[0].session_id, turnIds: group.map(turn => turn.turn_id) })));
      this.publish();
      return groups;
    });
  }

  reset(): void {
    assert(this.observation.agents.every(agent => agent.released), "Release historical participants before starting the next step");
    this.observation = { selected: [], agents: [] };
  }

  snapshot(): ConsultationObservation { return structuredClone(this.observation); }
  private publish(): void { this.changed(this.snapshot()); }
}
