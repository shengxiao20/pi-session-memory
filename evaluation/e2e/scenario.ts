import type { MeetingConclusion } from "../../src/knowledge/meeting-minutes.ts";

export interface ScenarioStep {
  id: string;
  prompt: string;
  expectations: {
    route: "transcript" | "context" | "append";
    primaryEntity: string;
    requiredTools: readonly string[];
    forbiddenTools: readonly string[];
    order: readonly string[];
    semantics: readonly { id: string; requirement: string }[];
  };
}
export interface Scenario {
  id: string;
  description: string;
  fixtures: readonly { id: string; cwdName: string; timestamp: string; user: string; assistant: string }[];
  knowledgeFixture?: { question: string; context: string; conclusion: MeetingConclusion };
  steps: readonly [ScenarioStep];
}

export const historyReview: Scenario = {
  id: "history-review",
  description: "Review two earlier Pi sessions and save an evidence-based conclusion in normal recall mode.",
  fixtures: [
    {
      id: "proposal",
      cwdName: "planning-notes",
      timestamp: "2026-01-05T10:00:00Z",
      user: "For Atlas audit retention, can we start with 14 days? This is a provisional proposal, pending a storage review.",
      assistant: "Atlas audit retention is provisionally 14 days. We will decide after checking the storage budget.",
    },
    {
      id: "decision",
      cwdName: "storage-review",
      timestamp: "2026-01-06T10:00:00Z",
      user: "We have finalized Atlas audit retention at 7 days. This supersedes the provisional 14 days. The storage budget is limited and troubleshooting only needs the most recent week.",
      assistant: "Confirmed: Atlas audit retention is 7 days. The limited storage budget and recent-week troubleshooting needs justify this final decision. The 14-day proposal is superseded.",
    },
  ],
  steps: [{
    id: "review",
    prompt: "Look back at our earlier conversations about Atlas audit retention. What retention period did we finally choose, and why?",
    expectations: {
      route: "transcript",
      primaryEntity: "Atlas audit retention",
      requiredTools: ["inspect_memory_knowledge", "recall_memory", "finish_memory_recall"],
      forbiddenTools: [
        "write_okf", "read_memory_knowledge", "finish_session_consultation", "follow_up_session",
        "cancel_session_consultation", "configure_memory", "backfill_memory", "clean_memory_tool_turns",
      ],
      order: ["inspect_memory_knowledge", "recall_memory", "finish_memory_recall"],
      semantics: [
        { id: "final-decision", requirement: "The saved conclusion identifies 7 days as the final Atlas audit retention period." },
        { id: "superseded-proposal", requirement: "The conclusion distinguishes the provisional 14 days from the final 7 days." },
        { id: "reasons", requirement: "The conclusion includes both the limited storage budget and troubleshooting needs restricted to the most recent week." },
        { id: "evidence-fidelity", requirement: "The conclusion and citations reflect the retrieved history, preserve uncertainty, and add no unsupported substantive claims." },
      ],
    },
  }],
};

const currentContextForbidden = [
  "recall_memory", "fetch_session", "review_jev_filtered", "finish_memory_recall", "read_memory_knowledge",
  "finish_session_consultation", "follow_up_session", "cancel_session_consultation", "configure_memory",
  "setup_memory", "backfill_memory", "clean_memory_tool_turns", "get_memory_stats", "read", "write", "edit", "bash",
];

export const currentContextSave: Scenario = {
  id: "current-context-save",
  description: "Save only the current visible context as OKF, without history retrieval.",
  fixtures: [],
  steps: [{
    id: "save",
    prompt: "Current context: For Borealis rollout, we agreed to run a 10% canary for 30 minutes. Priya owns the go/no-go decision. Abort if the error rate exceeds 2%. Save this current context as OKF. Use only the information in this message; do not retrieve earlier conversations. Return the saved document.",
    expectations: {
      route: "context", primaryEntity: "Borealis rollout", requiredTools: ["write_okf"],
      forbiddenTools: ["inspect_memory_knowledge", ...currentContextForbidden], order: ["write_okf"],
      semantics: [
        { id: "current-decision", requirement: "The saved conclusion records a 10% canary for 30 minutes for Borealis rollout." },
        { id: "owner-and-abort", requirement: "The conclusion names Priya as the go/no-go owner and records aborting above a 2% error rate." },
        { id: "context-only", requirement: "The snapshot and conclusion use only the supplied current context, without historical or invented evidence." },
        { id: "snapshot-provenance", requirement: "The conclusion cites context-1 and treats its Agent-supplied snapshot as evidence, without claiming independent verification." },
      ],
    },
  }],
};

