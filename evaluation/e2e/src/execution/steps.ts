// Run ordered prompts in one session and freeze every attempted exchange.
// Yielding lets the worker capture state before the next prompt starts.
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { ScenarioStep } from "../scenarios/scenario.ts";

export interface ConversationTurn { stepId: string; question: string; submitted?: boolean; answer?: string; status?: "complete" | "incomplete"; error?: string; }
export interface StepExecution {
  step: ScenarioStep;
  answer?: string;
  error?: string;
  submitted: boolean;
  sessionId: string;
  dialogue: ConversationTurn[];
}

type Session = Pick<AgentSession, "sessionId" | "messages" | "prompt">;

function messageText(content: string | { type: string; text?: string }[]): string {
  return typeof content === "string" ? content : content.filter(part => part.type === "text").map(part => part.text ?? "").join("");
}
/** Yield each exchange, including incomplete responses, before the next prompt. */
export async function* executeSteps(session: Session, steps: readonly ScenarioStep[], onStart: (step: ScenarioStep, priorDialogue: readonly ConversationTurn[]) => void): AsyncGenerator<StepExecution, void> {
  const sessionId = session.sessionId;
  const dialogue: ConversationTurn[] = [];
  for (const step of steps) {
    onStart(step, structuredClone(dialogue));
    const firstMessage = session.messages.length;
    let promptError: string | undefined;
    try { await session.prompt(step.prompt); }
    catch (error) { promptError = error instanceof Error ? error.message : String(error); }
    const submitted = session.messages.slice(firstMessage).some(message => message.role === "user" && messageText(message.content as string | { type: string; text?: string }[]) === step.prompt);
    const last = session.messages.slice(firstMessage).filter(message => message.role === "assistant").at(-1);
    const completed = last?.role === "assistant" && last.stopReason === "stop" && promptError === undefined;
    const answer = last?.role === "assistant" ? last.content.filter(part => part.type === "text").map(part => part.text).join("") : undefined;
    const error = completed ? undefined : promptError ?? (last?.role === "assistant" ? last.errorMessage ?? `Agent ended with ${last.stopReason}` : "Agent produced no final answer for this exchange");
    dialogue.push({ stepId: step.id, question: step.prompt, submitted, ...(completed ? { answer } : {}), status: completed ? "complete" : "incomplete", ...(error ? { error } : {}) });
    yield { step, ...(completed ? { answer } : {}), ...(error ? { error } : {}), submitted, sessionId, dialogue: structuredClone(dialogue) };
  }
}
