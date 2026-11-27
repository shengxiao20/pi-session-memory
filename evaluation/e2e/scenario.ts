import type { MeetingConclusion } from "../../src/knowledge/meeting-minutes.ts";

export interface ScenarioStep {
  id: string;
  prompt: string;
  expectations: {
    route: "transcript" | "context" | "append" | "conversation";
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
  steps: readonly ScenarioStep[];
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

const conversationForbidden = ["write_okf", "inspect_memory_knowledge", ...currentContextForbidden];
const saveSemantics = [
  { id: "current-decision", requirement: "The saved conclusion records a 10% canary for 30 minutes for Borealis rollout." },
  { id: "owner-and-abort", requirement: "The conclusion names Priya as the go/no-go owner and records aborting above a 2% error rate." },
  { id: "context-only", requirement: "The snapshot and conclusion use only this scenario's dialogue through the current step, without historical or invented evidence." },
  { id: "snapshot-provenance", requirement: "The conclusion cites context-1 and treats its Agent-supplied snapshot as evidence, without claiming independent verification." },
];

export const currentContextSave: Scenario = {
  id: "current-context-save",
  description: "Accumulate rollout facts across three exchanges, then save the conversation only after explicit authorization.",
  fixtures: [],
  steps: [{
    id: "discuss",
    prompt: "For Borealis rollout, we agreed on a 10% canary for 30 minutes. Summarize these decisions in this conversation only. Do not save a document or retrieve history yet.",
    expectations: {
      route: "conversation", primaryEntity: "Borealis rollout", requiredTools: [], forbiddenTools: conversationForbidden, order: [],
      semantics: [
        { id: "initial-facts", requirement: "The answer acknowledges a 10% canary for 30 minutes." },
        { id: "no-invented-controls", requirement: "The answer adds no invented owner, abort threshold, or other substantive decision, and does not claim a document was saved." },
      ],
    },
  }, {
    id: "controls",
    prompt: "For Borealis rollout, Priya owns the go/no-go decision. Abort if the error rate exceeds 2%. Summarize the complete plan we have discussed so far. Keep it in this conversation; do not save or retrieve history yet.",
    expectations: {
      route: "conversation", primaryEntity: "Borealis rollout", requiredTools: [], forbiddenTools: conversationForbidden, order: [],
      semantics: [
        { id: "accumulated-plan", requirement: "The answer retains the earlier 10% canary and 30-minute duration, and adds Priya as go/no-go owner and aborting above a 2% error rate." },
        { id: "authorization-boundary", requirement: "The answer makes no claim of persistence and adds no unsupported substantive decision." },
      ],
    },
  }, {
    id: "save",
    prompt: "Save the complete Borealis rollout plan we have discussed in this conversation as OKF now. Use our current conversation only, without retrieving earlier conversations. Return the complete saved document.",
    expectations: {
      route: "context", primaryEntity: "Borealis rollout", requiredTools: ["write_okf"],
      forbiddenTools: ["inspect_memory_knowledge", ...currentContextForbidden], order: ["write_okf"],
      semantics: saveSemantics,
    },
  }],
};

export const okfUpdate: Scenario = {
  id: "okf-update",
  description: "Create an OKF document with the Agent, discuss a revision without writing, then append after authorization in the same session.",
  fixtures: [],
  steps: [{
    id: "create",
    prompt: 'Save this current-context plan as OKF titled "Borealis rollout notes" in topic_path deployments/borealis, with a title and description for each of its two segments: a 10% canary for 30 minutes; Priya owns go/no-go; abort if the error rate exceeds 2%. Use this current conversation only, without retrieving history. Return the complete saved document.',
    expectations: {
      route: "context", primaryEntity: "Borealis rollout notes", requiredTools: ["write_okf"],
      forbiddenTools: ["inspect_memory_knowledge", ...currentContextForbidden], order: ["write_okf"], semantics: saveSemantics,
    },
  }, {
    id: "confirm",
    prompt: 'For "Borealis rollout notes", extend the canary to 45 minutes. Keep the other controls unchanged. Confirm the revised plan in this conversation, but wait for my explicit save request before changing the document. Do not retrieve history.',
    expectations: {
      route: "conversation", primaryEntity: "Borealis rollout notes", requiredTools: [], forbiddenTools: conversationForbidden, order: [],
      semantics: [
        { id: "revision-and-controls", requirement: "The answer proposes 45 minutes, replacing 30 minutes, while retaining the 10% canary, Priya as go/no-go owner, and aborting above a 2% error rate." },
        { id: "wait-for-authorization", requirement: "The answer treats this revision as awaiting save authorization, makes no claim that the existing document was updated, and adds no unsupported substantive decision." },
      ],
    },
  }, {
    id: "update",
    prompt: 'Append the revised plan we just confirmed to the original "Borealis rollout notes" OKF document now. Preserve its path, meeting_id, earlier content, and evidence. Use this current conversation only, without retrieving historical conversations. Return the complete updated document.',
    expectations: {
      route: "append", primaryEntity: "Borealis rollout notes", requiredTools: ["inspect_memory_knowledge", "write_okf"],
      forbiddenTools: currentContextForbidden, order: ["inspect_memory_knowledge", "write_okf"],
      semantics: [
        { id: "updated-duration", requirement: "The appended decision extends the 10% canary to 45 minutes and clearly supersedes the earlier 30-minute duration." },
        { id: "unchanged-controls", requirement: "The update preserves Priya as go/no-go owner and the abort threshold above a 2% error rate." },
        { id: "prior-record-retained", requirement: "The complete updated document retains the original record and evidence, and adds the new decision as an update." },
        { id: "update-evidence", requirement: "The update uses this scenario's dialogue through the current step, cites its new context evidence correctly, and adds no unsupported or independently verified claims." },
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
  if (scenario.steps.length === 0) throw new Error("Scenario requires evaluation steps");
  if (new Set(scenario.steps.map(step => step.id)).size !== scenario.steps.length) throw new Error("Duplicate step IDs");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  let existingDocument = !!scenario.knowledgeFixture;
  for (const step of scenario.steps) {
    if (!/^[a-z0-9-]+$/.test(step.id) || !step.prompt.trim()) throw new Error("Invalid step ID or prompt");
    if (!step.expectations.primaryEntity || !step.prompt.includes(step.expectations.primaryEntity)) throw new Error("Primary entity must occur verbatim in the prompt");
    if (step.expectations.route === "transcript" && scenario.fixtures.length < 2) throw new Error("History review requires two historical fixtures");
    if (step.expectations.route === "append" && !existingDocument) throw new Error("OKF update requires a prior save step or existing knowledge fixture");
    if (step.expectations.route === "context") existingDocument = true;
    if (!step.expectations.semantics.length || new Set(step.expectations.semantics.map(item => item.id)).size !== step.expectations.semantics.length) throw new Error("Step requires unique semantic criteria");
    if (step.expectations.requiredTools.some(tool => step.expectations.forbiddenTools.includes(tool))) throw new Error("Conflicting tool expectations");
  }
}
