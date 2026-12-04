// Run ordered prompts in one session and freeze each completed exchange.
// Yielding gives the worker a grading boundary before the next prompt starts.
import assert from "node:assert/strict";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { ScenarioStep } from "../scenarios/scenario.ts";

export interface ConversationTurn { stepId: string; question: string; answer: string; }
export interface StepExecution {
  step: ScenarioStep;
  answer: string;
  sessionId: string;
  dialogue: ConversationTurn[];
  continuity: boolean;
}

type Session = Pick<AgentSession, "sessionId" | "messages" | "prompt">;

function visibleDialogue(session: Session): { role: string; text: string }[] {
  return session.messages.flatMap(message => {
    if (message.role === "user") return [{ role: "user", text: typeof message.content === "string" ? message.content : message.content.filter(part => part.type === "text").map(part => part.text).join("") }];
    if (message.role === "assistant" && message.stopReason === "stop") return [{ role: "assistant", text: message.content.filter(part => part.type === "text").map(part => part.text).join("") }];
    return [];
  });
}

/** Yield after each completed exchange. The consumer captures and grades before resuming. */
export async function* executeSteps(session: Session, steps: readonly ScenarioStep[], onStart: (step: ScenarioStep, priorDialogue: readonly ConversationTurn[]) => void): AsyncGenerator<StepExecution, void> {
  const sessionId = session.sessionId;
  const dialogue: ConversationTurn[] = [];
  for (const step of steps) {
    onStart(step, structuredClone(dialogue));
    const firstMessage = session.messages.length;
    await session.prompt(step.prompt);
    const last = session.messages.slice(firstMessage).filter(message => message.role === "assistant").at(-1);
    assert(last?.role === "assistant" && last.stopReason === "stop", last?.role === "assistant" ? last.errorMessage ?? `Agent ended with ${last.stopReason}` : "Agent produced no final answer for this step");
    // The SDK convenience accessor trims text. Keep the finalized document bytes.
    const answer = last.content.filter(part => part.type === "text").map(part => part.text).join("");
    dialogue.push({ stepId: step.id, question: step.prompt, answer });
    const expected = dialogue.flatMap(turn => [{ role: "user", text: turn.question }, { role: "assistant", text: turn.answer }]);
    const continuity = session.sessionId === sessionId && JSON.stringify(visibleDialogue(session)) === JSON.stringify(expected);
    yield { step, answer, sessionId, dialogue: structuredClone(dialogue), continuity };
  }
}