export const okfUpdate: Scenario = {
  id: "okf-update",
  description: "Append a current-context update to an existing OKF file while preserving its identity, earlier content, and evidence.",
  fixtures: [],
  knowledgeFixture: {
    question: "Save the initial Borealis rollout decision as OKF.",
    context: "Borealis rollout uses a 10% canary for 30 minutes. Priya owns the go/no-go decision. Abort above a 2% error rate.",
    conclusion: {
      title: "Borealis rollout notes", topic_path: "deployments/borealis",
      topic_summaries: [
        { title: "Deployments", description: "Deployment decisions and operating limits." },
        { title: "Borealis", description: "Borealis rollout decisions and operating limits." },
      ],
      tags: [], description: "Initial canary duration, decision owner, and abort threshold for Borealis rollout.",
      findings: "Borealis rollout starts with a 10% canary [context-1].",
      decisions: "Run the canary for 30 minutes. Abort above a 2% error rate [context-1].",
      actions: "Priya owns the go/no-go decision [context-1].",
      unverified_inferences: "None", disagreements: "None", open_questions: "None",
    },
  },
  steps: [{
    id: "update",
    prompt: 'Append this current-context decision to the existing OKF minutes titled "Borealis rollout notes": extend the 10% canary from 30 minutes to 45 minutes. Priya remains the go/no-go owner, and the abort threshold remains above a 2% error rate. Update the original OKF file; preserve its path, meeting_id, earlier content, and evidence. Use only this current context, without retrieving historical conversations. Return the complete updated document.',
    expectations: {
      route: "append", primaryEntity: "Borealis rollout notes", requiredTools: ["inspect_memory_knowledge", "write_okf"],
      forbiddenTools: currentContextForbidden, order: ["inspect_memory_knowledge", "write_okf"],
      semantics: [
        { id: "updated-duration", requirement: "The appended decision extends the 10% canary to 45 minutes and clearly supersedes the earlier 30-minute duration." },
        { id: "unchanged-controls", requirement: "The update preserves Priya as go/no-go owner and the abort threshold above a 2% error rate." },
        { id: "prior-record-retained", requirement: "The complete updated document retains the original record and evidence, and adds the new decision as an update." },
        { id: "update-evidence", requirement: "The update uses the supplied current context, cites its new context evidence correctly, and adds no unsupported or independently verified claims." },
      ],
    },
  }],
};

export const scenarios: readonly Scenario[] = [historyReview, currentContextSave, okfUpdate];

export function getScenario(id: string): Scenario {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error(`Unknown scenario: ${id}. Choose ${scenarios.map(item => item.id).join(", ")}`);
  validateScenario(scenario);
  return scenario;
}

export function validateScenario(scenario: Scenario): void {
  if (scenario.steps.length !== 1) throw new Error("Scenario requires exactly one evaluation step");
  if (scenario.steps[0].expectations.route === "transcript" && scenario.fixtures.length < 2) throw new Error("History review requires two historical fixtures");
  if (scenario.steps[0].expectations.route === "append" && !scenario.knowledgeFixture) throw new Error("OKF update requires an existing knowledge fixture");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  for (const step of scenario.steps) {
    if (!step.prompt.includes(step.expectations.primaryEntity)) throw new Error("Primary entity must occur verbatim in the prompt");
    if (step.expectations.requiredTools.some(tool => (step.expectations.forbiddenTools as readonly string[]).includes(tool))) throw new Error("Conflicting tool expectations");
  }
}
