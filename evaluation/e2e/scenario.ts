export const historyReview = {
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
} as const;

export type Scenario = typeof historyReview;

export function validateScenario(scenario: Scenario): void {
  if (!scenario.fixtures.length || !scenario.steps.length) throw new Error("Scenario requires fixtures and steps");
  if (new Set(scenario.fixtures.map(fixture => fixture.id)).size !== scenario.fixtures.length) throw new Error("Duplicate fixture IDs");
  for (const step of scenario.steps) {
    if (!step.prompt.includes(step.expectations.primaryEntity)) throw new Error("Primary entity must occur verbatim in the prompt");
    if (step.expectations.requiredTools.some(tool => (step.expectations.forbiddenTools as readonly string[]).includes(tool))) throw new Error("Conflicting tool expectations");
  }
}
